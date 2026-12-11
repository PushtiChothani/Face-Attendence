const EditRequest = require("../models/EditRequest");
const ExtraLecture = require("../models/ExtraLecture");
const Timetable = require("../models/Timetable");
const { getAlertSettings } = require("./dailyAlertService");

const WEEKDAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

function formatLocalDateYYYYMMDD(dateObj = new Date()) {
  const d = new Date(dateObj);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseHHMM(hhmm) {
  const match = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function divisionsOverlap(a, b) {
  const x = String(a || "ALL").trim().toUpperCase();
  const y = String(b || "ALL").trim().toUpperCase();
  return x === "ALL" || y === "ALL" || x === y;
}

/**
 * Determine the daily 6:00 PM (18:00) cutoff timestamp for a session's calendar date.
 */
function resolveSlotEndTimestamp(session) {
  const started = new Date(session?.startedAt || session?.createdAt || Date.now());
  if (Number.isNaN(started.getTime())) {
    return new Date();
  }
  const cutoff = new Date(started);
  cutoff.setHours(18, 0, 0, 0);
  return cutoff;
}

/**
 * Evaluate single-session edit access according to:
 * 1) HOD -> always unlocked
 * 2) demoTimeLockBypass -> unlocked
 * 3) ACTIVE session currently inside its 1-hour lecture slot -> unlocked
 * 4) Post-college 1-hour grace window (17:00 - 18:00) on the session's date -> unlocked
 * 5) HOD-approved EditRequest with approvedUntil > now -> unlocked
 */
function computeAccessFromMetadata({
  session,
  isHod,
  bypass,
  slotEndAt,
  latestEditRequest,
  now,
}) {
  if (isHod) {
    return {
      allowed: true,
      isTimeLocked: false,
      unlockMode: "HOD",
      slotEndAt: slotEndAt.toISOString(),
      graceEndsAt: null,
      approvedUntil: null,
      editRequestStatus: latestEditRequest?.status || null,
      editRequestReason: latestEditRequest?.reason || "",
    };
  }

  if (bypass) {
    return {
      allowed: true,
      isTimeLocked: false,
      unlockMode: "DEMO_BYPASS",
      slotEndAt: slotEndAt.toISOString(),
      graceEndsAt: null,
      approvedUntil: null,
      editRequestStatus: latestEditRequest?.status || null,
      editRequestReason: latestEditRequest?.reason || "",
    };
  }

  const started = new Date(session?.startedAt || session?.createdAt || now);
  const sessionDate = formatLocalDateYYYYMMDD(started);
  const todayDate = formatLocalDateYYYYMMDD(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const isLiveSessionWindow =
    String(session?.status || "").toUpperCase() === "ACTIVE" &&
    now.getTime() < slotEndAt.getTime();

  if (isLiveSessionWindow) {
    return {
      allowed: true,
      isTimeLocked: false,
      unlockMode: "LIVE_CLASS",
      slotEndAt: slotEndAt.toISOString(),
      graceEndsAt: null,
      approvedUntil: null,
      editRequestStatus: latestEditRequest?.status || null,
      editRequestReason: latestEditRequest?.reason || "",
    };
  }

  // Allow faculty to manually edit/correct any session conducted TODAY up until 18:00 (6:00 PM)
  const isSameDayEditOpen = todayDate === sessionDate && nowMin < 18 * 60;
  if (isSameDayEditOpen) {
    const sixPmDeadline = new Date(now);
    sixPmDeadline.setHours(18, 0, 0, 0);
    return {
      allowed: true,
      isTimeLocked: false,
      unlockMode: "SAME_DAY_UNTIL_6PM",
      slotEndAt: slotEndAt.toISOString(),
      graceEndsAt: sixPmDeadline.toISOString(),
      approvedUntil: null,
      editRequestStatus: latestEditRequest?.status || null,
      editRequestReason: latestEditRequest?.reason || "",
    };
  }

  // Active HOD approval (temporary 1-hour unlock window)
  if (
    latestEditRequest?.status === "APPROVED" &&
    latestEditRequest?.approvedUntil &&
    new Date(latestEditRequest.approvedUntil).getTime() > now.getTime()
  ) {
    return {
      allowed: true,
      isTimeLocked: false,
      unlockMode: "HOD_APPROVED",
      slotEndAt: slotEndAt.toISOString(),
      graceEndsAt: null,
      approvedUntil: new Date(latestEditRequest.approvedUntil).toISOString(),
      editRequestStatus: "APPROVED",
      editRequestReason: latestEditRequest.reason || "",
    };
  }

  return {
    allowed: false,
    isTimeLocked: true,
    unlockMode: "LOCKED",
    statusCode: 403,
    code: "EDIT_WINDOW_CLOSED",
    error:
      "Attendance for today locked at 6:00 PM. Request HOD approval to unlock.",
    slotEndAt: slotEndAt.toISOString(),
    graceEndsAt: null,
    approvedUntil: null,
    editRequestStatus: latestEditRequest?.status || null,
    editRequestReason: latestEditRequest?.reason || "",
  };
}

/**
 * Enforce the daily 6:00 PM cutoff for live biometric scanning on sessions conducted today.
 */
async function evaluateSessionScanAccess(session, actorFaculty, now = new Date()) {
  const settings = await getAlertSettings();
  const bypass = Boolean(settings?.demoTimeLockBypass);

  const started = new Date(session?.startedAt || session?.createdAt || now);
  const sessionDate = formatLocalDateYYYYMMDD(started);
  const todayDate = formatLocalDateYYYYMMDD(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const slotEndAt = resolveSlotEndTimestamp(session);

  if (bypass || (todayDate === sessionDate && nowMin < 18 * 60)) {
    return {
      allowed: true,
      slotEndAt: slotEndAt.toISOString(),
    };
  }

  return {
    allowed: false,
    statusCode: 403,
    code: "CLASS_WINDOW_ENDED",
    error: "Attendance for today locked at 6:00 PM. Request HOD approval to unlock.",
    slotEndAt: slotEndAt.toISOString(),
  };
}

async function evaluateSessionEditAccess(session, actorFaculty, now = new Date()) {
  const isHod = String(actorFaculty?.role || "FACULTY").toUpperCase() === "HOD";
  const settings = await getAlertSettings();
  const bypass = Boolean(settings?.demoTimeLockBypass);

  const started = new Date(session?.startedAt || session?.createdAt || now);
  const sessionDate = formatLocalDateYYYYMMDD(started);

  const [slots, extras, latestEditRequest] = session
    ? await Promise.all([
        Timetable.find({
          facultyId: String(session.facultyId || "").toUpperCase(),
          department: String(session.department || "").toUpperCase(),
          semester: Number(session.semester),
          subjectCode: String(session.subjectCode || "").toUpperCase(),
          isPublished: { $ne: false },
        }).lean(),
        ExtraLecture.find({
          facultyId: String(session.facultyId || "").toUpperCase(),
          specificDate: sessionDate,
        }).lean(),
        EditRequest.findOne({
          sessionId: session._id,
          facultyId: String(session.facultyId || "").toUpperCase(),
        })
          .sort({ createdAt: -1 })
          .lean(),
      ])
    : [[], [], null];

  const slotEndAt = resolveSlotEndTimestamp(session, slots, extras);

  return computeAccessFromMetadata({
    session,
    isHod,
    bypass,
    slotEndAt,
    latestEditRequest,
    now,
  });
}

/**
 * Batch-annotate sessions with lock status, grace/HOD unlock metadata, and request state.
 */
async function annotateSessionsLockState(sessions = [], actorFaculty, now = new Date()) {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];
  const isHod = String(actorFaculty?.role || "FACULTY").toUpperCase() === "HOD";
  const settings = await getAlertSettings();
  const bypass = Boolean(settings?.demoTimeLockBypass);

  const facultyIds = Array.from(
    new Set(sessions.map((s) => String(s.facultyId || "").toUpperCase()).filter(Boolean))
  );
  const sessionIds = sessions.map((s) => s._id);

  const [allSlots, allExtras, allEditRequests] = await Promise.all([
    facultyIds.length
      ? Timetable.find({
          facultyId: { $in: facultyIds },
          isPublished: { $ne: false },
        }).lean()
      : Promise.resolve([]),
    facultyIds.length
      ? ExtraLecture.find({
          facultyId: { $in: facultyIds },
        }).lean()
      : Promise.resolve([]),
    EditRequest.find({ sessionId: { $in: sessionIds } })
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const latestReqBySession = new Map();
  for (const reqDoc of allEditRequests) {
    const sid = reqDoc.sessionId?.toString();
    if (sid && !latestReqBySession.has(sid)) {
      latestReqBySession.set(sid, reqDoc);
    }
  }

  return sessions.map((session) => {
    const slotEndAt = resolveSlotEndTimestamp(session, allSlots, allExtras);
    const latestEditRequest = latestReqBySession.get(session._id.toString()) || null;
    const access = computeAccessFromMetadata({
      session,
      isHod,
      bypass,
      slotEndAt,
      latestEditRequest,
      now,
    });
    return {
      ...session,
      isTimeLocked: access.isTimeLocked,
      unlockMode: access.unlockMode,
      slotEndAt: access.slotEndAt,
      graceEndsAt: access.graceEndsAt,
      approvedUntil: access.approvedUntil,
      editRequestStatus: access.editRequestStatus,
      editRequestReason: access.editRequestReason,
    };
  });
}

module.exports = {
  formatLocalDateYYYYMMDD,
  resolveSlotEndTimestamp,
  evaluateSessionScanAccess,
  evaluateSessionEditAccess,
  annotateSessionsLockState,
};
