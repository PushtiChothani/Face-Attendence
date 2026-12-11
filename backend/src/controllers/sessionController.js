const { Readable } = require("stream");
const axios = require("axios");
const mongoose = require("mongoose");
const Attendance = require("../models/Attendance");
const Faculty = require("../models/Faculty");
const Session = require("../models/Session");
const Student = require("../models/Student");
const { dispatchAbsenteeAlertForRecord } = require("./attendanceController");
const { buildDivisionFilter } = require("./studentController");
const { sendDetentionWarningEmail } = require("../services/emailService");

const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || "http://127.0.0.1:8000").replace(
  /\/+$/,
  ""
);
const SIMILARITY_THRESHOLD = 0.34;
const INSTANT_LOCK_THRESHOLD = 0.62;
const TEMPORAL_VOTE_TARGET = 3;

const sessionEmbeddingCache = new Map();

function escapeCsvField(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

/**
 * POST /api/sessions/start
 * Create an ACTIVE session under (facultyId, subjectCode, department, semester, division)
 * and pre-populate ABSENT records from the shared central Student registry.
 */
async function startSession(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const { subjectCode, classroom, department, semester, division } = req.body || {};

    const cleanSubject = String(subjectCode || "").trim().toUpperCase();
    const cleanClassroom = String(classroom || "").trim().toUpperCase();
    const cleanDept = String(department || req.faculty.department || "")
      .trim()
      .toUpperCase();
    const semesterNum = parseSemester(semester);
    const cleanDivision = normalizeDivision(division);

    if (!cleanSubject || !cleanClassroom || !cleanDept || !semesterNum) {
      return res.status(400).json({
        error:
          "subjectCode, classroom, department, and valid semester (>=1) are all required.",
      });
    }

    const session = await Session.create({
      facultyId,
      subjectCode: cleanSubject,
      classroom: cleanClassroom,
      department: cleanDept,
      semester: semesterNum,
      division: cleanDivision,
      status: "ACTIVE",
      startedAt: new Date(),
      endedAt: null,
    });

    const batchStudents = await Student.find({
      department: cleanDept,
      semester: semesterNum,
      ...buildDivisionFilter(cleanDivision),
    })
      .select("studentId name photoUrl faceEnrolled embedding")
      .sort({ studentId: 1 });

    sessionEmbeddingCache.set(
      session._id.toString(),
      batchStudents
        .filter(
          (student) =>
            student.faceEnrolled === true &&
            Array.isArray(student.embedding) &&
            student.embedding.length > 0
        )
        .map((student) => ({
          studentId: student.studentId,
          name: student.name,
          embedding: student.embedding,
        }))
    );

    if (batchStudents.length > 0) {
      const attendanceDocs = batchStudents.map((student) => ({
        facultyId,
        semester: semesterNum,
        division: cleanDivision,
        subjectCode: cleanSubject,
        sessionId: session._id,
        studentId: student.studentId,
        name: student.name,
        photoUrl: student.photoUrl || "",
        status: "ABSENT",
        framesMatched: 0,
        confidence: 0,
        markedBy: "SYSTEM",
      }));
      await Attendance.insertMany(attendanceDocs);
    }

    const roster = await Attendance.find({
      sessionId: session._id,
      facultyId,
    }).sort({ studentId: 1 });

    return res.status(201).json({
      session,
      roster,
    });
  } catch (err) {
    return next(err);
  }
}

function getSessionAccessScope(req) {
  const facultyId = String(req.faculty?.universityId || "").trim().toUpperCase();
  const isHod = String(req.faculty?.role || "FACULTY").toUpperCase() === "HOD";
  const department = String(req.faculty?.department || "").trim().toUpperCase();
  return { facultyId, isHod, department };
}

/**
 * GET /api/sessions
 * List authenticated faculty's private sessions (or all department sessions for HOD) newest-first.
 */
async function listSessions(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const filter = isHod ? { department } : { facultyId };

    if (isHod && req.query.facultyId && String(req.query.facultyId).trim() !== "") {
      filter.facultyId = String(req.query.facultyId).trim().toUpperCase();
    }

    if (req.query.subjectCode && String(req.query.subjectCode).trim() !== "") {
      filter.subjectCode = String(req.query.subjectCode).trim().toUpperCase();
    }
    if (req.query.classroom && String(req.query.classroom).trim() !== "") {
      filter.classroom = {
        $regex: new RegExp(`^${escapeRegex(String(req.query.classroom).trim())}$`, "i"),
      };
    }
    if (!isHod && req.query.department && String(req.query.department).trim() !== "") {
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
      const div = normalizeDivision(req.query.division);
      if (div !== "ALL") {
        filter.division = div;
      }
    }

    const sessions = await Session.find(filter).sort({ startedAt: -1 }).lean();
    if (sessions.length === 0) {
      return res.json({ sessions: [], count: 0 });
    }

    const sessionIds = sessions.map((s) => s._id);
    const attendanceMatch = isHod
      ? { sessionId: { $in: sessionIds } }
      : { sessionId: { $in: sessionIds }, facultyId };

    const statsRows = await Attendance.aggregate([
      { $match: attendanceMatch },
      {
        $group: {
          _id: "$sessionId",
          totalStudents: { $sum: 1 },
          presentCount: {
            $sum: { $cond: [{ $eq: ["$status", "PRESENT"] }, 1, 0] },
          },
          absentCount: {
            $sum: { $cond: [{ $eq: ["$status", "ABSENT"] }, 1, 0] },
          },
        },
      },
    ]);

    const statsMap = new Map(statsRows.map((row) => [row._id.toString(), row]));

    const sessionFacultyIds = Array.from(
      new Set(sessions.map((s) => String(s.facultyId || "").toUpperCase()).filter(Boolean))
    );
    const facultyDocs = sessionFacultyIds.length
      ? await Faculty.find({ universityId: { $in: sessionFacultyIds } })
          .select("universityId fullName email phone designation role")
          .lean()
      : [];
    const facultyMap = new Map(
      facultyDocs.map((f) => [String(f.universityId || "").toUpperCase(), f])
    );

    const enrichedSessions = sessions.map((session) => {
      const stats = statsMap.get(session._id.toString()) || {
        totalStudents: 0,
        presentCount: 0,
        absentCount: 0,
      };
      const attendancePercentage =
        stats.totalStudents > 0
          ? Number(((stats.presentCount / stats.totalStudents) * 100).toFixed(1))
          : 0;
      const prof = facultyMap.get(String(session.facultyId || "").toUpperCase()) || null;
      return {
        ...session,
        faculty: prof
          ? {
              universityId: prof.universityId,
              fullName: prof.fullName,
              email: prof.email,
              phone: prof.phone || "",
              designation: prof.designation || "Assistant Professor",
              role: prof.role || "FACULTY",
            }
          : {
              universityId: session.facultyId,
              fullName: session.facultyId,
              email: "",
              phone: "",
              designation: "",
              role: "FACULTY",
            },
        totalStudents: stats.totalStudents,
        presentCount: stats.presentCount,
        absentCount: stats.absentCount,
        attendancePercentage,
      };
    });

    return res.json({ sessions: enrichedSessions, count: enrichedSessions.length });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/sessions/:id/details
 */
async function getSessionDetails(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const sessionQuery = isHod ? { _id: id, department } : { _id: id, facultyId };
    const session = await Session.findOne(sessionQuery).lean();
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    const [roster, prof] = await Promise.all([
      Attendance.find(
        isHod ? { sessionId: session._id } : { sessionId: session._id, facultyId }
      )
        .select(
          "facultyId semester division subjectCode sessionId studentId name photoUrl status framesMatched confidence markedBy absentEmailSent absentEmailSentAt createdAt updatedAt"
        )
        .sort({ studentId: 1 })
        .lean(),
      Faculty.findOne({ universityId: session.facultyId })
        .select("universityId fullName email phone designation role")
        .lean(),
    ]);

    const totalStudents = roster.length;
    const presentCount = roster.filter((r) => r.status === "PRESENT").length;
    const absentCount = totalStudents - presentCount;
    const attendancePercentage =
      totalStudents > 0
        ? Number(((presentCount / totalStudents) * 100).toFixed(1))
        : 0;

    return res.json({
      session: {
        ...session,
        faculty: prof
          ? {
              universityId: prof.universityId,
              fullName: prof.fullName,
              email: prof.email,
              phone: prof.phone || "",
              designation: prof.designation || "Assistant Professor",
              role: prof.role || "FACULTY",
            }
          : {
              universityId: session.facultyId,
              fullName: session.facultyId,
              email: "",
              phone: "",
              designation: "",
              role: "FACULTY",
            },
      },
      roster,
      records: roster,
      summary: {
        totalStudents,
        presentCount,
        absentCount,
        attendancePercentage,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/sessions/:id
 */
async function getSessionById(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const sessionQuery = isHod ? { _id: id, department } : { _id: id, facultyId };
    const session = await Session.findOne(sessionQuery).lean();
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    const [roster, prof] = await Promise.all([
      Attendance.find(
        isHod ? { sessionId: session._id } : { sessionId: session._id, facultyId }
      )
        .sort({ studentId: 1 })
        .lean(),
      Faculty.findOne({ universityId: session.facultyId })
        .select("universityId fullName email phone designation role")
        .lean(),
    ]);

    return res.json({
      session: {
        ...session,
        faculty: prof
          ? {
              universityId: prof.universityId,
              fullName: prof.fullName,
              email: prof.email,
              phone: prof.phone || "",
              designation: prof.designation || "Assistant Professor",
              role: prof.role || "FACULTY",
            }
          : {
              universityId: session.facultyId,
              fullName: session.facultyId,
              email: "",
              phone: "",
              designation: "",
              role: "FACULTY",
            },
      },
      roster,
      records: roster,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/sessions/:id/end
 */
async function endSession(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const session = await Session.findOne({ _id: id, facultyId });
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    session.status = "COMPLETED";
    session.endedAt = session.endedAt || new Date();
    await session.save();
    sessionEmbeddingCache.delete(session._id.toString());

    const pendingAbsentRecords = await Attendance.find({
      sessionId: session._id,
      facultyId,
      status: "ABSENT",
      absentEmailSent: { $ne: true },
    });

    let emailsDispatched = 0;
    const emailErrors = [];
    if (pendingAbsentRecords.length > 0) {
      const absentStudentIds = pendingAbsentRecords.map((r) => r.studentId);
      const students = await Student.find({
        department: session.department,
        semester: session.semester,
        studentId: { $in: absentStudentIds },
      }).select("studentId studentEmail parentEmail");
      const studentMap = new Map(students.map((s) => [s.studentId, s]));

      for (const record of pendingAbsentRecords) {
        const dispatchResult = await dispatchAbsenteeAlertForRecord(
          record,
          session,
          studentMap
        );
        if (dispatchResult.sent) {
          emailsDispatched += 1;
        } else if (!dispatchResult.skipped) {
          emailErrors.push({
            studentId: record.studentId,
            reason: dispatchResult.reason,
          });
        }
      }
    }

    const roster = await Attendance.find({
      sessionId: session._id,
      facultyId,
    }).sort({ studentId: 1 });

    let detentionWarningsSent = 0;
    const detentionWarningErrors = [];
    try {
      const rosterStudentIds = new Set(roster.map((r) => r.studentId));
      const { students: shortageStudents } = await computeShortageStudents(
        facultyId,
        {
          department: session.department,
          semester: session.semester,
          division: session.division,
          subjectCode: session.subjectCode,
        }
      );
      const impactedStudents = shortageStudents.filter((s) =>
        rosterStudentIds.has(s.studentId)
      );

      for (const student of impactedStudents) {
        try {
          await sendDetentionWarningEmail({
            studentName: student.name,
            studentId: student.studentId,
            department: student.department,
            semester: student.semester,
            studentEmail: student.studentEmail,
            parentEmail: student.parentEmail,
            attendedCount: student.presentSessions,
            totalSessions: student.totalSessions,
            attendancePercentage: student.attendancePercentage,
          });
          detentionWarningsSent += 1;
        } catch (warnErr) {
          detentionWarningErrors.push({
            studentId: student.studentId,
            reason: warnErr.message,
          });
        }
      }
    } catch (autoWarnErr) {
      console.error(
        "[SessionController] Failed during auto detention warning check:",
        autoWarnErr.message
      );
    }

    return res.json({
      session,
      roster,
      emailsDispatched,
      emailErrors,
      detentionWarningsSent,
      detentionWarningErrors,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/sessions/:id
 */
async function deleteSession(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const deleted = await Session.findOneAndDelete(
      isHod ? { _id: id, department } : { _id: id, facultyId }
    );
    if (!deleted) {
      return res.status(404).json({ error: "Session not found." });
    }

    sessionEmbeddingCache.delete(id.toString());
    const attendanceCleanup = await Attendance.deleteMany(
      isHod ? { sessionId: deleted._id } : { sessionId: deleted._id, facultyId }
    );

    return res.json({
      message: "Session and associated attendance records deleted.",
      session: deleted,
      deletedAttendanceCount: attendanceCleanup.deletedCount || 0,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Load face-enrolled central student embeddings for a session's roster.
 */
async function getSessionEnrolledEmbeddings(session) {
  const cacheKey = session._id.toString();
  if (sessionEmbeddingCache.has(cacheKey)) {
    return sessionEmbeddingCache.get(cacheKey);
  }

  const existingRoster = await Attendance.find({
    sessionId: session._id,
    facultyId: session.facultyId,
  }).select("studentId");
  const rosterStudentIds = existingRoster.map((r) => r.studentId);

  if (rosterStudentIds.length === 0) {
    sessionEmbeddingCache.set(cacheKey, []);
    return [];
  }

  const students = await Student.find({
    department: session.department,
    semester: session.semester,
    studentId: { $in: rosterStudentIds },
    faceEnrolled: true,
  }).select("studentId name embedding embeddings");

  const cachedEmbeddings = students
    .filter((s) => Array.isArray(s.embedding) && s.embedding.length > 0)
    .map((student) => ({
      studentId: student.studentId,
      name: student.name,
      embedding: student.embedding,
      ...(Array.isArray(student.embeddings) && student.embeddings.length > 0
        ? { embeddings: student.embeddings }
        : {}),
    }));

  sessionEmbeddingCache.set(cacheKey, cachedEmbeddings);
  return cachedEmbeddings;
}

/**
 * Apply 3-frame temporal voting across one or more sampled frames and return the updated roster.
 */
async function applyTemporalVoting(sessionId, facultyId, scan) {
  const frameScans = Array.isArray(scan?.frameResults) ? scan.frameResults : [scan];

  const batchIncrements = new Map();
  const batchInstantLocks = new Set();
  const batchMaxConfidence = new Map();

  for (const frameScan of frameScans) {
    const matches = Array.isArray(frameScan?.matches) ? frameScan.matches : [];

    const perFrameBestConfidence = new Map();
    for (const match of matches) {
      if (
        match &&
        match.studentId &&
        typeof match.confidence === "number" &&
        match.confidence >= SIMILARITY_THRESHOLD
      ) {
        const prev = perFrameBestConfidence.get(match.studentId) ?? -1;
        if (match.confidence > prev) {
          perFrameBestConfidence.set(match.studentId, match.confidence);
        }
      }
    }

    for (const [studentId, frameConfidence] of perFrameBestConfidence.entries()) {
      if (frameConfidence >= INSTANT_LOCK_THRESHOLD) {
        batchInstantLocks.add(studentId);
      } else {
        batchIncrements.set(studentId, (batchIncrements.get(studentId) || 0) + 1);
      }
      const prevMax = batchMaxConfidence.get(studentId) ?? 0;
      if (frameConfidence > prevMax) {
        batchMaxConfidence.set(studentId, frameConfidence);
      }
    }
  }

  const matchedStudentIds = new Set([
    ...batchIncrements.keys(),
    ...batchInstantLocks.values(),
  ]);

  for (const studentId of matchedStudentIds) {
    const record = await Attendance.findOne({ sessionId, facultyId, studentId });
    if (!record) {
      continue;
    }

    const bestConfidence = batchMaxConfidence.get(studentId) ?? 0;
    const incrementCount = batchIncrements.get(studentId) || 0;

    if (batchInstantLocks.has(studentId)) {
      record.framesMatched = Math.max(record.framesMatched, TEMPORAL_VOTE_TARGET);
    } else {
      record.framesMatched += incrementCount;
    }

    record.confidence = Math.max(record.confidence || 0, bestConfidence);

    if (
      record.markedBy !== "FACULTY_OVERRIDE" &&
      record.framesMatched >= TEMPORAL_VOTE_TARGET
    ) {
      record.status = "PRESENT";
    }

    await record.save();
  }

  return Attendance.find({ sessionId, facultyId }).sort({ studentId: 1 });
}

async function handleSessionScan(
  req,
  res,
  next,
  { mlEndpoint, payloadBuilder, unreachableMsg, timeoutMs = 30000 }
) {
  try {
    const facultyId = req.faculty.universityId;
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const session = await Session.findOne({ _id: id, facultyId });
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    if (session.status !== "ACTIVE") {
      return res.status(400).json({
        error: "Cannot scan frames for a session that is not ACTIVE.",
      });
    }

    const { threshold } = req.body;
    const effectiveThreshold =
      typeof threshold === "number" && Number.isFinite(threshold)
        ? Math.max(SIMILARITY_THRESHOLD, Math.min(1, threshold))
        : SIMILARITY_THRESHOLD;

    const enrolledStudents = await getSessionEnrolledEmbeddings(session);
    const mlPayload = payloadBuilder(enrolledStudents, effectiveThreshold);

    let mlResponse;
    try {
      mlResponse = await axios.post(`${ML_SERVICE_URL}${mlEndpoint}`, mlPayload, {
        timeout: timeoutMs,
        proxy: false,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });
    } catch (err) {
      if (err.response) {
        return res.status(err.response.status).json({
          error:
            err.response.data?.detail ||
            err.response.data?.error ||
            "ML service failed to process frame.",
        });
      }
      return res.status(502).json({
        error: unreachableMsg,
        details: err.message,
      });
    }

    const scan = mlResponse.data || { matches: [], totalFaces: 0, unknownCount: 0 };
    const roster = await applyTemporalVoting(session._id, facultyId, scan);
    return res.json({ scan, roster });
  } catch (err) {
    return next(err);
  }
}

async function scanFrame(req, res, next) {
  const { imageBase64 } = req.body;
  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ error: "imageBase64 is required." });
  }

  return handleSessionScan(req, res, next, {
    mlEndpoint: "/recognize-frame",
    payloadBuilder: (enrolledStudents, threshold) => ({
      imageBase64,
      enrolledStudents,
      threshold,
    }),
    unreachableMsg: "ML service is unreachable during frame recognition.",
  });
}

async function scanRtsp(req, res, next) {
  const { rtspUrl } = req.body;
  if (!rtspUrl || typeof rtspUrl !== "string" || !/^rtsps?:\/\//i.test(rtspUrl.trim())) {
    return res.status(400).json({
      error: "A valid rtspUrl starting with 'rtsp://' or 'rtsps://' is required.",
    });
  }

  return handleSessionScan(req, res, next, {
    mlEndpoint: "/recognize-rtsp",
    payloadBuilder: (enrolledStudents, threshold) => ({
      rtspUrl: rtspUrl.trim(),
      enrolledStudents,
      threshold,
    }),
    unreachableMsg: "ML service is unreachable during RTSP frame recognition.",
  });
}

async function scanBurst(req, res, next) {
  const { frames } = req.body;
  if (
    !Array.isArray(frames) ||
    frames.length === 0 ||
    frames.some((frame) => typeof frame !== "string" || frame.trim().length === 0)
  ) {
    return res.status(400).json({
      error: "frames must be a non-empty array of base64 image strings.",
    });
  }

  return handleSessionScan(req, res, next, {
    mlEndpoint: "/recognize-batch",
    timeoutMs: 60000,
    payloadBuilder: (enrolledStudents, threshold) => ({
      imagesBase64: frames,
      enrolledStudents,
      threshold,
    }),
    unreachableMsg: "ML service is unreachable during burst recognition.",
  });
}

/**
 * GET /api/sessions/:id/export
 */
async function exportSessionCsv(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const session = await Session.findOne(
      isHod ? { _id: id, department } : { _id: id, facultyId }
    );
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    const roster = await Attendance.find(
      isHod ? { sessionId: session._id } : { sessionId: session._id, facultyId }
    ).sort({ studentId: 1 });

    const headers = [
      "Session ID",
      "Subject Code",
      "Classroom",
      "Department",
      "Semester",
      "Division",
      "Started At",
      "Ended At",
      "Student ID",
      "Student Name",
      "Status",
      "Frames Matched",
      "Confidence",
      "Marked By",
    ];

    const lines = [headers.map(escapeCsvField).join(",")];
    const startedIso = session.startedAt ? new Date(session.startedAt).toISOString() : "";
    const endedIso = session.endedAt ? new Date(session.endedAt).toISOString() : "";

    for (const record of roster) {
      const row = [
        session._id.toString(),
        session.subjectCode,
        session.classroom,
        session.department,
        session.semester,
        session.division || "ALL",
        startedIso,
        endedIso,
        record.studentId,
        record.name,
        record.status,
        record.framesMatched,
        Number(record.confidence || 0).toFixed(4),
        record.markedBy,
      ];
      lines.push(row.map(escapeCsvField).join(","));
    }

    const safeSubject = session.subjectCode.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeClassroom = session.classroom.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeSem = String(session.semester).replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeDiv = String(session.division || "ALL").replace(/[^a-zA-Z0-9_-]/g, "_");
    const datePart = (session.startedAt ? new Date(session.startedAt) : new Date())
      .toISOString()
      .slice(0, 10);
    const filename = `${safeSubject}_${safeClassroom}_Sem${safeSem}_Div${safeDiv}_${datePart}.csv`;

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    const csvStream = Readable.from([`${lines.join("\r\n")}\r\n`]);
    return csvStream.pipe(res);
  } catch (err) {
    return next(err);
  }
}

/**
 * Compute students whose overall attendance percentage across COMPLETED sessions is below 75%
 * strictly within the authenticated faculty's subject/semester/division scope.
 */
async function computeShortageStudents(facultyId, filters = {}) {
  const sessionFilter = { status: "COMPLETED", facultyId };

  if (filters.department && String(filters.department).trim() !== "") {
    sessionFilter.department = String(filters.department).trim().toUpperCase();
  }
  if (filters.semester !== undefined && String(filters.semester).trim() !== "") {
    const semNum = parseSemester(filters.semester);
    if (semNum) {
      sessionFilter.semester = semNum;
    }
  }
  if (filters.division && String(filters.division).trim() !== "") {
    const div = normalizeDivision(filters.division);
    if (div !== "ALL") {
      sessionFilter.division = div;
    }
  }
  if (filters.subjectCode && String(filters.subjectCode).trim() !== "") {
    sessionFilter.subjectCode = String(filters.subjectCode).trim().toUpperCase();
  }

  const completedSessions = await Session.find(sessionFilter).select(
    "_id department semester division subjectCode"
  );
  if (completedSessions.length === 0) {
    return { completedSessionsCount: 0, students: [] };
  }

  const completedIds = completedSessions.map((s) => s._id);
  const sessionMetaMap = new Map(
    completedSessions.map((s) => [s._id.toString(), s])
  );

  const aggregated = await Attendance.aggregate([
    { $match: { sessionId: { $in: completedIds }, facultyId } },
    {
      $group: {
        _id: {
          studentId: "$studentId",
          semester: "$semester",
          division: "$division",
          subjectCode: "$subjectCode",
        },
        name: { $first: "$name" },
        firstSessionId: { $first: "$sessionId" },
        totalSessions: { $sum: 1 },
        presentSessions: {
          $sum: {
            $cond: [{ $eq: ["$status", "PRESENT"] }, 1, 0],
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        studentId: "$_id.studentId",
        semester: "$_id.semester",
        division: "$_id.division",
        subjectCode: "$_id.subjectCode",
        name: 1,
        firstSessionId: 1,
        totalSessions: 1,
        presentSessions: 1,
        absentSessions: { $subtract: ["$totalSessions", "$presentSessions"] },
        attendancePercentage: {
          $round: [
            {
              $multiply: [
                { $divide: ["$presentSessions", "$totalSessions"] },
                100,
              ],
            },
            2,
          ],
        },
      },
    },
    { $match: { attendancePercentage: { $lt: 75 } } },
    { $sort: { attendancePercentage: 1, studentId: 1 } },
  ]);

  const studentIds = [...new Set(aggregated.map((entry) => entry.studentId))];
  const studentLookup = { studentId: { $in: studentIds } };
  if (sessionFilter.department) studentLookup.department = sessionFilter.department;
  if (sessionFilter.semester) studentLookup.semester = sessionFilter.semester;

  const profiles =
    studentIds.length > 0
      ? await Student.find(studentLookup).select(
          "studentId name department semester division studentEmail parentEmail"
        )
      : [];
  const profileMap = new Map(
    profiles.map((p) => [`${p.department}::${p.semester}::${p.studentId}`, p])
  );

  const students = aggregated.map((entry) => {
    const fallbackSession = entry.firstSessionId
      ? sessionMetaMap.get(entry.firstSessionId.toString())
      : null;
    const dept = fallbackSession?.department || sessionFilter.department || "";
    const sem = entry.semester || fallbackSession?.semester || "";
    const profile =
      profileMap.get(`${dept}::${sem}::${entry.studentId}`) ||
      profiles.find((p) => p.studentId === entry.studentId && Number(p.semester) === Number(sem));

    return {
      studentId: entry.studentId,
      name: profile?.name || entry.name,
      totalSessions: entry.totalSessions,
      presentSessions: entry.presentSessions,
      absentSessions: entry.absentSessions,
      attendancePercentage: entry.attendancePercentage,
      department: profile?.department || dept,
      semester: profile?.semester || sem,
      division: profile?.division || entry.division || fallbackSession?.division || "ALL",
      subjectCode: entry.subjectCode || fallbackSession?.subjectCode || "",
      studentEmail: profile?.studentEmail || "",
      parentEmail: profile?.parentEmail || "",
    };
  });

  return {
    completedSessionsCount: completedSessions.length,
    students,
  };
}

/**
 * GET /api/analytics/shortage
 */
async function getAttendanceShortage(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const { completedSessionsCount, students } = await computeShortageStudents(
      facultyId,
      {
        department: req.query.department,
        semester: req.query.semester,
        division: req.query.division,
        subjectCode: req.query.subjectCode,
      }
    );

    const sanitizedStudents = students.map(
      ({ studentEmail: _s, parentEmail: _p, ...rest }) => rest
    );

    return res.json({
      threshold: 75,
      completedSessionsCount,
      count: sanitizedStudents.length,
      students: sanitizedStudents,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/analytics/send-detention-warning
 */
async function sendDetentionWarning(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const { studentId, sendAll, semester, division, subjectCode, department } =
      req.body || {};
    const targetStudentId = String(studentId || "").trim().toUpperCase();

    if (!sendAll && !targetStudentId) {
      return res.status(400).json({
        error: "Provide either studentId or sendAll: true.",
      });
    }

    const { students: shortageStudents } = await computeShortageStudents(
      facultyId,
      { semester, division, subjectCode, department }
    );
    let targets = shortageStudents;

    if (!sendAll) {
      const match = shortageStudents.find(
        (s) => String(s.studentId).trim().toUpperCase() === targetStudentId
      );
      if (!match) {
        return res.status(404).json({
          error: `Student '${targetStudentId}' is not below 75% attendance across completed sessions.`,
        });
      }
      targets = [match];
    }

    let sentCount = 0;
    let failedCount = 0;
    const details = [];

    for (const student of targets) {
      try {
        const result = await sendDetentionWarningEmail({
          studentName: student.name,
          studentId: student.studentId,
          department: student.department,
          semester: student.semester,
          studentEmail: student.studentEmail,
          parentEmail: student.parentEmail,
          attendedCount: student.presentSessions,
          totalSessions: student.totalSessions,
          attendancePercentage: student.attendancePercentage,
        });
        sentCount += 1;
        details.push({
          studentId: student.studentId,
          studentName: student.name,
          attendancePercentage: student.attendancePercentage,
          status: "SENT",
          messageId: result.messageId,
        });
      } catch (err) {
        failedCount += 1;
        details.push({
          studentId: student.studentId,
          studentName: student.name,
          attendancePercentage: student.attendancePercentage,
          status: "FAILED",
          error: err.message || "Failed to send detention warning email.",
        });
      }
    }

    return res.json({
      sentCount,
      failedCount,
      details,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  startSession,
  listSessions,
  getSessionById,
  getSessionDetails,
  endSession,
  deleteSession,
  scanFrame,
  scanRtsp,
  scanBurst,
  exportSessionCsv,
  getAttendanceShortage,
  sendDetentionWarning,
};
