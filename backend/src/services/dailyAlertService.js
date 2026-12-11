const AlertSettings = require("../models/AlertSettings");
const Attendance = require("../models/Attendance");
const Session = require("../models/Session");
const Student = require("../models/Student");
const { sendConsolidatedDailyAbsenteeEmail } = require("./emailService");

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

let schedulerTimer = null;
let schedulerInFlight = false;

function formatLocalDateKey(date = new Date()) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getLocalDayBounds(dateKey) {
  const [y, m, d] = String(dateKey || formatLocalDateKey())
    .split("-")
    .map(Number);
  const start = new Date(y, m - 1, d, 0, 0, 0, 0);
  const end = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
  return { start, end };
}

function formatCurrentHHmm(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function getDefaultDispatchTime() {
  const envVal = String(process.env.COLLEGE_END_TIME || "").trim();
  return TIME_REGEX.test(envVal) ? envVal : "17:30";
}

async function getAlertSettings() {
  let doc = await AlertSettings.findOne({ key: "default" });
  if (!doc) {
    doc = await AlertSettings.create({
      key: "default",
      dispatchTime: getDefaultDispatchTime(),
      enabled: true,
      lastAutoDispatchDate: "",
    });
  }
  return {
    dispatchTime: TIME_REGEX.test(doc.dispatchTime) ? doc.dispatchTime : "17:30",
    enabled: doc.enabled !== false,
    lastAutoDispatchDate: doc.lastAutoDispatchDate || "",
    demoTimeLockBypass: Boolean(doc.demoTimeLockBypass),
  };
}

async function updateAlertSettings({ dispatchTime, enabled, demoTimeLockBypass } = {}) {
  let doc = await AlertSettings.findOne({ key: "default" });
  if (!doc) {
    doc = new AlertSettings({
      key: "default",
      dispatchTime: getDefaultDispatchTime(),
      enabled: true,
      lastAutoDispatchDate: "",
      demoTimeLockBypass: false,
    });
  }

  if (dispatchTime !== undefined) {
    const cleanTime = String(dispatchTime).trim();
    if (!TIME_REGEX.test(cleanTime)) {
      const err = new Error("dispatchTime must be formatted as HH:MM (24-hour, e.g. 17:30).");
      err.statusCode = 400;
      throw err;
    }
    doc.dispatchTime = cleanTime;
  }

  if (enabled !== undefined) {
    doc.enabled = Boolean(enabled);
  }

  if (demoTimeLockBypass !== undefined) {
    doc.demoTimeLockBypass = Boolean(demoTimeLockBypass);
  }

  await doc.save();
  return {
    dispatchTime: doc.dispatchTime,
    enabled: doc.enabled !== false,
    lastAutoDispatchDate: doc.lastAutoDispatchDate || "",
    demoTimeLockBypass: Boolean(doc.demoTimeLockBypass),
  };
}

/**
 * Send at most ONE consolidated daily absentee email per student for all finalized sessions on `dateKey`.
 */
async function dispatchConsolidatedDailyAlerts({
  dateKey = formatLocalDateKey(),
  forceOverride = false,
  department = "",
  triggeredBy = "SCHEDULER",
} = {}) {
  const cleanDateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))
    ? String(dateKey)
    : formatLocalDateKey();
  const { start, end } = getLocalDayBounds(cleanDateKey);

  const sessionQuery = {
    status: "COMPLETED",
    $or: [
      { startedAt: { $gte: start, $lt: end } },
      { endedAt: { $gte: start, $lt: end } },
    ],
  };
  if (department && String(department).trim() !== "") {
    sessionQuery.department = String(department).trim().toUpperCase();
  }

  const todaySessions = await Session.find(sessionQuery)
    .select("_id subjectCode classroom department semester division startedAt endedAt")
    .sort({ startedAt: 1 })
    .lean();

  if (todaySessions.length === 0) {
    return {
      dateKey: cleanDateKey,
      triggeredBy,
      sessionsEvaluated: 0,
      totalStudentsWithAbsences: 0,
      sentCount: 0,
      skippedAlreadySentCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  const sessionMap = new Map(todaySessions.map((s) => [s._id.toString(), s]));
  const sessionIds = todaySessions.map((s) => s._id);

  const absentRecords = await Attendance.find({
    sessionId: { $in: sessionIds },
    status: "ABSENT",
  })
    .select("_id sessionId studentId name semester division subjectCode")
    .lean();

  if (absentRecords.length === 0) {
    return {
      dateKey: cleanDateKey,
      triggeredBy,
      sessionsEvaluated: todaySessions.length,
      totalStudentsWithAbsences: 0,
      sentCount: 0,
      skippedAlreadySentCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  // Group missed lectures per student within { department, semester, studentId }
  const groupedByStudent = new Map();
  for (const rec of absentRecords) {
    const sess = sessionMap.get(rec.sessionId.toString());
    if (!sess) continue;
    const dept = sess.department;
    const sem = Number(rec.semester || sess.semester);
    const key = `${dept}::${sem}::${rec.studentId}`;

    if (!groupedByStudent.has(key)) {
      groupedByStudent.set(key, {
        department: dept,
        semester: sem,
        studentId: rec.studentId,
        name: rec.name,
        attendanceRecordIds: [],
        missedLectures: [],
      });
    }

    const entry = groupedByStudent.get(key);
    entry.attendanceRecordIds.push(rec._id);
    const lecTime = sess.startedAt
      ? new Date(sess.startedAt).toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    entry.missedLectures.push({
      subjectCode: sess.subjectCode || rec.subjectCode,
      classroom: sess.classroom || "",
      timeLabel: lecTime,
    });
  }

  const uniqueStudentIds = Array.from(
    new Set(Array.from(groupedByStudent.values()).map((g) => g.studentId))
  );
  const studentDocs = await Student.find({
    studentId: { $in: uniqueStudentIds },
  })
    .select("_id studentId name department semester studentEmail parentEmail lastAbsentAlertDate")
    .lean();
  const studentDocMap = new Map(
    studentDocs.map((s) => [`${s.department}::${s.semester}::${s.studentId}`, s])
  );

  // Compute overall attendance standing across COMPLETED sessions per student
  const allCompletedQuery = { status: "COMPLETED" };
  if (department && String(department).trim() !== "") {
    allCompletedQuery.department = String(department).trim().toUpperCase();
  }
  const allCompletedSessions = await Session.find(allCompletedQuery)
    .select("_id department semester")
    .lean();
  const completedDeptSemById = new Map(
    allCompletedSessions.map((s) => [s._id.toString(), s])
  );
  const allCompletedIds = allCompletedSessions.map((s) => s._id);

  const studentOverallStats = new Map();
  if (allCompletedIds.length > 0 && uniqueStudentIds.length > 0) {
    const allStudentAttendance = await Attendance.find({
      sessionId: { $in: allCompletedIds },
      studentId: { $in: uniqueStudentIds },
    })
      .select("sessionId studentId semester status")
      .lean();

    for (const row of allStudentAttendance) {
      const sessMeta = completedDeptSemById.get(row.sessionId.toString());
      if (!sessMeta) continue;
      const key = `${sessMeta.department}::${Number(row.semester || sessMeta.semester)}::${row.studentId}`;
      if (!studentOverallStats.has(key)) {
        studentOverallStats.set(key, { attended: 0, total: 0 });
      }
      const stat = studentOverallStats.get(key);
      stat.total += 1;
      if (row.status === "PRESENT") stat.attended += 1;
    }
  }

  const dateLabel = start.toLocaleDateString("en-IN", { dateStyle: "medium" });
  let sentCount = 0;
  let skippedAlreadySentCount = 0;
  let failedCount = 0;
  const results = [];

  for (const [key, item] of groupedByStudent.entries()) {
    const profile = studentDocMap.get(key);
    if (!profile) {
      failedCount += 1;
      results.push({
        studentId: item.studentId,
        name: item.name,
        sent: false,
        skipped: false,
        reason: "Student profile not found in central registry.",
      });
      continue;
    }

    if (!forceOverride && profile.lastAbsentAlertDate === cleanDateKey) {
      skippedAlreadySentCount += 1;
      results.push({
        studentId: item.studentId,
        name: profile.name || item.name,
        sent: false,
        skipped: true,
        reason: `Daily alert already sent on ${cleanDateKey}.`,
      });
      continue;
    }

    const overall = studentOverallStats.get(key) || {
      attended: 0,
      total: item.missedLectures.length,
    };
    const overallPct =
      overall.total > 0 ? Math.round((overall.attended / overall.total) * 100) : 0;

    const delivery = await sendConsolidatedDailyAbsenteeEmail({
      studentName: profile.name || item.name,
      studentId: item.studentId,
      department: item.department,
      semester: item.semester,
      dateLabel,
      missedLectures: item.missedLectures,
      attendedCount: overall.attended,
      totalSessions: overall.total,
      overallAttendancePct: overallPct,
    });

    if (delivery.sent) {
      sentCount += 1;
      await Student.updateOne(
        { _id: profile._id },
        { $set: { lastAbsentAlertDate: cleanDateKey } }
      );
      await Attendance.updateMany(
        { _id: { $in: item.attendanceRecordIds } },
        { $set: { absentEmailSent: true, absentEmailSentAt: new Date() } }
      );
      results.push({
        studentId: item.studentId,
        name: profile.name || item.name,
        missedCount: item.missedLectures.length,
        sent: true,
        skipped: false,
        messageId: delivery.messageId,
      });
    } else {
      failedCount += 1;
      results.push({
        studentId: item.studentId,
        name: profile.name || item.name,
        sent: false,
        skipped: false,
        reason: delivery.reason || "SMTP delivery failed.",
      });
    }
  }

  return {
    dateKey: cleanDateKey,
    triggeredBy,
    sessionsEvaluated: todaySessions.length,
    totalStudentsWithAbsences: groupedByStudent.size,
    sentCount,
    skippedAlreadySentCount,
    failedCount,
    results,
  };
}

async function runSchedulerTick() {
  if (schedulerInFlight) return;
  schedulerInFlight = true;
  try {
    const settings = await getAlertSettings();
    if (!settings.enabled) return;

    const now = new Date();
    const todayKey = formatLocalDateKey(now);
    if (settings.lastAutoDispatchDate === todayKey) return;

    const currentHHmm = formatCurrentHHmm(now);
    if (currentHHmm < settings.dispatchTime) return;

    console.log(
      `[DailyAlertScheduler] Dispatching consolidated daily absentee alerts for ${todayKey} (scheduled >= ${settings.dispatchTime}, now ${currentHHmm})...`
    );

    const summary = await dispatchConsolidatedDailyAlerts({
      dateKey: todayKey,
      forceOverride: false,
      triggeredBy: "SCHEDULER",
    });

    await AlertSettings.updateOne(
      { key: "default" },
      { $set: { lastAutoDispatchDate: todayKey } }
    );

    console.log(
      `[DailyAlertScheduler] Complete for ${todayKey}: sent=${summary.sentCount}, skipped=${summary.skippedAlreadySentCount}, failed=${summary.failedCount}`
    );
  } catch (err) {
    console.error("[DailyAlertScheduler] Tick failed:", err.message);
  } finally {
    schedulerInFlight = false;
  }
}

function startDailyAlertScheduler() {
  if (schedulerTimer) return schedulerTimer;
  // Seed default settings document on startup, then check every 60s.
  getAlertSettings().catch((err) =>
    console.warn("[DailyAlertScheduler] Could not initialize settings:", err.message)
  );
  schedulerTimer = setInterval(() => {
    void runSchedulerTick();
  }, 60 * 1000);
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
  return schedulerTimer;
}

module.exports = {
  formatLocalDateKey,
  getAlertSettings,
  updateAlertSettings,
  dispatchConsolidatedDailyAlerts,
  startDailyAlertScheduler,
};
