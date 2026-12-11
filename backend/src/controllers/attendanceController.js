const mongoose = require("mongoose");
const Attendance = require("../models/Attendance");
const Faculty = require("../models/Faculty");
const Session = require("../models/Session");
const Student = require("../models/Student");
const { sendAbsenteeAlert } = require("../services/emailService");
const { evaluateSessionEditAccess } = require("../services/scheduleLockService");

/**
 * Dispatch an absentee email alert for one Attendance record and mark it sent ONLY on confirmed delivery.
 * @returns {Promise<{ sent: boolean, reason?: string, statusCode?: number, messageId?: string, skipped?: boolean }>}
 */
async function dispatchAbsenteeAlertForRecord(
  record,
  session,
  studentMap = null,
  { force = false } = {}
) {
  if (!record || record.status !== "ABSENT") {
    return {
      sent: false,
      statusCode: 400,
      reason: "Absentee email can only be sent for records marked ABSENT.",
    };
  }

  if (!force && record.absentEmailSent) {
    return { sent: false, skipped: true };
  }

  const studentLookup = {
    semester: record.semester,
    studentId: record.studentId,
  };
  if (session?.department) {
    studentLookup.department = session.department;
  }

  const student = studentMap
    ? studentMap.get(record.studentId)
    : await Student.findOne(studentLookup).select(
        "studentId studentEmail parentEmail"
      );

  if (!student?.studentEmail) {
    const reason = `No studentEmail found on record for ${record.studentId} (${record.name}).`;
    console.warn(`[AttendanceEmail] ${reason}`);
    return { sent: false, statusCode: 400, reason };
  }

  const result = await sendAbsenteeAlert({
    studentName: record.name,
    studentId: record.studentId,
    studentEmail: student.studentEmail,
    parentEmail: student.parentEmail || "",
    subjectCode: session?.subjectCode || record.subjectCode || "Class Session",
    classroom: session?.classroom || "Classroom",
    date: session?.startedAt || new Date(),
  });

  if (result?.sent === true) {
    record.absentEmailSent = true;
    record.absentEmailSentAt = new Date();
    await record.save();
    return { sent: true, messageId: result.messageId };
  }

  return {
    sent: false,
    statusCode: result?.statusCode || 500,
    reason: result?.reason || "Failed to send absentee email.",
  };
}

/**
 * GET /api/attendance/student/:studentId
 * Return session attendance records for a specific student strictly scoped to the authenticated faculty.
 */
async function getStudentAttendanceHistory(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const studentId = String(req.params.studentId || "").trim();
    if (!studentId) {
      return res.status(400).json({ error: "studentId is required." });
    }

    const query = { facultyId, studentId };
    if (req.query.semester !== undefined && String(req.query.semester).trim() !== "") {
      const semNum = Number(req.query.semester);
      if (Number.isInteger(semNum) && semNum >= 1) {
        query.semester = semNum;
      }
    }
    if (req.query.subjectCode && String(req.query.subjectCode).trim() !== "") {
      query.subjectCode = String(req.query.subjectCode).trim().toUpperCase();
    }
    if (req.query.division && String(req.query.division).trim() !== "") {
      const div = String(req.query.division).trim().toUpperCase();
      if (div !== "ALL") {
        query.division = div;
      }
    }

    const records = await Attendance.find(query)
      .populate(
        "sessionId",
        "subjectCode classroom department semester division startedAt endedAt status"
      )
      .lean();

    const formatted = records
      .filter((rec) => rec.sessionId && typeof rec.sessionId === "object")
      .map((rec) => ({
        recordId: rec._id,
        sessionId: rec.sessionId._id,
        subjectCode: rec.sessionId.subjectCode,
        classroom: rec.sessionId.classroom,
        department: rec.sessionId.department,
        semester: rec.sessionId.semester,
        division: rec.sessionId.division || rec.division || "ALL",
        startedAt: rec.sessionId.startedAt,
        sessionStatus: rec.sessionId.status,
        status: rec.status,
        markedBy: rec.markedBy,
        confidence: rec.confidence,
        absentEmailSent: Boolean(rec.absentEmailSent),
      }))
      .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));

    return res.json({
      studentId,
      count: formatted.length,
      records: formatted,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/attendance/grant
 * Manually create or update an attendance record for a student from the central registry in the faculty's session.
 */
async function grantAttendance(req, res, next) {
  try {
    const facultyId = req.faculty.universityId;
    const isHod = String(req.faculty?.role || "FACULTY").toUpperCase() === "HOD";
    const hodDepartment = String(req.faculty?.department || "").trim().toUpperCase();
    const { sessionId, studentId, status = "PRESENT" } = req.body || {};

    if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
      return res.status(400).json({ error: "A valid sessionId is required." });
    }

    const cleanStudentId = String(studentId || "").trim();
    if (!cleanStudentId) {
      return res.status(400).json({ error: "studentId is required." });
    }

    if (status !== "PRESENT" && status !== "ABSENT") {
      return res.status(400).json({
        error: "status must be either 'PRESENT' or 'ABSENT'.",
      });
    }

    const session = await Session.findOne(
      isHod ? { _id: sessionId, department: hodDepartment } : { _id: sessionId, facultyId }
    );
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

    const student = await Student.findOne({
      department: session.department,
      semester: session.semester,
      studentId: cleanStudentId,
    }).select("studentId name photoUrl");

    if (!student) {
      return res.status(404).json({
        error: `Student '${cleanStudentId}' not found in ${session.department} Sem ${session.semester} registry.`,
      });
    }

    const record = await Attendance.findOneAndUpdate(
      { sessionId: session._id, studentId: student.studentId },
      {
        facultyId: session.facultyId,
        semester: session.semester,
        division: session.division || "ALL",
        subjectCode: session.subjectCode,
        sessionId: session._id,
        studentId: student.studentId,
        name: student.name,
        photoUrl: student.photoUrl || "",
        status,
        markedBy: "FACULTY_OVERRIDE",
        framesMatched: status === "PRESENT" ? 3 : 0,
        confidence: status === "PRESENT" ? 1.0 : 0,
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    return res.status(201).json({
      message: `Attendance granted as ${record.status}.`,
      record,
      emailDispatched: false,
      emailError: null,
    });
  } catch (err) {
    return next(err);
  }
}

async function findAuthorizedAttendanceRecord(req, recordId) {
  const facultyId = req.faculty.universityId;
  const isHod = String(req.faculty?.role || "FACULTY").toUpperCase() === "HOD";
  const hodDepartment = String(req.faculty?.department || "").trim().toUpperCase();

  if (!isHod) {
    const record = await Attendance.findOne({ _id: recordId, facultyId });
    if (!record) return { record: null, session: null };
    const session = await Session.findOne({ _id: record.sessionId, facultyId }).select(
      "facultyId subjectCode classroom department semester division startedAt createdAt"
    );
    return { record, session };
  }

  const record = await Attendance.findById(recordId);
  if (!record) return { record: null, session: null };
  const session = await Session.findOne({
    _id: record.sessionId,
    department: hodDepartment,
  }).select("facultyId subjectCode classroom department semester division startedAt createdAt");
  if (!session) return { record: null, session: null };
  return { record, session };
}

/**
 * PATCH /api/attendance/:recordId
 * Toggle PRESENT/ABSENT (or apply explicit status) and mark as FACULTY_OVERRIDE.
 */
async function overrideAttendance(req, res, next) {
  try {
    const { recordId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return res.status(400).json({ error: "Invalid attendance record ID." });
    }

    const { record, session } = await findAuthorizedAttendanceRecord(req, recordId);
    if (!record) {
      return res.status(404).json({ error: "Attendance record not found." });
    }

    const editAccess = await evaluateSessionEditAccess(session, req.faculty);
    if (!editAccess.allowed) {
      return res.status(editAccess.statusCode || 403).json({
        error: editAccess.error,
        code: editAccess.code || "CLASS_WINDOW_ENDED",
      });
    }

    const requestedStatus = req.body?.status;
    if (requestedStatus !== undefined) {
      if (requestedStatus !== "PRESENT" && requestedStatus !== "ABSENT") {
        return res.status(400).json({
          error: "status must be either 'PRESENT' or 'ABSENT'.",
        });
      }
      record.status = requestedStatus;
    } else {
      record.status = record.status === "PRESENT" ? "ABSENT" : "PRESENT";
    }

    record.markedBy = "FACULTY_OVERRIDE";
    await record.save();

    return res.json({ record, emailDispatched: false, emailError: null });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/attendance/:recordId/resend-email
 * Force sending (or resending) an absentee email alert for an ABSENT Attendance record.
 */
async function resendAbsenteeEmail(req, res, next) {
  try {
    const { recordId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return res.status(400).json({ error: "Invalid attendance record ID." });
    }

    const { record, session } = await findAuthorizedAttendanceRecord(req, recordId);
    if (!record) {
      return res.status(404).json({ error: "Attendance record not found." });
    }

    if (record.status !== "ABSENT") {
      return res.status(400).json({
        error: "Absentee email can only be sent for students marked ABSENT.",
      });
    }

    const dispatchResult = await dispatchAbsenteeAlertForRecord(record, session, null, {
      force: true,
    });

    if (!dispatchResult.sent) {
      return res.status(dispatchResult.statusCode || 500).json({
        success: false,
        error: dispatchResult.reason || "Failed to send absentee email.",
      });
    }

    return res.json({
      success: true,
      message: "Absentee email sent to student & parent",
      messageId: dispatchResult.messageId,
      record,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/attendance/:recordId
 * Remove a single attendance record owned by the authenticated faculty (or within HOD's department).
 */
async function deleteAttendanceRecord(req, res, next) {
  try {
    const { recordId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return res.status(400).json({ error: "Invalid attendance record ID." });
    }

    const { record, session } = await findAuthorizedAttendanceRecord(req, recordId);
    if (!record) {
      return res.status(404).json({ error: "Attendance record not found." });
    }

    const editAccess = await evaluateSessionEditAccess(session, req.faculty);
    if (!editAccess.allowed) {
      return res.status(editAccess.statusCode || 403).json({
        error: editAccess.error,
        code: editAccess.code || "CLASS_WINDOW_ENDED",
      });
    }

    const deleted = await Attendance.findByIdAndDelete(record._id);

    return res.json({
      message: "Attendance record deleted.",
      record: deleted,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Compute students below 75% attendance across either:
 * - scope === "subject": the active subject/semester/division workspace (faculty-scoped unless HOD)
 * - scope === "all": all subjects & semesters across the faculty/HOD's department
 */
async function computeDetentionAnalytics({
  faculty,
  scope = "subject",
  department,
  semester,
  division,
  subjectCode,
} = {}) {
  const cleanScope = String(scope || "subject").toLowerCase() === "all" ? "all" : "subject";
  const facultyId = String(faculty?.universityId || "").trim().toUpperCase();
  const isHod = String(faculty?.role || "FACULTY").toUpperCase() === "HOD";
  const cleanDept = String(department || faculty?.department || "")
    .trim()
    .toUpperCase();

  const sessionFilter = { status: "COMPLETED" };
  if (cleanDept) {
    sessionFilter.department = cleanDept;
  }

  if (cleanScope === "subject") {
    if (!isHod && facultyId) {
      sessionFilter.facultyId = facultyId;
    }
    if (semester !== undefined && String(semester).trim() !== "") {
      const semNum = Number(semester);
      if (Number.isInteger(semNum) && semNum >= 1) {
        sessionFilter.semester = semNum;
      }
    }
    if (division && String(division).trim() !== "") {
      const div = String(division).trim().toUpperCase();
      if (div !== "ALL") {
        sessionFilter.division = div;
      }
    }
    if (subjectCode && String(subjectCode).trim() !== "") {
      sessionFilter.subjectCode = String(subjectCode).trim().toUpperCase();
    }
  } else {
    // All Subjects & Semesters scope: allow optional semester/division narrowing if explicitly passed
    if (semester !== undefined && String(semester).trim() !== "") {
      const semNum = Number(semester);
      if (Number.isInteger(semNum) && semNum >= 1) {
        sessionFilter.semester = semNum;
      }
    }
    if (division && String(division).trim() !== "") {
      const div = String(division).trim().toUpperCase();
      if (div !== "ALL") {
        sessionFilter.division = div;
      }
    }
  }

  const completedSessions = await Session.find(sessionFilter)
    .select("_id facultyId department semester division subjectCode")
    .lean();

  if (completedSessions.length === 0) {
    return {
      threshold: 75,
      detainedThreshold: 65,
      scope: cleanScope,
      completedSessionsCount: 0,
      detainedRiskCount: 0,
      warningCount: 0,
      students: [],
    };
  }

  const completedIds = completedSessions.map((s) => s._id);
  const sessionMetaMap = new Map(
    completedSessions.map((s) => [s._id.toString(), s])
  );

  // Build subjectName lookup from department faculty assignments
  const subjectNameMap = new Map();
  const facDocs = await Faculty.find(
    cleanDept ? { department: cleanDept } : {}
  )
    .select("subjects")
    .lean();
  for (const f of facDocs) {
    for (const sub of f.subjects || []) {
      const key = `${Number(sub.semester)}::${String(sub.subjectCode || "").toUpperCase()}`;
      if (sub.subjectName && !subjectNameMap.has(key)) {
        subjectNameMap.set(key, sub.subjectName);
      }
    }
  }

  const records = await Attendance.find({
    sessionId: { $in: completedIds },
  })
    .select("sessionId studentId name semester division subjectCode status")
    .lean();

  // Group per student -> overall + subjectBreakdown
  const byStudent = new Map();
  for (const rec of records) {
    const sess = sessionMetaMap.get(rec.sessionId.toString());
    if (!sess) continue;
    const dept = sess.department || cleanDept;
    const sem = Number(rec.semester || sess.semester);
    const sid = String(rec.studentId || "").trim();
    const sKey = `${dept}::${sem}::${sid}`;

    if (!byStudent.has(sKey)) {
      byStudent.set(sKey, {
        studentId: sid,
        name: rec.name,
        department: dept,
        semester: sem,
        division: rec.division || sess.division || "ALL",
        attendedCount: 0,
        totalSessions: 0,
        subjectsMap: new Map(),
      });
    }

    const entry = byStudent.get(sKey);
    entry.totalSessions += 1;
    if (rec.status === "PRESENT") {
      entry.attendedCount += 1;
    }

    const subCode = String(sess.subjectCode || rec.subjectCode || "").toUpperCase();
    if (!entry.subjectsMap.has(subCode)) {
      entry.subjectsMap.set(subCode, {
        subjectCode: subCode,
        subjectName: subjectNameMap.get(`${sem}::${subCode}`) || "",
        attended: 0,
        total: 0,
      });
    }
    const subStat = entry.subjectsMap.get(subCode);
    subStat.total += 1;
    if (rec.status === "PRESENT") {
      subStat.attended += 1;
    }
  }

  const shortageEntries = [];
  for (const entry of byStudent.values()) {
    if (entry.totalSessions <= 0) continue;
    const pct = Number(
      ((entry.attendedCount / entry.totalSessions) * 100).toFixed(1)
    );
    if (pct >= 75) continue;

    const subjectBreakdown = Array.from(entry.subjectsMap.values())
      .map((s) => ({
        subjectCode: s.subjectCode,
        subjectName: s.subjectName,
        attended: s.attended,
        total: s.total,
        percentage: s.total > 0 ? Number(((s.attended / s.total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => a.percentage - b.percentage);

    shortageEntries.push({
      ...entry,
      absentSessions: entry.totalSessions - entry.attendedCount,
      attendancePercentage: pct,
      riskLevel: pct < 65 ? "DETAINED_RISK" : "LOW_ATTENDANCE",
      subjectBreakdown,
    });
  }

  shortageEntries.sort((a, b) =>
    a.attendancePercentage !== b.attendancePercentage
      ? a.attendancePercentage - b.attendancePercentage
      : a.studentId.localeCompare(b.studentId)
  );

  const studentIds = [...new Set(shortageEntries.map((e) => e.studentId))];
  const studentLookup = { studentId: { $in: studentIds } };
  if (cleanDept) studentLookup.department = cleanDept;

  const profiles =
    studentIds.length > 0
      ? await Student.find(studentLookup)
          .select(
            "_id studentId name department semester division studentEmail parentEmail parentPhone photoUrl faceEnrolled"
          )
          .lean()
      : [];

  const profileMap = new Map(
    profiles.map((p) => [`${p.department}::${p.semester}::${p.studentId}`, p])
  );

  const students = shortageEntries.map((entry) => {
    const profile =
      profileMap.get(`${entry.department}::${entry.semester}::${entry.studentId}`) ||
      profiles.find(
        (p) =>
          p.studentId === entry.studentId &&
          Number(p.semester) === Number(entry.semester)
      );

    return {
      _id: profile?._id || null,
      studentId: entry.studentId,
      name: profile?.name || entry.name,
      department: profile?.department || entry.department,
      semester: profile?.semester || entry.semester,
      division: profile?.division || entry.division || "ALL",
      subjectCode:
        cleanScope === "subject" && subjectCode
          ? String(subjectCode).toUpperCase()
          : entry.subjectBreakdown[0]?.subjectCode || "",
      attendedCount: entry.attendedCount,
      presentSessions: entry.attendedCount,
      totalSessions: entry.totalSessions,
      absentSessions: entry.absentSessions,
      attendancePercentage: entry.attendancePercentage,
      riskLevel: entry.riskLevel,
      subjectBreakdown: entry.subjectBreakdown,
      studentEmail: profile?.studentEmail || "",
      parentEmail: profile?.parentEmail || "",
      parentPhone: profile?.parentPhone || "",
      photoUrl: profile?.photoUrl || "",
      faceEnrolled: Boolean(profile?.faceEnrolled),
    };
  });

  const detainedRiskCount = students.filter(
    (s) => s.riskLevel === "DETAINED_RISK"
  ).length;
  const warningCount = students.length - detainedRiskCount;

  return {
    threshold: 75,
    detainedThreshold: 65,
    scope: cleanScope,
    completedSessionsCount: completedSessions.length,
    detainedRiskCount,
    warningCount,
    students,
  };
}

/**
 * GET /api/attendance/detention
 * GET /api/attendance/low-attendance
 */
async function getDetentionList(req, res, next) {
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

module.exports = {
  dispatchAbsenteeAlertForRecord,
  computeDetentionAnalytics,
  getDetentionList,
  getStudentAttendanceHistory,
  grantAttendance,
  overrideAttendance,
  resendAbsenteeEmail,
  deleteAttendanceRecord,
};
