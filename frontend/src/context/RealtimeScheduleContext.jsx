import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getTodaySchedule } from "../api/client";
import {
  WEEKDAY_CODES,
  formatFullDayDate,
  formatLocalDateYYYYMMDD,
  getSlotTimeWindowStatus,
  isSlotForToday,
  isSlotOpenToday,
} from "../utils/scheduleSlots";

export const TIMETABLE_SYNC_STORAGE_KEY = "classroom_attendance_timetable_sync";
const SCHEDULE_SYNC_EVENT = "classroom:schedule-sync";

const RealtimeScheduleContext = createContext({
  now: new Date(),
  todaySchedule: {
    loaded: false,
    dayOfWeek: "",
    dayLabel: "",
    demoTimeLockBypass: false,
    slots: [],
  },
  activeSlot: null,
  demoTimeBypass: false,
  canLaunchKiosk: false,
  isPostCollegeEditWindow: false,
  isSameDayEditOpen: false,
  todayFormatted: formatFullDayDate(new Date()),
  todayWeekdayCode: WEEKDAY_CODES[new Date().getDay()],
  isFacultyRole: true,
  kioskLocked: false,
  syncTick: 0,
  refreshSchedule: async () => {},
});

/**
 * Notify current tab and any other open tabs that the timetable or demo-bypass
 * policy changed so every component re-syncs immediately.
 */
export function notifyTimetableSynced() {
  try {
    localStorage.setItem(TIMETABLE_SYNC_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota issues.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SCHEDULE_SYNC_EVENT));
  }
}

export function RealtimeScheduleProvider({ faculty, children }) {
  const [now, setNow] = useState(() => new Date());
  const [syncTick, setSyncTick] = useState(0);
  const [todaySchedule, setTodaySchedule] = useState({
    loaded: false,
    dayOfWeek: "",
    dayLabel: "",
    demoTimeLockBypass: false,
    slots: [],
  });

  const isFacultyRole =
    String(faculty?.role || "FACULTY").toUpperCase() === "FACULTY";

  const refreshSchedule = useCallback(async () => {
    if (!faculty?.universityId) return;
    try {
      const data = await getTodaySchedule();
      setTodaySchedule({
        loaded: true,
        dayOfWeek: data?.dayOfWeek || "",
        dayLabel: data?.dayLabel || "",
        demoTimeLockBypass: Boolean(data?.demoTimeLockBypass),
        slots: Array.isArray(data?.slots) ? data.slots : [],
      });
      setSyncTick((t) => t + 1);
    } catch {
      setTodaySchedule((prev) => ({ ...prev, loaded: true }));
    }
  }, [faculty?.universityId]);

  // 5-second live clock ticker so slot boundaries (e.g. 15:59:59 -> 16:00:00) react immediately
  useEffect(() => {
    const clockTimer = setInterval(() => {
      setNow(new Date());
    }, 5000);
    return () => clearInterval(clockTimer);
  }, []);

  // Poll /api/timetable/today every 15s + sync immediately on focus, visibilitychange, and storage
  useEffect(() => {
    if (!faculty?.universityId) return undefined;

    refreshSchedule();
    const pollTimer = setInterval(() => {
      refreshSchedule();
    }, 15000);

    const handleFocus = () => refreshSchedule();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshSchedule();
      }
    };
    const handleStorage = (e) => {
      if (e.key === TIMETABLE_SYNC_STORAGE_KEY) {
        refreshSchedule();
      }
    };
    const handleLocalSync = () => refreshSchedule();

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("storage", handleStorage);
    window.addEventListener(SCHEDULE_SYNC_EVENT, handleLocalSync);

    return () => {
      clearInterval(pollTimer);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(SCHEDULE_SYNC_EVENT, handleLocalSync);
    };
  }, [faculty?.universityId, refreshSchedule]);

  const activeSlot = useMemo(() => {
    const slots = (todaySchedule.slots || []).filter((slot) =>
      isSlotForToday(slot, now)
    );
    return (
      slots.find((slot) => getSlotTimeWindowStatus(slot, now) === "LIVE_NOW") ||
      slots.find((slot) => isSlotOpenToday(slot, now)) ||
      null
    );
  }, [todaySchedule.slots, now]);

  const demoTimeBypass = Boolean(todaySchedule.demoTimeLockBypass);
  const canLaunchKiosk = Boolean(activeSlot !== null || demoTimeBypass);
  const kioskLocked = Boolean(
    isFacultyRole && todaySchedule.loaded && !canLaunchKiosk
  );

  // 1-hour post-college edit grace window: 17:00 (5:00 PM) to 18:00 (6:00 PM) local time
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const isPostCollegeEditWindow = nowMinutes >= 17 * 60 && nowMinutes < 18 * 60;
  const isSameDayEditOpen = nowMinutes < 18 * 60;
  const todayFormatted = formatFullDayDate(now);
  const todayYYYYMMDD = formatLocalDateYYYYMMDD(now);
  const todayWeekdayCode = WEEKDAY_CODES[now.getDay()];

  const value = useMemo(
    () => ({
      now,
      todaySchedule,
      activeSlot,
      demoTimeBypass,
      canLaunchKiosk,
      isPostCollegeEditWindow,
      isSameDayEditOpen,
      todayFormatted,
      todayYYYYMMDD,
      todayWeekdayCode,
      isFacultyRole,
      kioskLocked,
      syncTick,
      refreshSchedule,
    }),
    [
      now,
      todaySchedule,
      activeSlot,
      demoTimeBypass,
      canLaunchKiosk,
      isPostCollegeEditWindow,
      isSameDayEditOpen,
      todayFormatted,
      todayYYYYMMDD,
      todayWeekdayCode,
      isFacultyRole,
      kioskLocked,
      syncTick,
      refreshSchedule,
    ]
  );

  return (
    <RealtimeScheduleContext.Provider value={value}>
      {children}
    </RealtimeScheduleContext.Provider>
  );
}

export function useRealtimeSchedule() {
  return useContext(RealtimeScheduleContext);
}
