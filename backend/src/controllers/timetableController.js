const Timetable = require("../models/Timetable");
const { DAYS_OF_WEEK, STANDARD_COLLEGE_SLOTS, LUNCH_BREAK } = Timetable;
const ExtraLecture = require("../models/ExtraLecture");
const Faculty = require("../models/Faculty");
const Session = require("../models/Session");
const { getAlertSettings } = require("../services/dailyAlertService");
const { formatLocalDateYYYYMMDD } = require("../services/scheduleLockService");

const FALLBACK_ROOMS = [
  "CSE-301", "CSE-302", "CSE-303", "CSE-304",
  "CSE-401", "CSE-402", "CSE-403", "CSE-404",
  "CSE-501", "CSE-502", "CSE-503", "CSE-504",
  "CSE-601", "CSE-602", "CSE-603", "CSE-604",
  "LAB-A1", "LAB-B1", "LAB-B2", "LAB-C1", "LAB-D1",
];

const WEEKDAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const WEEKDAY_NAMES = {
  SUN: "Sunday",
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
};

function parseMinutes(hhmm) {
  const match = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function slotsCollide(candidate, existing) {
  if (Number(candidate.slotIndex) === Number(existing.slotIndex)) {
    return true;
  }
  const cStart = parseMinutes(candidate.startTime);
  const cEnd = parseMinutes(candidate.endTime);
  const eStart = parseMinutes(existing.startTime);
  const eEnd = parseMinutes(existing.endTime);
  if (cStart !== null && cEnd !== null && eStart !== null && eEnd !== null) {
    return cStart < eEnd && eStart < cEnd;
  }
  return false;
}

function divisionsOverlap(divA, divB) {
  const a = String(divA || "ALL").trim().toUpperCase();
  const b = String(divB || "ALL").trim().toUpperCase();
  return a === "ALL" || b === "ALL" || a === b;
}

function normalizeSlotPayload(body, actorFaculty) {
  const slotIndex = Number(body.slotIndex);
  const stdSlot = STANDARD_COLLEGE_SLOTS[slotIndex] || {};

  const department = String(body.department || actorFaculty?.department || "")
    .trim()
    .toUpperCase();
  const semester = Number(body.semester);
  const division = String(body.division || "ALL").trim().toUpperCase() || "ALL";
  const dayOfWeek = String(body.dayOfWeek || "").trim().toUpperCase();
  const startTime = String(body.startTime || stdSlot.startTime || "").trim();
  const endTime = String(body.endTime || stdSlot.endTime || "").trim();
  const subjectCode = String(body.subjectCode || "").trim().toUpperCase();
  const subjectName = String(body.subjectName || "").trim();
  const facultyId = String(body.facultyId || actorFaculty?.universityId || "")
    .trim()
    .toUpperCase();
  const room = String(body.room || "").trim().toUpperCase();
  const isPublished = body.isPublished === undefined ? true : Boolean(body.isPublished);

  return {
    department,
    semester,
    division,
    dayOfWeek,
    slotIndex,
    startTime,
    endTime,
    subjectCode,
    subjectName,
    facultyId,
    room,
    isPublished,
  };
}

function validateNormalizedSlot(payload) {
  if (!payload.department) return "Department is required.";
  if (!Number.isInteger(payload.semester) || payload.semester < 1 || payload.semester > 12) {
    return "Semester must be an integer between 1 and 12.";
  }
  if (!DAYS_OF_WEEK.includes(payload.dayOfWeek)) {
    return `dayOfWeek must be one of ${DAYS_OF_WEEK.join(", ")}.`;
  }
  if (!Number.isInteger(payload.slotIndex) || payload.slotIndex < 1 || payload.slotIndex > 7) {
    return "slotIndex must be one of the 7 standardized college slots (1–7).";
  }
  if (!payload.startTime || !payload.endTime) {
    return "startTime and endTime are required (HH:mm).";
  }
  const sMin = parseMinutes(payload.startTime);
  const eMin = parseMinutes(payload.endTime);
  if (sMin === null || eMin === null || eMin <= sMin) {
    return "endTime must be after startTime in HH:mm format.";
  }
  // Explicitly block Lunch Break (12:00 PM - 01:00 PM)
  const breakStart = parseMinutes(LUNCH_BREAK.startTime);
  const breakEnd = parseMinutes(LUNCH_BREAK.endTime);
  if (sMin < breakEnd && breakStart < eMin) {
    return "12:00 PM – 01:00 PM is reserved for Lunch Break and cannot be scheduled.";
  }
  const expected = STANDARD_COLLEGE_SLOTS[payload.slotIndex];
  if (
    !expected ||
    payload.startTime !== expected.startTime ||
    payload.endTime !== expected.endTime
  ) {
    return `Slot ${payload.slotIndex} must run ${expected.startTime}–${expected.endTime} (${expected.label}).`;
  }
  if (!payload.subjectCode) return "subjectCode is required.";
  if (!payload.facultyId) return "facultyId is required.";
  if (!payload.room) return "room is required.";
  return null;
}

/**
 * Evaluate strict 3-way clash rules on a given dayOfWeek:
 * 1) Faculty Clash: same facultyId on same day/time
 * 2) Batch Clash: same department + semester + overlapping division on same day/time
 * 3) Room Clash: same room on same day/time
 */
async function detectSlotClash(payload, excludeId = null) {
  const query = { dayOfWeek: payload.dayOfWeek };
  if (excludeId) {
    query._id = { $ne: excludeId };
  }

  const sameDaySlots = await Timetable.find(query).lean();

  for (const existing of sameDaySlots) {
    if (!slotsCollide(payload, existing)) continue;

    if (String(existing.facultyId).toUpperCase() === payload.facultyId) {
      return {
        clashType: "FACULTY_CLASH",
        message: `Faculty clash: ${existing.facultyName || existing.facultyId} is already teaching ${existing.subjectCode} (Sem ${existing.semester} ${existing.division}) in Room ${existing.room} on ${existing.dayOfWeek} Slot ${existing.slotIndex} (${existing.startTime}-${existing.endTime}).`,
        conflictingSlot: existing,
      };
    }

    if (
      String(existing.department).toUpperCase() === payload.department &&
      Number(existing.semester) === payload.semester &&
      divisionsOverlap(existing.division, payload.division)
    ) {
      return {
        clashType: "BATCH_CLASH",
        message: `Batch clash: ${payload.department} Sem ${payload.semester} Div ${payload.division} already has ${existing.subjectCode} with ${existing.facultyName || existing.facultyId} in Room ${existing.room} on ${existing.dayOfWeek} Slot ${existing.slotIndex}.`,
        conflictingSlot: existing,
      };
    }

    if (String(existing.room).toUpperCase() === payload.room) {
      return {
        clashType: "ROOM_CLASH",
        message: `Room clash: Room ${payload.room} is already booked by ${existing.facultyName || existing.facultyId} for ${existing.subjectCode} (Sem ${existing.semester} ${existing.division}) on ${existing.dayOfWeek} Slot ${existing.slotIndex}.`,
        conflictingSlot: existing,
      };
    }
  }

  return null;
}

function serializeRecurringSlot(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    ...plain,
    isExtra: false,
    isExtraLecture: false,
  };
}

function serializeExtraSlot(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    ...plain,
    isExtra: true,
    isExtraLecture: true,
    specificDate: plain.specificDate,
  };
}

function buildSubjectCatalog(timetableDocs = [], facultyList = []) {
  const byKey = new Map();
  const addEntry = (item) => {
    const code = String(item?.subjectCode || "").trim().toUpperCase();
    const name = String(item?.subjectName || "").trim();
    if (!code) return;
    const sem = Number(item?.semester) || 0;
    const key = `${code}::${sem}`;
    const existing = byKey.get(key);
    if (!existing || (!existing.subjectName && name)) {
      byKey.set(key, {
        subjectCode: code,
        subjectName: name || existing?.subjectName || "",
        semester: sem,
        division: String(item?.division || "A").trim().toUpperCase(),
      });
    }
  };
  for (const doc of timetableDocs) addEntry(doc);
  for (const fac of facultyList) {
    for (const sub of fac?.subjects || []) addEntry(sub);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.semester !== b.semester) return a.semester - b.semester;
    return a.subjectCode.localeCompare(b.subjectCode);
  });
}

function getActiveWeekBounds(nowDate = new Date()) {
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const todayYYYYMMDD = formatLocalDateYYYYMMDD(d);
  const dayIdx = d.getDay(); // 0=Sun..6=Sat
  const isSundayRollover = dayIdx === 0;
  const offsetToMonday = isSundayRollover ? 1 : -(dayIdx - 1);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetToMonday);
  const saturday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 5);
  const weekStartYYYYMMDD = formatLocalDateYYYYMMDD(monday);
  const weekEndYYYYMMDD = formatLocalDateYYYYMMDD(saturday);
  const minBookableDate = isSundayRollover ? weekStartYYYYMMDD : todayYYYYMMDD;

  return {
    todayYYYYMMDD,
    weekStartYYYYMMDD,
    weekEndYYYYMMDD,
    minBookableDate,
    isSundayRollover,
  };
}

/**
 * GET /api/timetable
 * Lists weekly timetable slots merged with one-off ExtraLecture rows for the active week.
 * Supports filtering by department, semester, division, facultyId, or mine=true, plus optional weekStart/weekEnd.
 */
async function listTimetable(req, res, next) {
  try {
    const cleanDept = String(req.query.department || req.faculty?.department || "")
      .trim()
      .toUpperCase();

    const filter = {};
    if (cleanDept) filter.department = cleanDept;

    if (req.query.semester !== undefined && String(req.query.semester).trim() !== "") {
      const sem = Number(req.query.semester);
      if (Number.isInteger(sem) && sem >= 1) {
        filter.semester = sem;
      }
    }

    if (req.query.division && String(req.query.division).trim() !== "") {
      const div = String(req.query.division).trim().toUpperCase();
      if (div !== "ALL") {
        filter.division = { $in: [div, "ALL"] };
      }
    }

    if (String(req.query.mine || "").toLowerCase() === "true") {
      filter.facultyId = String(req.faculty?.universityId || "").trim().toUpperCase();
    } else if (req.query.facultyId && String(req.query.facultyId).trim() !== "") {
      filter.facultyId = String(req.query.facultyId).trim().toUpperCase();
    }

    if (req.query.dayOfWeek && DAYS_OF_WEEK.includes(String(req.query.dayOfWeek).toUpperCase())) {
      filter.dayOfWeek = String(req.query.dayOfWeek).toUpperCase();
    }

    const weekBounds = getActiveWeekBounds(new Date());
    const reqWeekStart = String(req.query.weekStart || "").trim();
    const reqWeekEnd = String(req.query.weekEnd || "").trim();
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(reqWeekStart)
      ? reqWeekStart
      : weekBounds.weekStartYYYYMMDD;
    const weekEnd = /^\d{4}-\d{2}-\d{2}$/.test(reqWeekEnd)
      ? reqWeekEnd
      : weekBounds.weekEndYYYYMMDD;

    const extraFilter = {
      ...filter,
      specificDate: { $gte: weekStart, $lte: weekEnd },
    };

    const [recurringSlots, extraSlots, facultyList, deptTimetableSubjects] = await Promise.all([
      Timetable.find(filter).sort({ slotIndex: 1, semester: 1, subjectCode: 1 }).lean(),
      ExtraLecture.find(extraFilter).sort({ specificDate: 1, slotIndex: 1, semester: 1, subjectCode: 1 }),
      Faculty.find(cleanDept ? { department: cleanDept, isApproved: true } : { isApproved: true })
        .select("universityId fullName designation role subjects")
        .sort({ universityId: 1 })
        .lean(),
      Timetable.find(cleanDept ? { department: cleanDept } : {})
        .select("subjectCode subjectName semester division")
        .lean(),
    ]);

    const slots = [
      ...recurringSlots.map(serializeRecurringSlot),
      ...extraSlots.map(serializeExtraSlot),
    ].sort((a, b) => {
      const slotDiff = (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0);
      if (slotDiff !== 0) return slotDiff;
      const semDiff = (Number(a.semester) || 0) - (Number(b.semester) || 0);
      if (semDiff !== 0) return semDiff;
      return String(a.subjectCode || "").localeCompare(String(b.subjectCode || ""));
    });

    const subjectCatalog = buildSubjectCatalog(deptTimetableSubjects, facultyList);

    return res.json({
      department: cleanDept,
      weekStart,
      weekEnd,
      slots,
      subjectCatalog,
      facultyOptions: facultyList.map((f) => ({
        universityId: f.universityId,
        fullName: f.fullName,
        designation: f.designation,
        role: f.role,
        subjects: f.subjects || [],
      })),
      slotTimes: STANDARD_COLLEGE_SLOTS,
      lunchBreak: LUNCH_BREAK,
      daysOfWeek: DAYS_OF_WEEK,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/timetable/publish
 * HOD releases/publishes all department timetable entries so every faculty portal syncs immediately.
 */
async function publishTimetable(req, res, next) {
  try {
    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    if (!isHod) {
      return res.status(403).json({
        error: "Only a Head of Department (HOD) can release the Master Timetable.",
      });
    }

    const cleanDept = String(req.body?.department || req.faculty?.department || "")
      .trim()
      .toUpperCase();
    const filter = cleanDept ? { department: cleanDept } : {};

    const result = await Timetable.updateMany(filter, {
      $set: { isPublished: true },
    });

    const totalCount = await Timetable.countDocuments(filter);

    return res.json({
      message: "Master Timetable Released — Synced to all Faculty Portals",
      department: cleanDept,
      publishedCount: totalCount,
      updatedCount: result.modifiedCount || 0,
      releasedAt: new Date().toISOString(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/timetable/today
 * Returns the logged-in faculty member's published lectures for today (MON-SAT),
 * ordered chronologically (09:00–17:00), annotated with today's session completion status.
 */
async function getTodaySchedule(req, res, next) {
  try {
    const now = new Date();
    const todayDate = String(req.query.date || "").trim() || formatLocalDateYYYYMMDD(now);
    const requestedDay = String(req.query.day || "").trim().toUpperCase();
    const dayOfWeek = DAYS_OF_WEEK.includes(requestedDay)
      ? requestedDay
      : WEEKDAY_CODES[now.getDay()];

    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(now);
    dayEnd.setHours(23, 59, 59, 999);

    const facultyId = String(req.faculty?.universityId || "").trim().toUpperCase();

    const [recurringSlots, extraSlots, todaySessions, alertSettings] = await Promise.all([
      DAYS_OF_WEEK.includes(dayOfWeek)
        ? Timetable.find({
            facultyId,
            dayOfWeek,
            isPublished: { $ne: false },
          })
            .sort({ slotIndex: 1, startTime: 1 })
            .lean()
        : Promise.resolve([]),
      ExtraLecture.find({
        facultyId,
        specificDate: todayDate,
      })
        .sort({ slotIndex: 1, startTime: 1 })
        .lean(),
      Session.find({
        facultyId,
        startedAt: { $gte: dayStart, $lte: dayEnd },
      })
        .select("_id department semester division subjectCode status startedAt endedAt")
        .sort({ startedAt: 1 })
        .lean(),
      getAlertSettings(),
    ]);

    const rawSlots = [
      ...recurringSlots.map(serializeRecurringSlot),
      ...extraSlots.map(serializeExtraSlot),
    ].sort((a, b) => (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0));

    const usedSessionIds = new Set();
    const slots = rawSlots.map((slot) => {
      const slotStartMin = parseMinutes(slot.startTime);
      const slotEndMin = parseMinutes(slot.endTime);

      const candidates = todaySessions.filter((sess) => {
        if (usedSessionIds.has(sess._id.toString())) return false;
        return (
          String(sess.department).toUpperCase() === String(slot.department).toUpperCase() &&
          Number(sess.semester) === Number(slot.semester) &&
          String(sess.subjectCode).toUpperCase() === String(slot.subjectCode).toUpperCase() &&
          divisionsOverlap(sess.division, slot.division)
        );
      });

      // Prefer a session started inside the slot window, else earliest unmatched session
      let matched = candidates.find((sess) => {
        const dt = new Date(sess.startedAt);
        const sMin = dt.getHours() * 60 + dt.getMinutes();
        return (
          slotStartMin !== null &&
          slotEndMin !== null &&
          sMin >= slotStartMin - 10 &&
          sMin < slotEndMin
        );
      });
      if (!matched && candidates.length > 0) {
        matched = candidates[0];
      }
      if (matched) {
        usedSessionIds.add(matched._id.toString());
      }

      return {
        ...slot,
        sessionRecorded: Boolean(matched),
        recordedSessionId: matched?._id?.toString() || null,
        recordedStatus: matched?.status || null,
        sessionStartedAt: matched?.startedAt || null,
      };
    });

    return res.json({
      todayDate,
      dayOfWeek,
      dayLabel: WEEKDAY_NAMES[dayOfWeek] || dayOfWeek,
      serverTimeIso: now.toISOString(),
      lunchBreak: LUNCH_BREAK,
      slotTimes: STANDARD_COLLEGE_SLOTS,
      demoTimeLockBypass: Boolean(alertSettings?.demoTimeLockBypass),
      slots,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/timetable/free-slots?date=YYYY-MM-DD&semester=X&division=Y
 * Returns strictly conflict-free standardized college slots (and free rooms) for same-day extra lectures
 * by checking BOTH recurring Timetable for that weekday AND existing ExtraLecture rows for `date`.
 */
async function getFreeSlots(req, res, next) {
  try {
    const cleanDate = String(req.query.date || "").trim() || formatLocalDateYYYYMMDD();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return res.status(400).json({ error: "date must be formatted as YYYY-MM-DD." });
    }
    const [y, m, d] = cleanDate.split("-").map(Number);
    const parsedDate = new Date(y, m - 1, d);
    const dayOfWeek = WEEKDAY_CODES[parsedDate.getDay()];

    if (!DAYS_OF_WEEK.includes(dayOfWeek)) {
      return res.json({
        date: cleanDate,
        dayOfWeek,
        freeSlots: [],
        extraLectures: [],
        message: "Sunday has no standardized college slots.",
      });
    }

    const weekBounds = getActiveWeekBounds(new Date());
    if (cleanDate < weekBounds.minBookableDate || cleanDate > weekBounds.weekEndYYYYMMDD) {
      return res.status(400).json({
        error: `Extra lectures can only be scheduled for remaining days in the active week (${weekBounds.minBookableDate} to ${weekBounds.weekEndYYYYMMDD}).`,
      });
    }

    const cleanDept = String(req.query.department || req.faculty?.department || "CSE")
      .trim()
      .toUpperCase();
    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    const targetFacultyId =
      isHod && req.query.facultyId
        ? String(req.query.facultyId).trim().toUpperCase()
        : String(req.faculty?.universityId || "").trim().toUpperCase();
    const targetSem = req.query.semester ? Number(req.query.semester) : null;
    const targetDiv = String(req.query.division || "ALL").trim().toUpperCase() || "ALL";

    const [recurringDaySlots, extraDaySlots, allDeptRoomsRaw] = await Promise.all([
      Timetable.find({
        department: cleanDept,
        dayOfWeek,
        isPublished: { $ne: false },
      }).lean(),
      ExtraLecture.find({
        department: cleanDept,
        specificDate: cleanDate,
      }).lean(),
      Timetable.distinct("room", { department: cleanDept }),
    ]);

    const allKnownRooms = Array.from(
      new Set([...FALLBACK_ROOMS, ...allDeptRoomsRaw.map((r) => String(r).toUpperCase())])
    ).sort((a, b) => a.localeCompare(b));

    const combinedDaySlots = [...recurringDaySlots, ...extraDaySlots];
    const freeSlots = [];

    for (let slotIndex = 1; slotIndex <= 7; slotIndex += 1) {
      const std = STANDARD_COLLEGE_SLOTS[slotIndex];
      const slotEntries = combinedDaySlots.filter(
        (s) => Number(s.slotIndex) === slotIndex || slotsCollide(std, s)
      );

      const facultyBusy = slotEntries.some(
        (s) => String(s.facultyId || "").toUpperCase() === targetFacultyId
      );
      if (facultyBusy) continue;

      const batchBusy =
        targetSem &&
        slotEntries.some(
          (s) =>
            Number(s.semester) === targetSem &&
            divisionsOverlap(s.division, targetDiv)
        );
      if (batchBusy) continue;

      const occupiedRooms = new Set(
        slotEntries.map((s) => String(s.room || "").toUpperCase()).filter(Boolean)
      );
      const availableRooms = allKnownRooms.filter((room) => !occupiedRooms.has(room));
      if (availableRooms.length === 0) continue;

      freeSlots.push({
        slotIndex,
        startTime: std.startTime,
        endTime: std.endTime,
        label: std.label,
        availableRooms,
      });
    }

    return res.json({
      date: cleanDate,
      dayOfWeek,
      department: cleanDept,
      facultyId: targetFacultyId,
      freeSlots,
      extraLectures: extraDaySlots.filter(
        (ex) => String(ex.facultyId || "").toUpperCase() === targetFacultyId
      ),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/timetable/extra
 * Books a one-off ExtraLecture for a specific YYYY-MM-DD date without touching recurring Timetable.
 */
async function createExtraLecture(req, res, next) {
  try {
    const body = req.body || {};
    const specificDate =
      String(body.specificDate || body.date || "").trim() || formatLocalDateYYYYMMDD();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(specificDate)) {
      return res.status(400).json({ error: "specificDate must be formatted as YYYY-MM-DD." });
    }
    const [y, m, d] = specificDate.split("-").map(Number);
    const parsedDate = new Date(y, m - 1, d);
    const dayOfWeek = WEEKDAY_CODES[parsedDate.getDay()];

    if (!DAYS_OF_WEEK.includes(dayOfWeek)) {
      return res.status(400).json({
        error: "Extra lectures cannot be scheduled on Sunday.",
      });
    }

    const weekBounds = getActiveWeekBounds(new Date());
    if (specificDate < weekBounds.minBookableDate || specificDate > weekBounds.weekEndYYYYMMDD) {
      return res.status(400).json({
        error: `Extra lectures may only be booked for remaining days in the active week (${weekBounds.minBookableDate} to ${weekBounds.weekEndYYYYMMDD}).`,
      });
    }

    const payload = normalizeSlotPayload({ ...body, dayOfWeek }, req.faculty);
    const validationError = validateNormalizedSlot(payload);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    const actorFacId = String(req.faculty?.universityId || "").toUpperCase();
    if (!isHod && payload.facultyId !== actorFacId) {
      return res.status(403).json({
        error: "Faculty members may only arrange extra lectures for their own University ID.",
      });
    }

    const targetFaculty = await Faculty.findOne({ universityId: payload.facultyId })
      .select("universityId fullName subjects")
      .lean();
    if (!targetFaculty) {
      return res.status(404).json({ error: `Faculty ${payload.facultyId} not found.` });
    }

    payload.facultyName = targetFaculty.fullName;
    if (!payload.subjectName) {
      const matched = (targetFaculty.subjects || []).find(
        (s) =>
          String(s.subjectCode || "").toUpperCase() === payload.subjectCode &&
          Number(s.semester) === payload.semester
      );
      if (matched?.subjectName) {
        payload.subjectName = matched.subjectName;
      } else {
        const catalogSlot = await Timetable.findOne({
          department: payload.department,
          subjectCode: payload.subjectCode,
          subjectName: { $exists: true, $ne: "" },
        })
          .select("subjectName")
          .lean();
        if (catalogSlot?.subjectName) {
          payload.subjectName = catalogSlot.subjectName;
        }
      }
    }

    // Check clashes against BOTH recurring Timetable (dayOfWeek) AND ExtraLecture (specificDate)
    const [recurringSameDay, extrasSameDate] = await Promise.all([
      Timetable.find({ dayOfWeek, isPublished: { $ne: false } }).lean(),
      ExtraLecture.find({ specificDate }).lean(),
    ]);

    for (const existing of [...recurringSameDay, ...extrasSameDate]) {
      if (!slotsCollide(payload, existing)) continue;
      const sourceLabel = existing.specificDate ? `Extra Lecture (${specificDate})` : "Master Timetable";

      if (String(existing.facultyId).toUpperCase() === payload.facultyId) {
        return res.status(409).json({
          clashType: "FACULTY_CLASH",
          error: `Faculty clash with ${sourceLabel}: ${existing.facultyName || existing.facultyId} is already teaching ${existing.subjectCode} in ${existing.room} at Slot ${existing.slotIndex}.`,
        });
      }
      if (
        String(existing.department).toUpperCase() === payload.department &&
        Number(existing.semester) === payload.semester &&
        divisionsOverlap(existing.division, payload.division)
      ) {
        return res.status(409).json({
          clashType: "BATCH_CLASH",
          error: `Batch clash with ${sourceLabel}: Sem ${payload.semester} Div ${payload.division} already has ${existing.subjectCode} at Slot ${existing.slotIndex}.`,
        });
      }
      if (String(existing.room).toUpperCase() === payload.room) {
        return res.status(409).json({
          clashType: "ROOM_CLASH",
          error: `Room clash with ${sourceLabel}: Room ${payload.room} is occupied by ${existing.subjectCode} at Slot ${existing.slotIndex}.`,
        });
      }
    }

    const extra = await ExtraLecture.create({
      ...payload,
      specificDate,
    });

    const extraObj = extra.toObject ? extra.toObject() : extra;
    return res.status(201).json({
      message: `Extra lecture booked for ${specificDate} (${payload.startTime}–${payload.endTime}) without altering Master Timetable.`,
      extraLecture: {
        ...extraObj,
        isExtra: true,
        isExtraLecture: true,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/timetable
 * Creates a timetable slot after enforcing Faculty, Batch, and Room clash rules.
 */
async function createTimetableSlot(req, res, next) {
  try {
    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    if (!isHod) {
      if (req.body?.specificDate || req.body?.date) {
        return createExtraLecture(req, res, next);
      }
      return res.status(403).json({
        error:
          "Only HOD users can insert into the permanent Master Timetable. Use /api/timetable/extra to book a one-off Extra Lecture.",
      });
    }

    const payload = normalizeSlotPayload(req.body || {}, req.faculty);
    const validationError = validateNormalizedSlot(payload);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const targetFaculty = await Faculty.findOne({ universityId: payload.facultyId })
      .select("universityId fullName subjects")
      .lean();
    if (!targetFaculty) {
      return res.status(404).json({
        error: `Faculty ${payload.facultyId} not found.`,
      });
    }

    payload.facultyName = targetFaculty.fullName;
    if (!payload.subjectName) {
      const matchedSubject = (targetFaculty.subjects || []).find(
        (s) =>
          String(s.subjectCode || "").toUpperCase() === payload.subjectCode &&
          Number(s.semester) === payload.semester
      );
      if (matchedSubject?.subjectName) {
        payload.subjectName = matchedSubject.subjectName;
      }
    }

    const clash = await detectSlotClash(payload);
    if (clash) {
      return res.status(409).json({
        error: clash.message,
        clashType: clash.clashType,
        conflictingSlot: clash.conflictingSlot,
      });
    }

    const slot = await Timetable.create(payload);
    return res.status(201).json({
      message: "Timetable slot scheduled cleanly without clashes.",
      slot,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/timetable/:id
 * Updates an existing timetable slot while enforcing clash rules.
 */
async function updateTimetableSlot(req, res, next) {
  try {
    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    if (!isHod) {
      return res.status(403).json({
        error: "Only HOD users may edit permanent Master Timetable slots.",
      });
    }

    const existing = await Timetable.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: "Timetable slot not found." });
    }

    const actorFacId = String(req.faculty?.universityId || "").toUpperCase();

    const mergedBody = {
      department: req.body?.department ?? existing.department,
      semester: req.body?.semester ?? existing.semester,
      division: req.body?.division ?? existing.division,
      dayOfWeek: req.body?.dayOfWeek ?? existing.dayOfWeek,
      slotIndex: req.body?.slotIndex ?? existing.slotIndex,
      startTime: req.body?.startTime ?? existing.startTime,
      endTime: req.body?.endTime ?? existing.endTime,
      subjectCode: req.body?.subjectCode ?? existing.subjectCode,
      subjectName: req.body?.subjectName ?? existing.subjectName,
      facultyId: req.body?.facultyId ?? existing.facultyId,
      room: req.body?.room ?? existing.room,
    };

    const payload = normalizeSlotPayload(mergedBody, req.faculty);
    const validationError = validateNormalizedSlot(payload);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    if (!isHod && payload.facultyId !== actorFacId) {
      return res.status(403).json({
        error: "Faculty members may not reassign slots to other professors.",
      });
    }

    const targetFaculty = await Faculty.findOne({ universityId: payload.facultyId })
      .select("universityId fullName subjects")
      .lean();
    if (!targetFaculty) {
      return res.status(404).json({ error: `Faculty ${payload.facultyId} not found.` });
    }
    payload.facultyName = targetFaculty.fullName;

    const clash = await detectSlotClash(payload, existing._id);
    if (clash) {
      return res.status(409).json({
        error: clash.message,
        clashType: clash.clashType,
        conflictingSlot: clash.conflictingSlot,
      });
    }

    Object.assign(existing, payload);
    await existing.save();

    return res.json({
      message: "Timetable slot updated cleanly.",
      slot: existing,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/timetable/:id
 */
async function removeExtraLectureDoc(existing, req, res) {
  const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
  const actorFacId = String(req.faculty?.universityId || "").toUpperCase();
  if (!isHod && String(existing.facultyId).toUpperCase() !== actorFacId) {
    return res.status(403).json({
      error: "You may only cancel extra lectures that you arranged.",
    });
  }

  const todayYYYYMMDD = formatLocalDateYYYYMMDD();
  if (!isHod && existing.specificDate && existing.specificDate < todayYYYYMMDD) {
    return res.status(400).json({
      error: "Cannot cancel an extra lecture after its scheduled date has passed.",
    });
  }

  await ExtraLecture.deleteOne({ _id: existing._id });
  return res.json({
    message: `Extra lecture ${existing.subjectCode} (${existing.specificDate} Slot ${existing.slotIndex}) cancelled.`,
    slotId: existing._id,
    isExtra: true,
  });
}

/**
 * DELETE /api/timetable/extra/:id
 * Allows the arranging FACULTY member (or HOD) to cancel an ExtraLecture before its date passes.
 */
async function deleteExtraLecture(req, res, next) {
  try {
    const existing = await ExtraLecture.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: "Extra lecture not found." });
    }
    return await removeExtraLectureDoc(existing, req, res);
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/timetable/:id
 * Deletes a Master Timetable slot (HOD only) or cancels a one-off ExtraLecture.
 */
async function deleteTimetableSlot(req, res, next) {
  try {
    let existing = await Timetable.findById(req.params.id);
    if (!existing) {
      const extraExisting = await ExtraLecture.findById(req.params.id);
      if (!extraExisting) {
        return res.status(404).json({ error: "Timetable slot not found." });
      }
      return await removeExtraLectureDoc(extraExisting, req, res);
    }

    const isHod = String(req.faculty?.role || "").toUpperCase() === "HOD";
    if (!isHod) {
      return res.status(403).json({
        error: "Only HOD users may delete permanent Master Timetable slots.",
      });
    }

    await Timetable.deleteOne({ _id: existing._id });
    return res.json({
      message: "Timetable slot removed.",
      slotId: existing._id,
      isExtra: false,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listTimetable,
  getTodaySchedule,
  getFreeSlots,
  createExtraLecture,
  deleteExtraLecture,
  publishTimetable,
  createTimetableSlot,
  updateTimetableSlot,
  deleteTimetableSlot,
};
