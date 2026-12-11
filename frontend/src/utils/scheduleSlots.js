export const DAYS_ORDER = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

export const DAY_LABELS = {
  SUN: "Sunday",
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
};

export const COLLEGE_SLOTS = [
  {
    slotIndex: 1,
    startTime: "09:00",
    endTime: "10:00",
    label: "09:00 AM – 10:00 AM",
    shortStart: "9:00 AM",
  },
  {
    slotIndex: 2,
    startTime: "10:00",
    endTime: "11:00",
    label: "10:00 AM – 11:00 AM",
    shortStart: "10:00 AM",
  },
  {
    slotIndex: 3,
    startTime: "11:00",
    endTime: "12:00",
    label: "11:00 AM – 12:00 PM",
    shortStart: "11:00 AM",
  },
  {
    slotIndex: 4,
    startTime: "13:00",
    endTime: "14:00",
    label: "01:00 PM – 02:00 PM",
    shortStart: "1:00 PM",
  },
  {
    slotIndex: 5,
    startTime: "14:00",
    endTime: "15:00",
    label: "02:00 PM – 03:00 PM",
    shortStart: "2:00 PM",
  },
  {
    slotIndex: 6,
    startTime: "15:00",
    endTime: "16:00",
    label: "03:00 PM – 04:00 PM",
    shortStart: "3:00 PM",
  },
  {
    slotIndex: 7,
    startTime: "16:00",
    endTime: "17:00",
    label: "04:00 PM – 05:00 PM",
    shortStart: "4:00 PM",
  },
];

export const COLLEGE_SLOT_MAP = Object.fromEntries(
  COLLEGE_SLOTS.map((s) => [s.slotIndex, s])
);

export const LUNCH_BREAK = {
  startTime: "12:00",
  endTime: "13:00",
  label: "12:00 PM – 01:00 PM",
  title: "Midday Lunch Break",
};

export function parseTimeToMinutes(hhmm) {
  const match = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatTime12Hour(hhmm) {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return String(hhmm || "");
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * Evaluate a scheduled slot against the daily 6:00 PM (18:00) cutoff:
 * - UPCOMING: before slotStartTime
 * - LIVE_NOW: inside [slotStartTime, slotEndTime)
 * - OPEN_UNTIL_6PM: after slotStartTime and before 18:00 (still open for Start Class & Editing)
 * - LOCKED_6PM: at or after 18:00
 */
export function getSlotTimeWindowStatus(slot, nowDate = new Date()) {
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const startMin = parseTimeToMinutes(slot?.startTime);
  const endMin = parseTimeToMinutes(slot?.endTime);

  if (startMin === null) {
    return "UPCOMING";
  }
  if (nowMin >= 18 * 60) {
    return "LOCKED_6PM";
  }
  if (nowMin < startMin) {
    return "UPCOMING";
  }
  if (endMin !== null && nowMin < endMin) {
    return "LIVE_NOW";
  }
  return "OPEN_UNTIL_6PM";
}

export function isSlotOpenToday(slot, nowDate = new Date()) {
  const status = getSlotTimeWindowStatus(slot, nowDate);
  return status === "LIVE_NOW" || status === "OPEN_UNTIL_6PM";
}

export const WEEKDAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export function isSameLocalDate(dateValue, refDate = new Date()) {
  if (!dateValue) return false;
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

/**
 * Format date consistently as `{Weekday}, {DD MMM YYYY}` (e.g., `Friday, 11 Dec 2026`).
 */
export function formatFullDayDate(dateValue = new Date()) {
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(d.getTime())) return "—";
  const weekday = d.toLocaleDateString("en-US", { weekday: "long" });
  const day = String(d.getDate()).padStart(2, "0");
  const month = d.toLocaleDateString("en-US", { month: "short" });
  const year = d.getFullYear();
  return `${weekday}, ${day} ${month} ${year}`;
}

export function formatLocalDateYYYYMMDD(dateValue = new Date()) {
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatShortDayMonth(dateValue = new Date()) {
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(d.getTime())) return "";
  const day = String(d.getDate()).padStart(2, "0");
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day} ${month}`;
}

/**
 * Compute the active Mon–Sat academic week with automatic Sunday rollover (+1 day):
 * - On Mon–Sat, returns the current week's Monday..Saturday dates.
 * - On Sunday, automatically advances to next week's upcoming Monday..Saturday dates.
 */
export function getActiveAcademicWeek(nowDate = new Date()) {
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const todayYYYYMMDD = formatLocalDateYYYYMMDD(d);
  const dayIdx = d.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const isSundayRollover = dayIdx === 0;

  // Offset to Monday of the displayed academic week
  const offsetToMonday = isSundayRollover ? 1 : -(dayIdx - 1);
  const mondayDate = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + offsetToMonday
  );

  const days = DAYS_ORDER.map((dayCode, idx) => {
    const colDate = new Date(
      mondayDate.getFullYear(),
      mondayDate.getMonth(),
      mondayDate.getDate() + idx
    );
    const dateYYYYMMDD = formatLocalDateYYYYMMDD(colDate);
    const shortDateLabel = formatShortDayMonth(colDate);
    const shortWeekday = colDate.toLocaleDateString("en-US", { weekday: "short" });
    const state =
      dateYYYYMMDD < todayYYYYMMDD
        ? "PAST"
        : dateYYYYMMDD === todayYYYYMMDD
          ? "TODAY"
          : "UPCOMING";

    return {
      dayCode,
      dayName: DAY_LABELS[dayCode],
      shortWeekday,
      dateObj: colDate,
      dateYYYYMMDD,
      shortDateLabel,
      state,
    };
  });

  const first = days[0];
  const last = days[days.length - 1];
  const weekRangeLabel = `${first.shortDateLabel} – ${last.shortDateLabel} ${last.dateObj.getFullYear()}`;

  return {
    todayYYYYMMDD,
    todayWeekdayCode: WEEKDAY_CODES[dayIdx],
    isSundayRollover,
    weekRangeLabel,
    days,
    byDayCode: Object.fromEntries(days.map((item) => [item.dayCode, item])),
  };
}

/**
 * Strict check verifying a slot actually belongs to today's exact calendar date:
 * - ExtraLecture slots must match `specificDate === todayYYYYMMDD`
 * - Recurring Master Timetable slots must match `dayOfWeek === todayWeekdayCode` (Mon-Sat)
 */
export function isSlotForToday(slot, nowDate = new Date()) {
  if (!slot) return false;
  const todayYYYYMMDD = formatLocalDateYYYYMMDD(nowDate);
  const todayCode = WEEKDAY_CODES[nowDate.getDay()];

  if (slot.isExtraLecture || slot.specificDate) {
    return String(slot.specificDate || "").trim() === todayYYYYMMDD;
  }
  return (
    DAYS_ORDER.includes(todayCode) &&
    String(slot.dayOfWeek || "").trim().toUpperCase() === todayCode
  );
}
