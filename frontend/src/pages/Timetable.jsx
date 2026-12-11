import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Coffee,
  Edit3,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  ScanFace,
  Send,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  cancelExtraLecture,
  createTimetableSlot,
  deleteTimetableSlot,
  listTimetable,
  publishTimetable,
  updateTimetableSlot,
} from "../api/client";
import ExtraLectureModal from "../components/ExtraLectureModal";
import {
  notifyTimetableSynced,
  useRealtimeSchedule,
} from "../context/RealtimeScheduleContext";
import {
  COLLEGE_SLOTS,
  COLLEGE_SLOT_MAP,
  DAY_LABELS,
  DAYS_ORDER,
  LUNCH_BREAK,
  formatFullDayDate,
  formatShortDayMonth,
  formatTime12Hour,
  getActiveAcademicWeek,
  getSlotTimeWindowStatus,
  parseTimeToMinutes,
} from "../utils/scheduleSlots";

function slotsCollide(a, b) {
  if (Number(a.slotIndex) === Number(b.slotIndex)) return true;
  const aS = parseTimeToMinutes(a.startTime);
  const aE = parseTimeToMinutes(a.endTime);
  const bS = parseTimeToMinutes(b.startTime);
  const bE = parseTimeToMinutes(b.endTime);
  if (aS !== null && aE !== null && bS !== null && bE !== null) {
    return aS < bE && bS < aE;
  }
  return false;
}

function divisionsOverlap(a, b) {
  const x = String(a || "ALL").trim().toUpperCase();
  const y = String(b || "ALL").trim().toUpperCase();
  return x === "ALL" || y === "ALL" || x === y;
}

function findClientClash(candidate, allSlots, editingId = null) {
  const targetDay = String(candidate.dayOfWeek || "").toUpperCase();
  const targetFaculty = String(candidate.facultyId || "").trim().toUpperCase();
  const targetDept = String(candidate.department || "").trim().toUpperCase();
  const targetSem = Number(candidate.semester);
  const targetDiv = String(candidate.division || "ALL").trim().toUpperCase();
  const targetRoom = String(candidate.room || "").trim().toUpperCase();

  for (const existing of allSlots) {
    if (existing.isExtra || existing.isExtraLecture) continue;
    if (editingId && String(existing._id) === String(editingId)) continue;
    if (String(existing.dayOfWeek).toUpperCase() !== targetDay) continue;
    if (!slotsCollide(candidate, existing)) continue;

    if (targetFaculty && String(existing.facultyId).toUpperCase() === targetFaculty) {
      return `Faculty Clash: ${existing.facultyName || existing.facultyId} already teaches ${existing.subjectCode} (Sem ${existing.semester} ${existing.division}) in ${existing.room} at Slot ${existing.slotIndex}.`;
    }

    if (
      targetDept &&
      targetSem &&
      String(existing.department).toUpperCase() === targetDept &&
      Number(existing.semester) === targetSem &&
      divisionsOverlap(existing.division, targetDiv)
    ) {
      return `Batch Clash: ${targetDept} Sem ${targetSem} Div ${targetDiv} already has ${existing.subjectCode} (${existing.facultyName || existing.facultyId}) in ${existing.room} at Slot ${existing.slotIndex}.`;
    }

    if (targetRoom && String(existing.room).toUpperCase() === targetRoom) {
      return `Room Clash: ${targetRoom} is already occupied by ${existing.subjectCode} (${existing.facultyName || existing.facultyId}) at Slot ${existing.slotIndex}.`;
    }
  }
  return "";
}

export default function Timetable({ faculty, activeSubject, onLaunchKiosk }) {
  const isHod = String(faculty?.role || "").toUpperCase() === "HOD";
  const myFacultyId = String(faculty?.universityId || "").toUpperCase();
  const myDept = String(activeSubject?.department || faculty?.department || "CSE").toUpperCase();

  const [viewMode, setViewMode] = useState("mine"); // "mine" | "master"
  const [slots, setSlots] = useState([]);
  const [facultyOptions, setFacultyOptions] = useState([]);
  const [subjectCatalog, setSubjectCatalog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [extraModalOpen, setExtraModalOpen] = useState(false);
  const [extraPrefill, setExtraPrefill] = useState({ date: "", slotIndex: "" });
  const { now, todaySchedule, todayFormatted, demoTimeBypass, refreshSchedule } =
    useRealtimeSchedule();
  const activeWeek = useMemo(() => getActiveAcademicWeek(now), [now]);
  const weekStartStr = activeWeek.days[0]?.dateYYYYMMDD || "";
  const weekEndStr = activeWeek.days[activeWeek.days.length - 1]?.dateYYYYMMDD || "";
  const [errorMsg, setErrorMsg] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");

  // Master Timetable Filters
  const [semFilter, setSemFilter] = useState(
    activeSubject?.semester ? String(activeSubject.semester) : "4"
  );
  const [divFilter, setDivFilter] = useState("ALL");
  const [facFilter, setFacFilter] = useState("");

  // Add / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const [slotForm, setSlotForm] = useState({
    department: myDept,
    semester: activeSubject?.semester ? String(activeSubject.semester) : "4",
    division: "A",
    dayOfWeek: "MON",
    slotIndex: "1",
    startTime: "09:00",
    endTime: "10:00",
    facultyId: myFacultyId,
    subjectCode: activeSubject?.subjectCode || "",
    subjectName: activeSubject?.subjectName || "",
    room: activeSubject?.classroom || "CSE-401",
  });

  const loadTimetable = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const data = await listTimetable({
        department: myDept,
        weekStart: weekStartStr,
        weekEnd: weekEndStr,
      });
      setSlots(Array.isArray(data?.slots) ? data.slots : []);
      setFacultyOptions(Array.isArray(data?.facultyOptions) ? data.facultyOptions : []);
      setSubjectCatalog(Array.isArray(data?.subjectCatalog) ? data.subjectCatalog : []);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Failed to load timetable."
      );
    } finally {
      setLoading(false);
    }
  }, [myDept, weekStartStr, weekEndStr]);

  useEffect(() => {
    loadTimetable();
  }, [loadTimetable]);

  function openExtraModal(prefillDate = "", prefillSlotIndex = "") {
    setExtraPrefill({
      date: prefillDate || "",
      slotIndex: prefillSlotIndex ? String(prefillSlotIndex) : "",
    });
    setExtraModalOpen(true);
  }

  const displayedSlots = useMemo(() => {
    if (viewMode === "mine") {
      return slots.filter((s) => String(s.facultyId).toUpperCase() === myFacultyId);
    }
    return slots.filter((s) => {
      if (semFilter && Number(s.semester) !== Number(semFilter)) return false;
      if (
        divFilter &&
        divFilter !== "ALL" &&
        String(s.division).toUpperCase() !== "ALL" &&
        String(s.division).toUpperCase() !== divFilter
      ) {
        return false;
      }
      if (facFilter && String(s.facultyId).toUpperCase() !== facFilter) return false;
      return true;
    });
  }, [slots, viewMode, myFacultyId, semFilter, divFilter, facFilter]);

  const activePeriodIndices = useMemo(() => [1, 2, 3, 4, 5, 6, 7], []);

  const selectedFacultySubjects = useMemo(() => {
    const fac = facultyOptions.find(
      (f) => String(f.universityId).toUpperCase() === String(slotForm.facultyId).toUpperCase()
    );
    return fac?.subjects || faculty?.subjects || [];
  }, [facultyOptions, faculty, slotForm.facultyId]);

  const liveClashWarning = useMemo(() => {
    if (!modalOpen) return "";
    return findClientClash(slotForm, slots, editingSlot?._id || null);
  }, [modalOpen, slotForm, slots, editingSlot]);

  function openAddModal(prefillDay = "MON", prefillSlotIndex = 1) {
    const slotNum = Number(prefillSlotIndex) || 1;
    const times = COLLEGE_SLOT_MAP[slotNum] || COLLEGE_SLOT_MAP[1];
    const defaultSem =
      viewMode === "master" && semFilter
        ? semFilter
        : activeSubject?.semester
          ? String(activeSubject.semester)
          : "4";

    setEditingSlot(null);
    setModalError("");
    setSlotForm({
      department: myDept,
      semester: defaultSem,
      division: divFilter !== "ALL" ? divFilter : "A",
      dayOfWeek: prefillDay,
      slotIndex: String(slotNum),
      startTime: times.startTime,
      endTime: times.endTime,
      facultyId: isHod && facFilter ? facFilter : myFacultyId,
      subjectCode: activeSubject?.subjectCode || "",
      subjectName: activeSubject?.subjectName || "",
      room: activeSubject?.classroom || "CSE-401",
    });
    setModalOpen(true);
  }

  function openEditModal(slot) {
    setEditingSlot(slot);
    setModalError("");
    setSlotForm({
      department: slot.department || myDept,
      semester: String(slot.semester || 4),
      division: slot.division || "A",
      dayOfWeek: slot.dayOfWeek || "MON",
      slotIndex: String(slot.slotIndex || 1),
      startTime: slot.startTime || "09:00",
      endTime: slot.endTime || "10:00",
      facultyId: slot.facultyId || myFacultyId,
      subjectCode: slot.subjectCode || "",
      subjectName: slot.subjectName || "",
      room: slot.room || "",
    });
    setModalOpen(true);
  }

  function handleSlotIndexChange(nextIndex) {
    const times = COLLEGE_SLOT_MAP[Number(nextIndex)] || COLLEGE_SLOT_MAP[1];
    setSlotForm((prev) => ({
      ...prev,
      slotIndex: nextIndex,
      startTime: times.startTime || prev.startTime,
      endTime: times.endTime || prev.endTime,
    }));
  }

  async function handlePublishMasterTimetable() {
    setPublishing(true);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const res = await publishTimetable({ department: myDept });
      setBannerMsg(
        res?.message || "Master Timetable Released — Synced to all Faculty Portals"
      );
      notifyTimetableSynced();
      await loadTimetable();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to release Master Timetable."
      );
    } finally {
      setPublishing(false);
    }
  }

  function handleSubjectSelect(code) {
    const match = selectedFacultySubjects.find(
      (s) => String(s.subjectCode).toUpperCase() === String(code).toUpperCase()
    );
    setSlotForm((prev) => ({
      ...prev,
      subjectCode: code.toUpperCase(),
      subjectName: match?.subjectName || prev.subjectName,
      semester: match?.semester ? String(match.semester) : prev.semester,
      division: match?.division || prev.division,
      room: match?.classroom || prev.room,
    }));
  }

  function canManageSlot(slot) {
    return isHod || String(slot.facultyId).toUpperCase() === myFacultyId;
  }

  async function handleSaveSlot(e) {
    e.preventDefault();
    setModalError("");

    if (liveClashWarning) {
      setModalError(liveClashWarning);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...slotForm,
        semester: Number(slotForm.semester),
        slotIndex: Number(slotForm.slotIndex),
      };
      if (editingSlot) {
        const res = await updateTimetableSlot(editingSlot._id, payload);
        setBannerMsg(res?.message || "Timetable slot updated.");
      } else {
        const res = await createTimetableSlot(payload);
        setBannerMsg(res?.message || "Timetable slot scheduled cleanly.");
      }
      setModalOpen(false);
      notifyTimetableSynced();
      await loadTimetable();
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Could not save timetable slot."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSlot(slot) {
    const isExtra = Boolean(slot.isExtra || slot.isExtraLecture || slot.specificDate);
    const promptMsg = isExtra
      ? `Cancel one-off Extra Lecture ${slot.subjectCode} (${slot.specificDate || slot.dayOfWeek} Slot ${slot.slotIndex})?`
      : `Remove ${slot.subjectCode} (${slot.dayOfWeek} Slot ${slot.slotIndex}) from the timetable?`;
    if (!window.confirm(promptMsg)) {
      return;
    }
    setErrorMsg("");
    setBannerMsg("");
    try {
      const res = isExtra
        ? await cancelExtraLecture(slot._id)
        : await deleteTimetableSlot(slot._id);
      setBannerMsg(
        res?.message ||
          (isExtra
            ? `Cancelled one-off extra lecture ${slot.subjectCode} (${slot.specificDate || slot.dayOfWeek} Slot ${slot.slotIndex}).`
            : `Removed ${slot.subjectCode} from ${slot.dayOfWeek} Slot ${slot.slotIndex}.`)
      );
      notifyTimetableSynced();
      await Promise.all([loadTimetable(), refreshSchedule()]);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Failed to delete slot."
      );
    }
  }

  return (
    <div className="page-stack">
      <div className="page-header space-between wrap-row">
        <div>
          <div className="flex-row wrap-row mb-half">
            <span className="eyebrow-pill">Academic Scheduling Engine</span>
            <span className="today-date-badge">
              <CalendarDays size={13} />
              Today: {todayFormatted || formatFullDayDate(now)}
            </span>
            <span className="hint-pill">
              {activeWeek.isSundayRollover ? "Sunday Rollover · Next Week: " : "Week: "}
              {activeWeek.weekRangeLabel}
            </span>
          </div>
          <h1>Clash-Free Timetable</h1>
          <p className="subtitle">
            {viewMode === "mine"
              ? `Weekly lecture schedule for ${faculty?.fullName || myFacultyId} with 1-click Live Kiosk launch.`
              : `Master department schedule for ${myDept} with strict Faculty, Batch, and Room clash detection.`}
          </p>
        </div>

        <div className="header-actions flex-row wrap-row">
          <button
            type="button"
            className="btn btn-outline"
            onClick={loadTimetable}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "spin" : ""} />
            Refresh
          </button>
          {isHod && (
            <button
              type="button"
              className="btn btn-emerald"
              onClick={handlePublishMasterTimetable}
              disabled={publishing || loading}
            >
              {publishing ? (
                <RefreshCw size={15} className="spin" />
              ) : (
                <Send size={15} />
              )}
              {publishing ? "Releasing..." : "Release Master Timetable"}
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => openExtraModal(todaySchedule?.todayDate || "", "")}
          >
            <CalendarPlus size={15} />
            Arrange Extra Lecture (One-Off Date Only)
          </button>
          {isHod && viewMode === "master" && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openAddModal("MON", 1)}
            >
              <Plus size={15} />
              Add Timetable Slot
            </button>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <CheckCircle2 size={17} />
            <span>{bannerMsg}</span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setBannerMsg("")}
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="alert alert-error">
          <AlertCircle size={18} />
          <span>{errorMsg}</span>
        </div>
      )}

      {(() => {
        const extraToday = (todaySchedule?.slots || []).filter(
          (s) => s.isExtra || s.isExtraLecture || Boolean(s.specificDate)
        );
        if (extraToday.length === 0) return null;
        return (
          <div className="card extra-today-strip">
            <div className="card-header space-between wrap-row">
              <div className="flex-row">
                <CalendarPlus size={17} />
                <h2>
                  One-Off Extra Lectures Today ({todaySchedule.todayDate || "Today"})
                </h2>
              </div>
              <span className="hint-pill">
                Does not alter recurring Master Timetable
              </span>
            </div>
            <div className="extra-chip-grid">
              {extraToday.map((ex) => (
                <div key={ex._id} className="extra-chip-card">
                  <div className="flex-row">
                    <strong className="mono">{ex.subjectCode}</strong>
                    <span className="extra-lecture-pill">
                      Sem {ex.semester} · Div {ex.division}
                    </span>
                  </div>
                  <span className="muted-note">
                    {ex.startTime}–{ex.endTime} • Room {ex.room}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      <div className="card">
        <div className="card-header space-between wrap-row">
          <div className="segmented-tabs">
            <button
              type="button"
              className={`seg-tab ${viewMode === "mine" ? "active" : ""}`}
              onClick={() => setViewMode("mine")}
            >
              <UserCheck size={14} />
              My Faculty Timetable
            </button>
            <button
              type="button"
              className={`seg-tab ${viewMode === "master" ? "active" : ""}`}
              onClick={() => setViewMode("master")}
            >
              <Users size={14} />
              Master Class Timetable
            </button>
          </div>

          {viewMode === "master" ? (
            <div className="filter-controls-inline">
              <select
                className="compact-select"
                value={semFilter}
                onChange={(e) => setSemFilter(e.target.value)}
                aria-label="Filter timetable semester"
              >
                <option value="">All Semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Semester {sem}
                  </option>
                ))}
              </select>

              <select
                className="compact-select"
                value={divFilter}
                onChange={(e) => setDivFilter(e.target.value)}
                aria-label="Filter timetable division"
              >
                <option value="ALL">All Divisions</option>
                <option value="A">Division A</option>
                <option value="B">Division B</option>
                <option value="C">Division C</option>
              </select>

              <select
                className="compact-select"
                value={facFilter}
                onChange={(e) => setFacFilter(e.target.value)}
                aria-label="Filter timetable faculty"
              >
                <option value="">All Faculty ({facultyOptions.length})</option>
                {facultyOptions.map((f) => (
                  <option key={f.universityId} value={f.universityId}>
                    {f.fullName} ({f.universityId})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="hint-pill">
              <CalendarDays size={13} />
              {displayedSlots.length} weekly lecture{displayedSlots.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {loading && slots.length === 0 ? (
          <div className="loading-center">
            <RefreshCw size={20} className="spin" />
            <span>Loading weekly timetable...</span>
          </div>
        ) : (
          <div className="timetable-scroll">
            <table className="timetable-grid">
              <thead>
                <tr>
                  <th className="timetable-period-col">Period / Time</th>
                  {activeWeek.days.map((dayMeta) => {
                    const isToday = dayMeta.state === "TODAY";
                    const isPast = dayMeta.state === "PAST";
                    return (
                      <th
                        key={dayMeta.dayCode}
                        className={`${isToday ? "timetable-today-th" : ""} ${
                          isPast ? "timetable-past-th" : ""
                        }`}
                      >
                        <div className="timetable-col-header">
                          <span>
                            {dayMeta.dayCode} • {dayMeta.shortDateLabel}
                          </span>
                          {isToday && <span className="today-day-chip">TODAY</span>}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {activePeriodIndices.map((periodIdx) => {
                  const defaultWin = COLLEGE_SLOT_MAP[periodIdx] || {
                    startTime: "",
                    endTime: "",
                  };
                  return (
                    <React.Fragment key={periodIdx}>
                      {periodIdx === 4 && (
                        <tr className="timetable-lunch-row">
                          <td colSpan={DAYS_ORDER.length + 1}>
                            <div className="timetable-lunch-banner">
                              <Coffee size={14} />
                              <span>
                                <strong>{LUNCH_BREAK.label}</strong> — No lectures scheduled during midday break
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td className="timetable-period-cell">
                          <div className="period-num">Slot {periodIdx}</div>
                          <div className="period-time">
                            <Clock size={11} />
                            {defaultWin.label || `${defaultWin.startTime}–${defaultWin.endTime}`}
                          </div>
                        </td>

                      {activeWeek.days.map((dayMeta) => {
                        const day = dayMeta.dayCode;
                        const isToday = dayMeta.state === "TODAY";
                        const isPast = dayMeta.state === "PAST";
                        const isUpcomingDay = dayMeta.state === "UPCOMING";
                        const cellSlots = displayedSlots.filter(
                          (s) =>
                            String(s.dayOfWeek).toUpperCase() === day &&
                            Number(s.slotIndex) === periodIdx
                        );
                        return (
                          <td
                            key={`${day}-${periodIdx}`}
                            className={`timetable-cell ${isToday ? "timetable-today-col" : ""} ${
                              isPast ? "timetable-past-col" : ""
                            }`}
                          >
                            {cellSlots.length === 0 ? (
                              isPast ? (
                                <div className="timetable-empty-past">
                                  <span>Passed</span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="timetable-empty-btn"
                                  onClick={() => {
                                    if (isHod && viewMode === "master") {
                                      openAddModal(day, periodIdx);
                                    } else {
                                      openExtraModal(dayMeta.dateYYYYMMDD, periodIdx);
                                    }
                                  }}
                                  title={
                                    isHod && viewMode === "master"
                                      ? `Add Master Timetable slot on ${dayMeta.dayName} Slot ${periodIdx}`
                                      : `Arrange one-off extra lecture on ${dayMeta.dayName} (${dayMeta.shortDateLabel}) Slot ${periodIdx}`
                                  }
                                >
                                  <Plus size={13} />
                                  <span>Free</span>
                                </button>
                              )
                            ) : (
                              <div className="timetable-cell-stack">
                                {cellSlots.map((slot) => {
                                  const isExtra = Boolean(
                                    slot.isExtra || slot.isExtraLecture || slot.specificDate
                                  );
                                  const editable = canManageSlot(slot);
                                  const isMine =
                                    String(slot.facultyId).toUpperCase() === myFacultyId;
                                  const canEditMasterSlot =
                                    isHod && viewMode === "master" && !isPast && !isExtra;
                                  const canDeleteSlot =
                                    !isPast &&
                                    ((isHod && viewMode === "master") ||
                                      (isExtra && editable));
                                  const winStatus = isToday
                                    ? getSlotTimeWindowStatus(slot, now)
                                    : null;
                                  const canLaunchToday =
                                    isToday &&
                                    (demoTimeBypass ||
                                      winStatus === "LIVE_NOW" ||
                                      winStatus === "OPEN_UNTIL_6PM");
                                  const extraDateLabel = slot.specificDate
                                    ? formatShortDayMonth(new Date(`${slot.specificDate}T00:00:00`))
                                    : dayMeta.shortDateLabel;

                                  return (
                                    <div
                                      key={slot._id}
                                      className={`timetable-slot-card ${
                                        isExtra ? "is-extra-lecture" : ""
                                      } ${isMine && !isPast && !isExtra ? "is-mine" : ""} ${
                                        isPast ? "is-day-passed" : ""
                                      }`}
                                    >
                                      {isExtra && (
                                        <div className="extra-lecture-card-stamp">
                                          ★ EXTRA LECTURE • {extraDateLabel} Only
                                        </div>
                                      )}
                                      <div className="slot-card-top">
                                        <span className="slot-code mono">
                                          {slot.subjectCode}
                                        </span>
                                        <span className="slot-batch-pill">
                                          Sem {slot.semester}·{slot.division}
                                        </span>
                                      </div>
                                      <div className="slot-subject-name">
                                        {slot.subjectName || "Scheduled Lecture"}
                                      </div>
                                      <div className="slot-meta-line">
                                        <MapPin size={11} />
                                        <span>{slot.room}</span>
                                        <span>·</span>
                                        <span>
                                          {formatTime12Hour(slot.startTime)}–
                                          {formatTime12Hour(slot.endTime)}
                                        </span>
                                      </div>
                                      <div className="slot-faculty-line">
                                        {slot.facultyName || slot.facultyId}
                                      </div>
                                      <div className="slot-card-actions">
                                        {isPast ? (
                                          <span className="day-passed-pill">
                                            <Lock size={10} />
                                            Day Passed • Locked
                                          </span>
                                        ) : isUpcomingDay ? (
                                          <span className="upcoming-day-pill">
                                            <Clock size={10} />
                                            Upcoming • {dayMeta.shortWeekday}, {dayMeta.shortDateLabel}
                                          </span>
                                        ) : (viewMode === "mine" || isMine) ? (
                                          canLaunchToday ? (
                                            <button
                                              type="button"
                                              className="btn btn-emerald btn-xs"
                                              onClick={() => onLaunchKiosk?.(slot)}
                                              title="Open until 6:00 PM"
                                            >
                                              <ScanFace size={12} />
                                              Launch Kiosk
                                            </button>
                                          ) : winStatus === "UPCOMING" ? (
                                            <button
                                              type="button"
                                              className="btn btn-slot-locked btn-xs"
                                              disabled
                                            >
                                              <Clock size={11} />
                                              Starts at {formatTime12Hour(slot.startTime)}
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              className="btn btn-slot-ended btn-xs"
                                              disabled
                                            >
                                              <Lock size={11} />
                                              Locked • 6:00 PM Cutoff
                                            </button>
                                          )
                                        ) : null}

                                        {canEditMasterSlot && (
                                          <button
                                            type="button"
                                            className="icon-btn icon-btn-xs"
                                            onClick={() => openEditModal(slot)}
                                            title="Edit slot"
                                          >
                                            <Edit3 size={12} />
                                          </button>
                                        )}
                                        {canDeleteSlot && (
                                          <button
                                            type="button"
                                            className={
                                              isExtra
                                                ? "btn btn-cancel-extra btn-xs"
                                                : "icon-btn icon-btn-xs icon-btn-danger"
                                            }
                                            onClick={() => handleDeleteSlot(slot)}
                                            title={
                                              isExtra
                                                ? "Cancel this one-off Extra Lecture"
                                                : "Delete slot"
                                            }
                                            aria-label={
                                              isExtra
                                                ? "Cancel Extra Lecture"
                                                : "Delete slot"
                                            }
                                          >
                                            <Trash2 size={11} />
                                            {isExtra && <span>Cancel Extra</span>}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && isHod && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Timetable Slot Editor"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div className="modal-card modal-card-timetable">
            <div className="modal-header space-between tt-modal-header">
              <div className="tt-modal-title-group">
                <h2 className="modal-title">
                  {editingSlot ? "Edit Timetable Slot" : "Schedule Clash-Free Slot"}
                </h2>
                <p className="tt-modal-subtitle">
                  Assign a conflict-free lecture slot to faculty, batch, and room
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveSlot} className="modal-body tt-modal-body">
              <div className="tt-form-stack">
                {/* Row 1: Day of Week | Period Slot */}
                <div className="tt-grid-2">
                  <div className="tt-field">
                    <label htmlFor="tt-day">Day of Week</label>
                    <select
                      id="tt-day"
                      value={slotForm.dayOfWeek}
                      onChange={(e) =>
                        setSlotForm((prev) => ({ ...prev, dayOfWeek: e.target.value }))
                      }
                    >
                      {DAYS_ORDER.map((d) => (
                        <option key={d} value={d}>
                          {DAY_LABELS[d]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="tt-field">
                    <label htmlFor="tt-period">Period Slot</label>
                    <select
                      id="tt-period"
                      value={slotForm.slotIndex}
                      onChange={(e) => handleSlotIndexChange(e.target.value)}
                    >
                      {COLLEGE_SLOTS.map((win) => (
                        <option key={win.slotIndex} value={String(win.slotIndex)}>
                          Slot {win.slotIndex} ({win.label})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Row 2: Start Time | End Time */}
                <div className="tt-grid-2">
                  <div className="tt-field">
                    <label htmlFor="tt-start">Start Time (Standardized)</label>
                    <input
                      id="tt-start"
                      type="time"
                      value={slotForm.startTime}
                      readOnly
                      required
                    />
                  </div>

                  <div className="tt-field">
                    <label htmlFor="tt-end">End Time (12:00–13:00 Break Excluded)</label>
                    <input
                      id="tt-end"
                      type="time"
                      value={slotForm.endTime}
                      readOnly
                      required
                    />
                  </div>
                </div>

                {/* Row 3: Faculty (full width) */}
                <div className="tt-grid-1">
                  <div className="tt-field">
                    <label htmlFor="tt-faculty">Faculty</label>
                    {isHod ? (
                      <select
                        id="tt-faculty"
                        value={slotForm.facultyId}
                        onChange={(e) =>
                          setSlotForm((prev) => ({ ...prev, facultyId: e.target.value }))
                        }
                        required
                      >
                        {facultyOptions.map((f) => (
                          <option key={f.universityId} value={f.universityId}>
                            {f.fullName} ({f.universityId})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="tt-faculty"
                        type="text"
                        value={`${faculty?.fullName || ""} (${myFacultyId})`}
                        disabled
                      />
                    )}
                  </div>
                </div>

                {/* Row 4: Subject Code | Subject Name */}
                <div className="tt-grid-2">
                  <div className="tt-field">
                    <label htmlFor="tt-sub-code">Subject Code</label>
                    <input
                      id="tt-sub-code"
                      type="text"
                      list="timetable-subject-suggestions"
                      placeholder="e.g. BTCS401"
                      value={slotForm.subjectCode}
                      onChange={(e) => handleSubjectSelect(e.target.value)}
                      required
                    />
                    <datalist id="timetable-subject-suggestions">
                      {selectedFacultySubjects.map((sub) => (
                        <option
                          key={`${sub.semester}-${sub.subjectCode}`}
                          value={sub.subjectCode}
                        >
                          {sub.subjectCode} — {sub.subjectName} (Sem {sub.semester})
                        </option>
                      ))}
                    </datalist>
                  </div>

                  <div className="tt-field">
                    <label htmlFor="tt-sub-name">Subject Name</label>
                    <input
                      id="tt-sub-name"
                      type="text"
                      placeholder="e.g. Operating Systems"
                      value={slotForm.subjectName}
                      onChange={(e) =>
                        setSlotForm((prev) => ({ ...prev, subjectName: e.target.value }))
                      }
                    />
                  </div>
                </div>

                {/* Row 5: Semester | Division | Classroom / Lab */}
                <div className="tt-grid-3">
                  <div className="tt-field">
                    <label htmlFor="tt-sem">Semester</label>
                    <select
                      id="tt-sem"
                      value={slotForm.semester}
                      onChange={(e) =>
                        setSlotForm((prev) => ({ ...prev, semester: e.target.value }))
                      }
                      required
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                        <option key={s} value={String(s)}>
                          Semester {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="tt-field">
                    <label htmlFor="tt-div">Division</label>
                    <select
                      id="tt-div"
                      value={slotForm.division}
                      onChange={(e) =>
                        setSlotForm((prev) => ({ ...prev, division: e.target.value }))
                      }
                    >
                      <option value="A">Division A</option>
                      <option value="B">Division B</option>
                      <option value="C">Division C</option>
                      <option value="ALL">ALL Divisions</option>
                    </select>
                  </div>

                  <div className="tt-field">
                    <label htmlFor="tt-room">Classroom / Lab</label>
                    <input
                      id="tt-room"
                      type="text"
                      placeholder="e.g. CSE-401 or LAB-B1"
                      value={slotForm.room}
                      onChange={(e) =>
                        setSlotForm((prev) => ({
                          ...prev,
                          room: e.target.value.toUpperCase(),
                        }))
                      }
                      required
                    />
                  </div>
                </div>

                {(liveClashWarning || modalError) && (
                  <div className="tt-clash-banner" role="alert">
                    {liveClashWarning ? (
                      <AlertTriangle size={18} />
                    ) : (
                      <AlertCircle size={18} />
                    )}
                    <div>
                      <strong>Scheduling Conflict Detected</strong>
                      <p>{liveClashWarning || modalError}</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="tt-modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={saving || Boolean(liveClashWarning)}
                >
                  {saving
                    ? "Validating & Saving..."
                    : editingSlot
                      ? "Save Changes"
                      : "Schedule Slot"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {extraModalOpen && (
        <ExtraLectureModal
          faculty={faculty}
          activeSubject={activeSubject}
          catalogSubjects={subjectCatalog}
          isOpen={extraModalOpen}
          onClose={() => setExtraModalOpen(false)}
          prefillDate={extraPrefill.date}
          prefillSlotIndex={extraPrefill.slotIndex}
          weekDays={activeWeek.days}
          onBooked={(res) => {
            setBannerMsg(
              res?.message ||
                "Extra lecture booked for one-off date without modifying Master Timetable."
            );
            void refreshSchedule();
            void loadTimetable();
          }}
        />
      )}
    </div>
  );
}
