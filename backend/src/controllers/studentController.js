const fs = require("fs");
const path = require("path");
const axios = require("axios");
const FormData = require("form-data");
const mongoose = require("mongoose");
const Student = require("../models/Student");
const Attendance = require("../models/Attendance");
const Session = require("../models/Session");
const Faculty = require("../models/Faculty");

const STUDENT_UPLOADS_DIR = path.join(__dirname, "../../uploads/students");

const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || "http://127.0.0.1:8000").replace(
  /\/+$/,
  ""
);

function parseSemester(rawSemester) {
  const num = Number(rawSemester);
  if (!Number.isInteger(num) || num < 1) {
    return null;
  }
  return num;
}

function normalizeDivision(rawDivision) {
  const clean = String(rawDivision || "").trim().toUpperCase();
  return clean || "ALL";
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build MongoDB division query filter.
 * When division is "ALL", match all divisions in the batch; otherwise match that division plus "ALL".
 */
function buildDivisionFilter(rawDivision) {
  const div = String(rawDivision || "").trim().toUpperCase();
  if (!div || div === "ALL") {
    return {};
  }
  return { division: { $in: [div, "ALL"] } };
}

/**
 * Shared helper forwarding 3-5 face images to ML service /extract-embedding and returning averaged + per-angle embeddings.
 * Throws an Error with `statusCode` on ML rejection or connectivity failures.
 */
async function extractFaceEmbeddingFromFiles(files) {
  if (!Array.isArray(files) || files.length < 3 || files.length > 5) {
    const err = new Error(
      `Please upload between 3 and 5 face photos (received ${Array.isArray(files) ? files.length : 0}).`
    );
    err.statusCode = 400;
    throw err;
  }

  const formData = new FormData();
  files.forEach((file, index) => {
    formData.append("files", file.buffer, {
      filename: file.originalname || `photo_${index + 1}.jpg`,
      contentType: file.mimetype || "image/jpeg",
    });
  });

  let mlResponse;
  try {
    mlResponse = await axios.post(`${ML_SERVICE_URL}/extract-embedding`, formData, {
      headers: formData.getHeaders(),
      timeout: 120000,
      proxy: false,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
  } catch (err) {
    if (err.response) {
      const wrapped = new Error(
        err.response.data?.detail ||
          err.response.data?.error ||
          "ML service rejected enrollment photos."
      );
      wrapped.statusCode = err.response.status;
      throw wrapped;
    }
    const wrapped = new Error(
      `ML service is unreachable during embedding extraction: ${err.message}`
    );
    wrapped.statusCode = 502;
    throw wrapped;
  }

  const embedding = mlResponse.data?.embedding;
  if (!Array.isArray(embedding) || embedding.length === 0) {
    const wrapped = new Error("ML service returned an invalid face embedding.");
    wrapped.statusCode = 502;
    throw wrapped;
  }

  const rawEmbeddings = mlResponse.data?.embeddings;
  const embeddings =
    Array.isArray(rawEmbeddings) && rawEmbeddings.length > 0
      ? rawEmbeddings.slice(0, 3)
      : [embedding];

  return { embedding, embeddings };
}

/**
 * Write the student's front-facing avatar buffer to uploads/students/<studentId>.jpg and return its /uploads URL.
 */
async function savePrimaryStudentPhoto(studentId, photoBuffer) {
  const safeStudentId = String(studentId).trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  const photoFilename = `${safeStudentId}.jpg`;
  await fs.promises.mkdir(STUDENT_UPLOADS_DIR, { recursive: true });
  await fs.promises.writeFile(
    path.join(STUDENT_UPLOADS_DIR, photoFilename),
    photoBuffer
  );
  return `/uploads/students/${photoFilename}`;
}

/**
 * Find a student record matching studentId (case-insensitive) and registered studentEmail.
 */
async function findVerifiedStudentByIdentity(studentId, studentEmail) {
  const cleanId = String(studentId || "").trim();
  const cleanEmail = String(studentEmail || "").trim().toLowerCase();
  if (!cleanId || !cleanEmail) {
    return null;
  }

  return Student.findOne({
    studentId: { $regex: new RegExp(`^${escapeRegex(cleanId)}$`, "i") },
    studentEmail: cleanEmail,
  }).sort({ updatedAt: -1 });
}

/**
 * POST /api/students/self-verify (Public)
 * Verify a student's Roll No and Email against an existing CSV-imported central Student record.
 */
async function selfVerifyStudent(req, res, next) {
  try {
    const { studentId, studentEmail } = req.body || {};
    if (!String(studentId || "").trim() || !String(studentEmail || "").trim()) {
      return res.status(400).json({
        error: "Both Roll Number (studentId) and Registered Email (studentEmail) are required.",
      });
    }

    const student = await findVerifiedStudentByIdentity(studentId, studentEmail);
    if (!student) {
      return res.status(404).json({
        error:
          "Roll Number and Email do not match any imported batch record. Contact your department coordinator.",
      });
    }

    return res.json({
      studentId: student.studentId,
      name: student.name,
      department: student.department,
      semester: student.semester,
      division: student.division || "ALL",
      faceEnrolled: Boolean(student.faceEnrolled),
      photoUrl: student.photoUrl || "",
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/students/self-enroll (Public)
 * Verify identity, extract 512-D embedding from 3 guided photos via ml-service, and update central Student record.
 */
async function selfEnrollStudent(req, res, next) {
  try {
    const { studentId, studentEmail } = req.body || {};
    if (!String(studentId || "").trim() || !String(studentEmail || "").trim()) {
      return res.status(400).json({
        error: "Both Roll Number (studentId) and Registered Email (studentEmail) are required.",
      });
    }

    const student = await findVerifiedStudentByIdentity(studentId, studentEmail);
    if (!student) {
      return res.status(404).json({
        error:
          "Roll Number and Email do not match any imported batch record. Contact your department coordinator.",
      });
    }

    const files = Array.isArray(req.files) ? req.files : [];
    let embeddingResult;
    try {
      embeddingResult = await extractFaceEmbeddingFromFiles(files);
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        error: err.message,
      });
    }

    const photoUrl = await savePrimaryStudentPhoto(student.studentId, files[0].buffer);

    student.embedding = embeddingResult.embedding;
    student.embeddings = embeddingResult.embeddings;
    student.photoUrl = photoUrl;
    student.faceEnrolled = true;
    await student.save();

    const sanitized = student.toObject();
    delete sanitized.embedding;
    delete sanitized.embeddings;

    return res.status(200).json({
      success: true,
      message: "Face registration completed successfully.",
      student: sanitized,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/students/bulk-import
 * Upsert 200+ central student registry rows via bulkWrite without overwriting existing face embeddings.
 */
async function bulkImportStudents(req, res, next) {
  try {
    const rawList = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.students)
      ? req.body.students
      : null;

    if (!rawList || rawList.length === 0) {
      return res.status(400).json({
        error: "Provide a non-empty array of student records in 'students'.",
      });
    }

    const operations = [];
    const errors = [];
    const seenKeys = new Set();

    rawList.forEach((row, index) => {
      if (!row || typeof row !== "object") {
        errors.push({ row: index + 1, error: "Invalid row object." });
        return;
      }

      const studentId = String(row.studentId || "").trim();
      const name = String(row.name || "").trim();
      const department = String(row.department || req.faculty?.department || "")
        .trim()
        .toUpperCase();
      const semesterNum = parseSemester(row.semester);
      const division = normalizeDivision(row.division);
      const studentEmail = String(row.studentEmail || "").trim().toLowerCase();
      const parentEmail = String(row.parentEmail || "").trim().toLowerCase();
      const parentPhone = String(row.parentPhone || "").trim();

      if (
        !studentId ||
        !name ||
        !department ||
        !semesterNum ||
        !studentEmail ||
        !parentEmail
      ) {
        errors.push({
          row: index + 1,
          studentId: studentId || "—",
          error:
            "Missing required fields (studentId, name, department, semester >= 1, studentEmail, parentEmail).",
        });
        return;
      }

      const dedupeKey = `${department}::${semesterNum}::${studentId}`;
      if (seenKeys.has(dedupeKey)) {
        return;
      }
      seenKeys.add(dedupeKey);

      operations.push({
        updateOne: {
          filter: { department, semester: semesterNum, studentId },
          update: {
            $set: {
              name,
              division,
              studentEmail,
              parentEmail,
              ...(parentPhone ? { parentPhone } : {}),
            },
            $setOnInsert: {
              studentId,
              department,
              semester: semesterNum,
              faceEnrolled: false,
              photoUrl: "",
            },
          },
          upsert: true,
        },
      });
    });

    if (operations.length === 0) {
      return res.status(400).json({
        error: "No valid student rows found to import.",
        errors,
      });
    }

    const result = await Student.bulkWrite(operations, { ordered: false });
    const upsertedCount = result.upsertedCount || 0;
    const modifiedCount = result.modifiedCount || 0;
    const matchedCount = result.matchedCount || 0;

    return res.status(201).json({
      message: `Imported ${operations.length} student record${operations.length === 1 ? "" : "s"} into the central registry.`,
      totalProcessed: operations.length,
      upsertedCount,
      modifiedCount,
      matchedCount,
      skippedCount: errors.length,
      errors: errors.slice(0, 20),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/students/enroll
 * Faculty-assisted 512-D facial embedding enrollment in central registry.
 */
async function enrollStudent(req, res, next) {
  try {
    const {
      studentId,
      name,
      department,
      semester,
      division,
      studentEmail,
      parentEmail,
      parentPhone,
    } = req.body || {};

    const cleanDept = String(department || req.faculty?.department || "")
      .trim()
      .toUpperCase();
    const semesterNum = parseSemester(semester);
    const cleanDivision = normalizeDivision(division);

    if (
      !studentId ||
      !name ||
      !cleanDept ||
      !semesterNum ||
      !studentEmail ||
      !parentEmail
    ) {
      return res.status(400).json({
        error:
          "studentId, name, department, valid semester (>=1), studentEmail, and parentEmail are all required.",
      });
    }

    const files = Array.isArray(req.files) ? req.files : [];
    let embeddingResult;
    try {
      embeddingResult = await extractFaceEmbeddingFromFiles(files);
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        error: err.message,
      });
    }

    const normalizedStudentId = String(studentId).trim();
    const photoUrl = await savePrimaryStudentPhoto(
      normalizedStudentId,
      files[0].buffer
    );

    const student = await Student.findOneAndUpdate(
      {
        department: cleanDept,
        semester: semesterNum,
        studentId: normalizedStudentId,
      },
      {
        studentId: normalizedStudentId,
        name: String(name).trim(),
        department: cleanDept,
        semester: semesterNum,
        division: cleanDivision,
        studentEmail: String(studentEmail).trim().toLowerCase(),
        parentEmail: String(parentEmail).trim().toLowerCase(),
        ...(parentPhone !== undefined
          ? { parentPhone: String(parentPhone || "").trim() }
          : {}),
        photoUrl,
        faceEnrolled: true,
        embedding: embeddingResult.embedding,
        embeddings: embeddingResult.embeddings,
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    ).select("-embedding -embeddings");

    return res.status(201).json({
      message: "Student face enrolled successfully in central registry.",
      student,
      embeddingDimensions: embeddingResult.embedding.length,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/students
 * List central registry students filtered by department, semester, and division (without raw embeddings).
 */
async function listStudents(req, res, next) {
  try {
    const filter = {};

    if (req.query.department && String(req.query.department).trim() !== "") {
      filter.department = String(req.query.department).trim().toUpperCase();
    }

    if (req.query.semester !== undefined && String(req.query.semester).trim() !== "") {
      const semNum = parseSemester(req.query.semester);
      if (!semNum) {
        return res.status(400).json({ error: "semester must be a positive integer." });
      }
      filter.semester = semNum;
    }

    if (req.query.division && String(req.query.division).trim() !== "") {
      Object.assign(filter, buildDivisionFilter(req.query.division));
    }

    const students = await Student.find(filter)
      .select("-embedding -embeddings")
      .sort({ studentId: 1 });

    return res.json({
      students,
      count: students.length,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/students/:studentId/reset-face
 * Reset a student's face enrollment (faceEnrolled = false, clears embedding & photo) so they can re-capture.
 */
async function resetStudentFace(req, res, next) {
  try {
    const rawId = String(req.params.studentId || "").trim();
    if (!rawId) {
      return res.status(400).json({ error: "Student identifier is required." });
    }

    const query = mongoose.Types.ObjectId.isValid(rawId)
      ? { _id: rawId }
      : { studentId: { $regex: new RegExp(`^${escapeRegex(rawId)}$`, "i") } };

    if (!mongoose.Types.ObjectId.isValid(rawId)) {
      if (req.query.department && String(req.query.department).trim() !== "") {
        query.department = String(req.query.department).trim().toUpperCase();
      }
      if (req.query.semester !== undefined && String(req.query.semester).trim() !== "") {
        const semNum = parseSemester(req.query.semester);
        if (semNum) query.semester = semNum;
      }
    }

    const student = await Student.findOne(query);
    if (!student) {
      return res.status(404).json({ error: "Student not found in registry." });
    }

    const previousPhotoUrl = student.photoUrl;
    student.faceEnrolled = false;
    student.embedding = undefined;
    student.embeddings = undefined;
    student.photoUrl = "";
    await student.save();

    if (previousPhotoUrl && previousPhotoUrl.startsWith("/uploads/students/")) {
      const filePath = path.join(
        STUDENT_UPLOADS_DIR,
        path.basename(previousPhotoUrl)
      );
      await fs.promises.unlink(filePath).catch(() => {});
    }

    const sanitized = student.toObject();
    delete sanitized.embedding;
    delete sanitized.embeddings;

    return res.json({
      success: true,
      message: `Face data reset for ${student.name} (${student.studentId}). Ready for re-capture.`,
      student: sanitized,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/students/:id
 * Remove a student from the central registry and clean up the calling faculty's matching attendance records.
 */
async function deleteStudent(req, res, next) {
  try {
    const rawId = String(req.params.id || "").trim();
    if (!rawId) {
      return res.status(400).json({ error: "Student identifier is required." });
    }

    const query = mongoose.Types.ObjectId.isValid(rawId)
      ? { _id: rawId }
      : { studentId: rawId };

    if (!mongoose.Types.ObjectId.isValid(rawId)) {
      if (req.query.department && String(req.query.department).trim() !== "") {
        query.department = String(req.query.department).trim().toUpperCase();
      }
      if (req.query.semester !== undefined && String(req.query.semester).trim() !== "") {
        const semNum = parseSemester(req.query.semester);
        if (semNum) query.semester = semNum;
      }
    }

    const deleted = await Student.findOneAndDelete(query).select(
      "-embedding -embeddings"
    );
    if (!deleted) {
      return res.status(404).json({ error: "Student not found in registry." });
    }

    const attendanceCleanup = await Attendance.deleteMany({
      facultyId: req.faculty.universityId,
      semester: deleted.semester,
      studentId: deleted.studentId,
    });

    if (deleted.photoUrl && deleted.photoUrl.startsWith("/uploads/students/")) {
      const filePath = path.join(
        STUDENT_UPLOADS_DIR,
        path.basename(deleted.photoUrl)
      );
      await fs.promises.unlink(filePath).catch(() => {});
    }

    return res.json({
      message: "Student deleted from registry.",
      student: deleted,
      deletedAttendanceCount: attendanceCleanup.deletedCount || 0,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Classify percentage into risk tier consistent with detention engine.
 */
function classifyAttendanceStatus(percentage, total) {
  if (!total || total <= 0) return "NO_DATA";
  if (percentage < 65) return "DETAINED_RISK";
  if (percentage < 75) return "LOW_ATTENDANCE";
  return "SAFE";
}

/**
 * GET /api/students/:id/analytics
 * Returns a student's 360° profile, subject-wise attendance breakdown, and chronological session log.
 */
async function getStudentAnalytics(req, res, next) {
  try {
    const rawId = String(req.params.id || "").trim();
    if (!rawId) {
      return res.status(400).json({ error: "Student identifier is required." });
    }

    let student = null;
    if (mongoose.isValidObjectId(rawId)) {
      student = await Student.findById(rawId).select("-embedding").lean();
    }
    if (!student) {
      const lookupFilter = { studentId: rawId };
      if (req.query.department) {
        lookupFilter.department = String(req.query.department).trim().toUpperCase();
      } else if (req.faculty?.department) {
        lookupFilter.department = String(req.faculty.department).trim().toUpperCase();
      }
      if (req.query.semester) {
        const sem = parseSemester(req.query.semester);
        if (sem) lookupFilter.semester = sem;
      }
      student = await Student.findOne(lookupFilter).select("-embedding").lean();
    }

    if (!student) {
      return res.status(404).json({ error: "Student not found in registry." });
    }

    const sessionFilter = {
      department: student.department,
      semester: student.semester,
      status: "COMPLETED",
    };

    const [completedSessions, facDocs] = await Promise.all([
      Session.find(sessionFilter)
        .select("_id facultyId subjectCode classroom department semester division startedAt endedAt")
        .sort({ startedAt: -1 })
        .lean(),
      Faculty.find({ department: student.department })
        .select("universityId fullName subjects")
        .lean(),
    ]);

    const facultyNameMap = new Map();
    const subjectMetaMap = new Map();
    for (const f of facDocs) {
      const fId = String(f.universityId || "").toUpperCase();
      facultyNameMap.set(fId, f.fullName);
      for (const sub of f.subjects || []) {
        const key = `${Number(sub.semester)}::${String(sub.subjectCode || "").toUpperCase()}`;
        if (!subjectMetaMap.has(key)) {
          subjectMetaMap.set(key, {
            subjectName: sub.subjectName || "",
            facultyId: fId,
            facultyName: f.fullName || fId,
          });
        }
      }
    }

    const sessionMap = new Map(
      completedSessions.map((s) => [s._id.toString(), s])
    );

    const attendanceRecords = completedSessions.length
      ? await Attendance.find({
          sessionId: { $in: completedSessions.map((s) => s._id) },
          studentId: student.studentId,
        })
          .select("sessionId subjectCode status framesMatched confidence markedBy createdAt")
          .lean()
      : [];

    const subjectStats = new Map();
    const sessionLog = [];
    let attendedCount = 0;
    let totalSessions = 0;

    for (const rec of attendanceRecords) {
      const sess = sessionMap.get(rec.sessionId.toString());
      if (!sess) continue;

      const subCode = String(sess.subjectCode || rec.subjectCode || "").toUpperCase();
      const facId = String(sess.facultyId || "").toUpperCase();
      const meta = subjectMetaMap.get(`${student.semester}::${subCode}`);
      const subjectName = meta?.subjectName || "";
      const facultyName = facultyNameMap.get(facId) || meta?.facultyName || facId;

      totalSessions += 1;
      if (rec.status === "PRESENT") {
        attendedCount += 1;
      }

      if (!subjectStats.has(subCode)) {
        subjectStats.set(subCode, {
          subjectCode: subCode,
          subjectName,
          facultyId: facId,
          facultyName,
          attended: 0,
          total: 0,
        });
      }
      const stat = subjectStats.get(subCode);
      stat.total += 1;
      if (rec.status === "PRESENT") {
        stat.attended += 1;
      }

      sessionLog.push({
        sessionId: sess._id.toString(),
        subjectCode: subCode,
        subjectName,
        facultyId: facId,
        facultyName,
        classroom: sess.classroom || "",
        division: sess.division || student.division || "ALL",
        date: sess.startedAt || rec.createdAt,
        endedAt: sess.endedAt || null,
        status: rec.status,
        framesMatched: rec.framesMatched || 0,
        confidence: rec.confidence || 0,
        markedBy: rec.markedBy || "SYSTEM",
      });
    }

    sessionLog.sort((a, b) => new Date(b.date) - new Date(a.date));

    const subjectWise = Array.from(subjectStats.values())
      .map((s) => {
        const pct = s.total > 0 ? Number(((s.attended / s.total) * 100).toFixed(1)) : 0;
        return {
          ...s,
          percentage: pct,
          status: classifyAttendanceStatus(pct, s.total),
        };
      })
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));

    const overallPercentage =
      totalSessions > 0 ? Number(((attendedCount / totalSessions) * 100).toFixed(1)) : 0;

    return res.json({
      student: {
        _id: student._id,
        studentId: student.studentId,
        name: student.name,
        department: student.department,
        semester: student.semester,
        division: student.division,
        studentEmail: student.studentEmail,
        parentEmail: student.parentEmail,
        parentPhone: student.parentPhone || "",
        photoUrl: student.photoUrl || "",
        faceEnrolled: Boolean(student.faceEnrolled),
        embeddingsCount: Array.isArray(student.embeddings) ? student.embeddings.length : 0,
        lastAbsentAlertDate: student.lastAbsentAlertDate || null,
        createdAt: student.createdAt,
      },
      summary: {
        overallPercentage,
        attendedCount,
        totalSessions,
        riskLevel: classifyAttendanceStatus(overallPercentage, totalSessions),
      },
      subjectWise,
      sessionLog,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  selfVerifyStudent,
  selfEnrollStudent,
  bulkImportStudents,
  enrollStudent,
  listStudents,
  getStudentAnalytics,
  resetStudentFace,
  deleteStudent,
  buildDivisionFilter,
};
