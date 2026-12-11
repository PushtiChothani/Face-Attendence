const mongoose = require("mongoose");
const Attendance = require("../models/Attendance");
const Session = require("../models/Session");
const Student = require("../models/Student");
const { sendAbsenteeAlert } = require("../services/emailService");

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

    let emailDispatched = false;
    let emailError = null;
    if (record.status === "ABSENT" && !record.absentEmailSent) {
      const dispatchResult = await dispatchAbsenteeAlertForRecord(record, session);
      emailDispatched = dispatchResult.sent;
      if (!dispatchResult.sent && !dispatchResult.skipped) {
        emailError = dispatchResult.reason;
      }
    }

    return res.status(201).json({
      message: `Attendance granted as ${record.status}.`,
      record,
      emailDispatched,
      emailError,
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
      "subjectCode classroom department startedAt"
    );
    return { record, session };
  }

  const record = await Attendance.findById(recordId);
  if (!record) return { record: null, session: null };
  const session = await Session.findOne({
    _id: record.sessionId,
    department: hodDepartment,
  }).select("subjectCode classroom department startedAt");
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

    let emailDispatched = false;
    let emailError = null;
    if (record.status === "ABSENT" && !record.absentEmailSent) {
      const dispatchResult = await dispatchAbsenteeAlertForRecord(record, session);
      emailDispatched = dispatchResult.sent;
      if (!dispatchResult.sent && !dispatchResult.skipped) {
        emailError = dispatchResult.reason;
      }
    }

    return res.json({ record, emailDispatched, emailError });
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

    const { record } = await findAuthorizedAttendanceRecord(req, recordId);
    if (!record) {
      return res.status(404).json({ error: "Attendance record not found." });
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

module.exports = {
  dispatchAbsenteeAlertForRecord,
  getStudentAttendanceHistory,
  grantAttendance,
  overrideAttendance,
  resendAbsenteeEmail,
  deleteAttendanceRecord,
};
