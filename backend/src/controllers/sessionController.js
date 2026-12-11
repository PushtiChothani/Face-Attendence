const { Readable } = require("stream");
const axios = require("axios");
const mongoose = require("mongoose");
const Attendance = require("../models/Attendance");
const Faculty = require("../models/Faculty");
const Session = require("../models/Session");
const Student = require("../models/Student");
const Timetable = require("../models/Timetable");
const ExtraLecture = require("../models/ExtraLecture");
const EditRequest = require("../models/EditRequest");
const {
  dispatchAbsenteeAlertForRecord,
  computeDetentionAnalytics,
} = require("./attendanceController");
const { buildDivisionFilter } = require("./studentController");
const { getAlertSettings } = require("../services/dailyAlertService");
const {
  formatLocalDateYYYYMMDD,
  evaluateSessionScanAccess,
  evaluateSessionEditAccess,
  annotateSessionsLockState,
} = require("../services/scheduleLockService");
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

    // Enforce published timetable time-window unless Demo Time-Lock Bypass is enabled
    const alertSettings = await getAlertSettings();
    if (!alertSettings?.demoTimeLockBypass) {
      const now = new Date();
      const dayCode = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][now.getDay()];
      const todayDate = formatLocalDateYYYYMMDD(now);
      const nowMin = now.getHours() * 60 + now.getMinutes();

      const [recurringSlots, extraSlots] = await Promise.all([
        dayCode === "SUN"
          ? Promise.resolve([])
          : Timetable.find({
              facultyId,
              department: cleanDept,
              semester: semesterNum,
              subjectCode: cleanSubject,
              dayOfWeek: dayCode,
              isPublished: { $ne: false },
            }).lean(),
        ExtraLecture.find({
          facultyId,
          department: cleanDept,
          semester: semesterNum,
          subjectCode: cleanSubject,
          specificDate: todayDate,
        }).lean(),
      ]);

      const matchingDaySlots = [...recurringSlots, ...extraSlots];

      const divCompatible = matchingDaySlots.filter((s) => {
        const slotDiv = String(s.division || "ALL").trim().toUpperCase();
        return slotDiv === "ALL" || cleanDivision === "ALL" || slotDiv === cleanDivision;
      });

      if (divCompatible.length === 0) {
        const weekdayLabel = now.toLocaleDateString("en-US", { weekday: "long" });
        const dayPart = String(now.getDate()).padStart(2, "0");
        const monthPart = now.toLocaleDateString("en-US", { month: "short" });
        const formattedToday = `${weekdayLabel}, ${dayPart} ${monthPart} ${now.getFullYear()}`;
        return res.status(403).json({
          error: `Locked: ${cleanSubject} has no lecture scheduled on ${formattedToday}. Arrange an Extra Lecture or enable "Demo Time-Lock Bypass" in Institution Settings.`,
          code: "TIME_LOCK_BLOCKED",
        });
      }

      if (nowMin >= 18 * 60) {
        return res.status(403).json({
          error: "Attendance for today locked at 6:00 PM. Request HOD approval to unlock.",
          code: "CLASS_WINDOW_ENDED",
        });
      }

      const openSlot = divCompatible.find((s) => {
        const [sh, sm] = String(s.startTime || "").split(":").map(Number);
        if (!Number.isFinite(sh)) return false;
        const sMin = sh * 60 + (sm || 0);
        return nowMin >= sMin && nowMin < 18 * 60;
      });

      if (!openSlot) {
        const earliestStart = divCompatible
          .map((s) => s.startTime)
          .sort()[0];
        return res.status(403).json({
          error: `Time-Lock Active: ${cleanSubject} starts at ${earliestStart} today. You can open Live Kiosk from its scheduled start time until 6:00 PM.`,
          code: "TIME_LOCK_BLOCKED",
        });
      }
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

    const lockAnnotated = await annotateSessionsLockState(enrichedSessions, req.faculty);

    return res.json({ sessions: lockAnnotated, count: lockAnnotated.length });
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

    const access = await evaluateSessionEditAccess(session, req.faculty);

    return res.json({
      session: {
        ...session,
        isTimeLocked: access.isTimeLocked,
        unlockMode: access.unlockMode,
        slotEndAt: access.slotEndAt,
        graceEndsAt: access.graceEndsAt,
        approvedUntil: access.approvedUntil,
        editRequestStatus: access.editRequestStatus,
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

    const access = await evaluateSessionEditAccess(session, req.faculty);

    return res.json({
      session: {
        ...session,
        isTimeLocked: access.isTimeLocked,
        unlockMode: access.unlockMode,
        slotEndAt: access.slotEndAt,
        graceEndsAt: access.graceEndsAt,
        approvedUntil: access.approvedUntil,
        editRequestStatus: access.editRequestStatus,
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

    const roster = await Attendance.find({
      sessionId: session._id,
      facultyId,
    }).sort({ studentId: 1 });

    // Do not send immediate absentee or detention emails during/after live session scanning.
    // Consolidated daily absentee digests are dispatched once per day after college hours.
    return res.json({
      session,
      roster,
      emailsDispatched: 0,
      emailErrors: [],
      detentionWarningsSent: 0,
      detentionWarningErrors: [],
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

    const scanAccess = await evaluateSessionScanAccess(session, req.faculty);
    if (!scanAccess.allowed) {
      session.status = "COMPLETED";
      session.endedAt = new Date();
      await session.save();
      sessionEmbeddingCache.delete(session._id.toString());
      return res.status(scanAccess.statusCode || 403).json({
        error: scanAccess.error,
        code: scanAccess.code || "CLASS_WINDOW_ENDED",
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
 * GET /api/analytics/shortage
 */
async function getAttendanceShortage(req, res, next) {
  try {
    const analytics = await computeDetentionAnalytics({
      faculty: req.faculty,
      scope: req.query.scope || "subject",
      department: req.query.department,
      semester: req.query.semester,
      division: req.query.division,
      subjectCode: req.query.subjectCode,
    });

    return res.json({
      threshold: analytics.threshold,
      detainedThreshold: analytics.detainedThreshold,
      scope: analytics.scope,
      completedSessionsCount: analytics.completedSessionsCount,
      detainedRiskCount: analytics.detainedRiskCount,
      warningCount: analytics.warningCount,
      count: analytics.students.length,
      students: analytics.students,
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
    const {
      studentId,
      sendAll,
      scope = "subject",
      semester,
      division,
      subjectCode,
      department,
    } = req.body || {};
    const targetStudentId = String(studentId || "").trim().toUpperCase();

    if (!sendAll && !targetStudentId) {
      return res.status(400).json({
        error: "Provide either studentId or sendAll: true.",
      });
    }

    const { students: shortageStudents } = await computeDetentionAnalytics({
      faculty: req.faculty,
      scope,
      semester,
      division,
      subjectCode,
      department,
    });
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
          sent: true,
          status: "SENT",
          messageId: result.messageId,
        });
      } catch (err) {
        failedCount += 1;
        details.push({
          studentId: student.studentId,
          studentName: student.name,
          attendancePercentage: student.attendancePercentage,
          sent: false,
          status: "FAILED",
          error: err.message || "Failed to send detention warning email.",
        });
      }
    }

    const message =
      sentCount > 0
        ? `Sent ${sentCount} detention warning email${sentCount === 1 ? "" : "s"}${
            failedCount > 0 ? ` (${failedCount} failed)` : ""
          }.`
        : failedCount > 0
          ? `Failed to send ${failedCount} warning email(s): ${details[0]?.error || "SMTP error"}`
          : "No eligible students below 75% to notify.";

    return res.json({
      message,
      sentCount,
      failedCount,
      results: details,
      details,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/sessions/:id
 * Validates slot-window lock for faculty attendance/session modifications.
 */
async function updateSessionRecord(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }

    const sessionQuery = isHod ? { _id: id, department } : { _id: id, facultyId };
    const session = await Session.findOne(sessionQuery);
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    const editAccess = await evaluateSessionEditAccess(session, req.faculty);
    if (!editAccess.allowed) {
      return res.status(editAccess.statusCode || 403).json({
        error: editAccess.error,
        code: editAccess.code || "CLASS_WINDOW_ENDED",
      });
    }

    if (req.body?.status === "COMPLETED") {
      session.status = "COMPLETED";
      session.endedAt = session.endedAt || new Date();
      await session.save();
    }

    return res.json({ session });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/sessions/:id/request-edit
 * Faculty submits an HOD unlock request for a locked session after the 5:00-6:00 PM grace window.
 */
async function requestSessionEdit(req, res, next) {
  try {
    const { facultyId, isHod, department } = getSessionAccessScope(req);
    const { id } = req.params;
    const reason = String(req.body?.reason || "").trim();

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid session ID." });
    }
    if (!reason) {
      return res.status(400).json({ error: "Please enter a brief reason for unlocking attendance edits." });
    }

    const sessionQuery = isHod ? { _id: id, department } : { _id: id, facultyId };
    const session = await Session.findOne(sessionQuery).lean();
    if (!session) {
      return res.status(404).json({ error: "Session not found." });
    }

    const access = await evaluateSessionEditAccess(session, req.faculty);
    if (access.allowed && access.unlockMode !== "HOD") {
      return res.status(400).json({
        error: "Attendance editing is already unlocked for this session.",
      });
    }

    const existingPending = await EditRequest.findOne({
      sessionId: session._id,
      facultyId: session.facultyId,
      status: "PENDING",
    });
    if (existingPending) {
      return res.status(409).json({
        error: "An HOD unlock request for this lecture is already pending review.",
        editRequest: existingPending,
      });
    }

    const lectureDate = formatLocalDateYYYYMMDD(session.startedAt || session.createdAt);
    const created = await EditRequest.create({
      sessionId: session._id,
      department: session.department,
      facultyId: session.facultyId,
      facultyName: req.faculty?.fullName || session.facultyId,
      subjectCode: session.subjectCode,
      semester: session.semester,
      division: session.division || "ALL",
      lectureDate,
      reason,
      status: "PENDING",
    });

    return res.status(201).json({
      message: "Unlock request sent to your Head of Department for review.",
      editRequest: created,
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
  updateSessionRecord,
  requestSessionEdit,
  endSession,
  deleteSession,
  scanFrame,
  scanRtsp,
  scanBurst,
  exportSessionCsv,
  getAttendanceShortage,
  sendDetentionWarning,
};
