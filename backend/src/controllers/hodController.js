const mongoose = require("mongoose");
const Attendance = require("../models/Attendance");
const EditRequest = require("../models/EditRequest");
const Faculty = require("../models/Faculty");
const Session = require("../models/Session");
const { sanitizeFaculty } = require("./authController");

function isSameLocalDay(dateValue, referenceDate) {
  if (!dateValue) return false;
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === referenceDate.getFullYear() &&
    d.getMonth() === referenceDate.getMonth() &&
    d.getDate() === referenceDate.getDate()
  );
}

/**
 * Shared helper building department faculty audit + per-subject lecture compliance.
 */
async function buildDepartmentComplianceData(department) {
  const facultyList = await Faculty.find({ department })
    .select("-passwordHash")
    .sort({ role: -1, fullName: 1 });

  const facultyIds = facultyList.map((f) => f.universityId);

  const sessions = facultyIds.length
    ? await Session.find({
        department,
        facultyId: { $in: facultyIds },
      })
        .select("_id facultyId subjectCode classroom department semester division status startedAt endedAt createdAt")
        .sort({ startedAt: -1 })
        .lean()
    : [];

  const sessionIds = sessions.map((s) => s._id);
  const attendanceAgg = sessionIds.length
    ? await Attendance.aggregate([
        { $match: { sessionId: { $in: sessionIds } } },
        {
          $group: {
            _id: "$sessionId",
            total: { $sum: 1 },
            present: {
              $sum: {
                $cond: [{ $eq: ["$status", "PRESENT"] }, 1, 0],
              },
            },
          },
        },
      ])
    : [];

  const sessionStatsById = new Map();
  for (const row of attendanceAgg) {
    const total = Number(row.total) || 0;
    const present = Number(row.present) || 0;
    sessionStatsById.set(row._id.toString(), {
      totalStudents: total,
      presentCount: present,
      rate: total > 0 ? (present / total) * 100 : null,
    });
  }

  const sessionsByFacultyId = new Map();
  for (const s of sessions) {
    const fid = String(s.facultyId || "").toUpperCase();
    if (!sessionsByFacultyId.has(fid)) {
      sessionsByFacultyId.set(fid, []);
    }
    const stat = sessionStatsById.get(s._id.toString()) || {
      totalStudents: 0,
      presentCount: 0,
      rate: null,
    };
    sessionsByFacultyId.get(fid).push({
      ...s,
      totalStudents: stat.totalStudents,
      presentCount: stat.presentCount,
      rate: stat.rate,
    });
  }

  const now = new Date();
  const uniqueSubjectKeys = new Set();
  const complianceRows = [];
  let totalDepartmentSessions = 0;
  let deptRateSum = 0;
  let deptRatedSessions = 0;

  const enrichedFaculty = facultyList.map((doc) => {
    const base = sanitizeFaculty(doc);
    const facSessions = sessionsByFacultyId.get(base.universityId) || [];

    let facRateSum = 0;
    let facRatedCount = 0;
    let facCompletedCount = 0;
    for (const s of facSessions) {
      if (s.status === "COMPLETED") facCompletedCount += 1;
      if (typeof s.rate === "number") {
        facRateSum += s.rate;
        facRatedCount += 1;
      }
    }

    const avgAttendancePct =
      facRatedCount > 0 ? Math.round(facRateSum / facRatedCount) : 0;
    const lastActiveAt =
      facSessions.length > 0
        ? facSessions[0].startedAt || facSessions[0].createdAt || null
        : null;

    totalDepartmentSessions += facSessions.length;
    deptRateSum += facRateSum;
    deptRatedSessions += facRatedCount;

    const subjectCompliance = base.subjects.map((sub) => {
      const subCode = String(sub.subjectCode || "").trim().toUpperCase();
      const subSem = Number(sub.semester);
      const subDiv = String(sub.division || "ALL").trim().toUpperCase() || "ALL";

      uniqueSubjectKeys.add(`${subSem}::${subDiv}::${subCode}`);

      const matching = facSessions.filter((s) => {
        if (String(s.subjectCode || "").toUpperCase() !== subCode) return false;
        if (Number(s.semester) !== subSem) return false;
        const sessDiv = String(s.division || "ALL").toUpperCase() || "ALL";
        return subDiv === "ALL" || sessDiv === "ALL" || sessDiv === subDiv;
      });

      const takenToday = matching.some((s) =>
        isSameLocalDay(s.startedAt || s.createdAt, now)
      );

      let subRateSum = 0;
      let subRated = 0;
      for (const s of matching) {
        if (typeof s.rate === "number") {
          subRateSum += s.rate;
          subRated += 1;
        }
      }

      const lastSession = matching[0] || null;
      const lastSessionDate = lastSession
        ? lastSession.startedAt || lastSession.createdAt || null
        : null;
      const status =
        matching.length === 0
          ? "NOT TAKEN YET"
          : takenToday
            ? "TAKEN TODAY"
            : "ACTIVE";

      const subRow = {
        subjectCode: subCode,
        subjectName: sub.subjectName || "",
        semester: subSem,
        division: subDiv,
        classroom: sub.classroom || "",
        sessionsCount: matching.length,
        lastSessionDate,
        lastSessionId: lastSession ? lastSession._id.toString() : null,
        takenToday,
        averageAttendancePct: subRated > 0 ? Math.round(subRateSum / subRated) : 0,
        status,
      };

      complianceRows.push({
        facultyMongoId: base._id.toString(),
        facultyId: base.universityId,
        facultyName: base.fullName,
        facultyEmail: base.email,
        facultyPhone: base.phone || "",
        designation: base.designation || "Assistant Professor",
        role: base.role || "FACULTY",
        ...subRow,
      });

      return subRow;
    });

    const subjectsWithNoAttendanceCount = subjectCompliance.filter(
      (item) => item.sessionsCount === 0
    ).length;

    const recentSessions = facSessions.slice(0, 25).map((s) => ({
      _id: s._id,
      subjectCode: s.subjectCode,
      classroom: s.classroom,
      department: s.department,
      semester: s.semester,
      division: s.division || "ALL",
      status: s.status,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      presentCount: s.presentCount,
      totalStudents: s.totalStudents,
      attendancePercentage:
        typeof s.rate === "number" ? Number(s.rate.toFixed(1)) : 0,
    }));

    return {
      ...base,
      sessionsCount: facSessions.length,
      completedSessionsCount: facCompletedCount,
      avgAttendancePct,
      assignedSubjectsCount: subjectCompliance.length,
      lecturesTakenCount: facSessions.length,
      subjectsWithNoAttendanceCount,
      lastActiveAt,
      subjectCompliance,
      recentSessions,
    };
  });

  const approvedFaculty = enrichedFaculty.filter(
    (f) => f.isApproved !== false
  ).length;
  const departmentAvgAttendancePct =
    deptRatedSessions > 0 ? Math.round(deptRateSum / deptRatedSessions) : 0;

  const takenTodayCount = complianceRows.filter(
    (r) => r.status === "TAKEN TODAY"
  ).length;
  const activeCount = complianceRows.filter((r) => r.status === "ACTIVE").length;
  const notTakenYetCount = complianceRows.filter(
    (r) => r.status === "NOT TAKEN YET"
  ).length;

  return {
    department,
    summary: {
      totalFaculty: enrichedFaculty.length,
      approvedFaculty,
      suspendedFaculty: enrichedFaculty.length - approvedFaculty,
      activeSubjects: uniqueSubjectKeys.size,
      totalSessions: totalDepartmentSessions,
      departmentAvgAttendancePct,
    },
    complianceSummary: {
      totalAssignedSubjects: complianceRows.length,
      takenTodayCount,
      activeCount,
      notTakenYetCount,
    },
    faculty: enrichedFaculty,
    compliance: complianceRows,
  };
}

/**
 * GET /api/hod/faculty
 * Return all registered faculty in the HOD's department with compliance and attendance stats.
 */
async function listDepartmentFaculty(req, res, next) {
  try {
    const department = String(req.faculty?.department || "").trim().toUpperCase();
    if (!department) {
      return res.status(400).json({ error: "HOD department is not configured." });
    }

    const payload = await buildDepartmentComplianceData(department);
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/hod/lecture-compliance
 * Return department-wide subject lecture compliance ("Taken Today", "Active", "Not Taken Yet").
 */
async function getLectureCompliance(req, res, next) {
  try {
    const department = String(req.faculty?.department || "").trim().toUpperCase();
    if (!department) {
      return res.status(400).json({ error: "HOD department is not configured." });
    }

    const payload = await buildDepartmentComplianceData(department);
    return res.json({
      department: payload.department,
      summary: payload.complianceSummary,
      compliance: payload.compliance,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/hod/faculty/:id/status
 * Toggle or explicitly set isApproved for a faculty member inside the HOD's department.
 */
async function updateFacultyStatus(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid faculty ID." });
    }

    const department = String(req.faculty?.department || "").trim().toUpperCase();
    const target = await Faculty.findOne({ _id: id, department });
    if (!target) {
      return res.status(404).json({
        error: "Faculty member not found in your department.",
      });
    }

    if (target._id.equals(req.faculty._id)) {
      return res.status(400).json({
        error: "You cannot suspend or deactivate your own HOD account.",
      });
    }

    const explicitStatus = req.body?.isApproved;
    target.isApproved =
      typeof explicitStatus === "boolean"
        ? explicitStatus
        : target.isApproved === false;

    await target.save();

    return res.json({
      message: target.isApproved
        ? `${target.fullName} has been activated.`
        : `${target.fullName} has been suspended.`,
      faculty: sanitizeFaculty(target),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/hod/edit-requests
 * Lists post-cutoff attendance edit unlock requests for the HOD's department.
 */
async function listEditRequests(req, res, next) {
  try {
    const department = String(req.faculty?.department || "").trim().toUpperCase();
    const filter = department ? { department } : {};
    const requests = await EditRequest.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    // Sort PENDING first, then by createdAt descending
    const rank = { PENDING: 0, APPROVED: 1, REJECTED: 2 };
    requests.sort((a, b) => {
      const ra = rank[a.status] ?? 9;
      const rb = rank[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    const summary = {
      total: requests.length,
      pendingCount: requests.filter((r) => r.status === "PENDING").length,
      approvedCount: requests.filter((r) => r.status === "APPROVED").length,
      rejectedCount: requests.filter((r) => r.status === "REJECTED").length,
    };

    return res.json({ department, summary, requests });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/hod/edit-requests/:id/review
 * Approves (granting a 1-hour temporary unlock window) or rejects a faculty edit request.
 */
async function reviewEditRequest(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid edit request ID." });
    }

    const department = String(req.faculty?.department || "").trim().toUpperCase();
    const action = String(req.body?.action || req.defaultAction || "").trim().toUpperCase();
    if (action !== "APPROVE" && action !== "REJECT") {
      return res.status(400).json({ error: "action must be either 'APPROVE' or 'REJECT'." });
    }

    const filter = department ? { _id: id, department } : { _id: id };
    const doc = await EditRequest.findOne(filter);
    if (!doc) {
      return res.status(404).json({ error: "Edit request not found in your department." });
    }

    const now = new Date();
    const durationMinutes = Number(req.body?.durationMinutes) || 60;
    doc.status = action === "APPROVE" ? "APPROVED" : "REJECTED";
    doc.approvedUntil =
      action === "APPROVE"
        ? new Date(now.getTime() + durationMinutes * 60 * 1000)
        : null;
    doc.reviewedBy = String(req.faculty?.universityId || "").toUpperCase();
    doc.reviewedAt = now;
    await doc.save();

    return res.json({
      message:
        action === "APPROVE"
          ? `Approved 1-hour attendance edit unlock for ${doc.facultyName || doc.facultyId} (${doc.subjectCode}).`
          : `Rejected edit unlock request for ${doc.facultyName || doc.facultyId} (${doc.subjectCode}).`,
      editRequest: doc,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listDepartmentFaculty,
  getLectureCompliance,
  updateFacultyStatus,
  listEditRequests,
  reviewEditRequest,
};
