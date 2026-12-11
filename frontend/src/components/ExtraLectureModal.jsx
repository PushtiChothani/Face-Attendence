import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  RefreshCw,
  X,
} from "lucide-react";
import { createExtraLecture, getFreeTimetableSlots } from "../api/client";
import { notifyTimetableSynced } from "../context/RealtimeScheduleContext";
import {
  formatShortDayMonth,
  formatTime12Hour,
  getActiveAcademicWeek,
} from "../utils/scheduleSlots";
import { sortSubjects } from "../utils/subjects";

export default function ExtraLectureModal({
  faculty,
  activeSubject,
  catalogSubjects = [],
  isOpen,
  onClose,
  onBooked,
  prefillDate = "",
  prefillSlotIndex = "",
  weekDays = null,
}) {
  const myDept = String(activeSubject?.department || faculty?.department || "CSE").toUpperCase();

  const bookableDays = useMemo(() => {
    const sourceDays =
      Array.isArray(weekDays) && weekDays.length > 0
        ? weekDays
        : getActiveAcademicWeek(new Date()).days;
    return sourceDays.filter((d) => d.state !== "PAST");
  }, [weekDays]);

  const defaultDateStr = useMemo(() => {
    if (prefillDate && bookableDays.some((d) => d.dateYYYYMMDD === prefillDate)) {
      return prefillDate;
    }
    const todayMatch = bookableDays.find((d) => d.state === "TODAY");
    return todayMatch?.dateYYYYMMDD || bookableDays[0]?.dateYYYYMMDD || "";
  }, [prefillDate, bookableDays]);

  const sortedSubjects = useMemo(() => {
    const raw = Array.isArray(faculty?.subjects) ? faculty.subjects : [];
    return sortSubjects(raw);
  }, [faculty?.subjects]);

  const combinedCatalog = useMemo(() => {
    const map = new Map();
    const register = (item, fromFaculty = false) => {
      const code = String(item?.subjectCode || "").trim().toUpperCase();
      if (!code) return;
      const sem = Number(item?.semester) || 0;
      const key = `${code}::${sem}`;
      const existing = map.get(key);
      const cleanName = String(item?.subjectName || "").trim();
      if (!existing || (!existing.subjectName && cleanName) || fromFaculty) {
        map.set(key, {
          subjectCode: code,
          subjectName: cleanName || existing?.subjectName || "",
          semester: sem,
          division: String(item?.division || existing?.division || "A").toUpperCase(),
          fromFaculty: fromFaculty || Boolean(existing?.fromFaculty),
        });
      }
    };

    for (const s of Array.isArray(catalogSubjects) ? catalogSubjects : []) {
      register(s, false);
    }
    if (activeSubject?.subjectCode) {
      register(activeSubject, true);
    }
    for (const s of sortedSubjects) {
      register(s, true);
    }
    return sortSubjects(Array.from(map.values()));
  }, [catalogSubjects, activeSubject, sortedSubjects]);

  const subjectByCode = useMemo(() => {
    const byCode = new Map();
    for (const item of combinedCatalog) {
      if (!byCode.has(item.subjectCode)) {
        byCode.set(item.subjectCode, item);
      }
    }
    return byCode;
  }, [combinedCatalog]);

  const [form, setForm] = useState({
    specificDate: defaultDateStr,
    semester: activeSubject?.semester ? String(activeSubject.semester) : "4",
    division: activeSubject?.division || "A",
    subjectCode: activeSubject?.subjectCode || "",
    subjectName: activeSubject?.subjectName || "",
    slotIndex: prefillSlotIndex ? String(prefillSlotIndex) : "",
    room: "",
  });

  const [freeSlots, setFreeSlots] = useState([]);
  const [loadingFree, setLoadingFree] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [slotNotice, setSlotNotice] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const first = activeSubject || sortedSubjects[0];
    setForm((prev) => ({
      ...prev,
      specificDate: defaultDateStr || prev.specificDate,
      semester: first?.semester ? String(first.semester) : prev.semester || "4",
      division: first?.division || prev.division || "A",
      subjectCode: first?.subjectCode || prev.subjectCode || "",
      subjectName: first?.subjectName || prev.subjectName || "",
      slotIndex: prefillSlotIndex ? String(prefillSlotIndex) : "",
      room: "",
    }));
    setErrorMsg("");
    setSlotNotice("");
  }, [isOpen, activeSubject, sortedSubjects, defaultDateStr, prefillSlotIndex]);

  const loadFreeSlots = useCallback(async () => {
    if (!isOpen || !form.specificDate) return;
    setLoadingFree(true);
    setErrorMsg("");
    try {
      const data = await getFreeTimetableSlots({
        date: form.specificDate,
        department: myDept,
        semester: form.semester,
        division: form.division,
      });
      const list = Array.isArray(data?.freeSlots) ? data.freeSlots : [];
      setFreeSlots(list);

      const requestedPre =
        prefillSlotIndex && form.specificDate === defaultDateStr
          ? String(prefillSlotIndex)
          : "";

      setForm((prev) => {
        const preferred =
          (prev.slotIndex &&
            list.find((s) => String(s.slotIndex) === String(prev.slotIndex))) ||
          (requestedPre &&
            list.find((s) => String(s.slotIndex) === String(requestedPre))) ||
          null;
        const chosen = preferred || list[0] || null;
        const rooms = chosen?.availableRooms || [];
        const keepRoom = chosen && rooms.includes(prev.room) ? prev.room : rooms[0] || "";
        return {
          ...prev,
          slotIndex: chosen ? String(chosen.slotIndex) : "",
          room: keepRoom,
        };
      });

      if (
        requestedPre &&
        list.length > 0 &&
        !list.some((s) => String(s.slotIndex) === requestedPre)
      ) {
        setSlotNotice(
          `Slot ${requestedPre} has a faculty/batch clash for Sem ${form.semester} Div ${form.division} on ${form.specificDate}. Selected the next clash-free slot instead.`
        );
      } else {
        setSlotNotice("");
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to calculate conflict-free slots for the selected date."
      );
      setFreeSlots([]);
    } finally {
      setLoadingFree(false);
    }
  }, [
    isOpen,
    form.specificDate,
    myDept,
    form.semester,
    form.division,
    prefillSlotIndex,
    defaultDateStr,
  ]);

  useEffect(() => {
    loadFreeSlots();
  }, [loadFreeSlots]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const selectedSlotObj =
    freeSlots.find((s) => String(s.slotIndex) === String(form.slotIndex)) || null;
  const availableRooms = selectedSlotObj?.availableRooms || [];
  const selectedDayMeta =
    bookableDays.find((d) => d.dateYYYYMMDD === form.specificDate) || null;
  const selectedDateDisplay = selectedDayMeta
    ? `${selectedDayMeta.dayName}, ${selectedDayMeta.shortDateLabel}`
    : formatShortDayMonth(form.specificDate) || form.specificDate;

  function handleSubjectCodeChange(nextCode) {
    const clean = String(nextCode || "").trim().toUpperCase();
    const matched =
      combinedCatalog.find(
        (s) =>
          s.subjectCode === clean &&
          Number(s.semester) === Number(form.semester)
      ) ||
      subjectByCode.get(clean) ||
      null;

    setForm((prev) => {
      const prevWasCatalog = subjectByCode.has(String(prev.subjectCode || "").toUpperCase());
      return {
        ...prev,
        subjectCode: clean,
        subjectName: matched
          ? matched.subjectName
          : prevWasCatalog
            ? ""
            : prev.subjectName,
        semester: matched?.semester ? String(matched.semester) : prev.semester,
        division:
          matched?.fromFaculty && matched?.division
            ? matched.division
            : prev.division,
      };
    });
  }

  function handleSlotChange(nextSlotIndex) {
    const matched = freeSlots.find(
      (s) => String(s.slotIndex) === String(nextSlotIndex)
    );
    const rooms = matched?.availableRooms || [];
    setForm((prev) => ({
      ...prev,
      slotIndex: nextSlotIndex,
      room: rooms.includes(prev.room) ? prev.room : rooms[0] || "",
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.specificDate || !form.slotIndex || !form.room) {
      setErrorMsg("Select a date, available free slot, and unoccupied room.");
      return;
    }
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await createExtraLecture({
        specificDate: form.specificDate,
        department: myDept,
        semester: Number(form.semester),
        division: form.division,
        slotIndex: Number(form.slotIndex),
        subjectCode: form.subjectCode.trim().toUpperCase(),
        subjectName: form.subjectName.trim(),
        room: form.room.trim().toUpperCase(),
      });
      notifyTimetableSynced();
      onBooked?.(res);
      onClose?.();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Could not book extra lecture."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Arrange Extra Lecture One-Off Date Only"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="modal-card modal-card-timetable">
        <div className="modal-header space-between tt-modal-header">
          <div className="tt-modal-title-group">
            <h2 className="modal-title flex-row">
              <CalendarPlus size={18} />
              Arrange Extra Lecture (One-Off Date Only)
            </h2>
            <p className="tt-modal-subtitle">
              Book a conflict-free extra class for {selectedDateDisplay} without modifying the recurring Master Timetable
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body tt-modal-body">
          <div className="tt-form-stack">
            <div className="tt-field">
              <label htmlFor="extra-date">Date (Current Week Only)</label>
              <select
                id="extra-date"
                value={form.specificDate}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    specificDate: e.target.value,
                    slotIndex: "",
                    room: "",
                  }))
                }
                required
              >
                {bookableDays.map((dayItem) => (
                  <option key={dayItem.dateYYYYMMDD} value={dayItem.dateYYYYMMDD}>
                    {dayItem.state === "TODAY" ? "Today — " : ""}
                    {dayItem.dayName}, {dayItem.shortDateLabel} ({dayItem.dateYYYYMMDD})
                  </option>
                ))}
              </select>
            </div>

            <div className="tt-grid-2">
              <div className="tt-field">
                <label htmlFor="extra-sem">Semester</label>
                <select
                  id="extra-sem"
                  value={form.semester}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, semester: e.target.value }))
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
                <label htmlFor="extra-div">Division</label>
                <select
                  id="extra-div"
                  value={form.division}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, division: e.target.value }))
                  }
                >
                  <option value="A">Division A</option>
                  <option value="B">Division B</option>
                  <option value="C">Division C</option>
                  <option value="ALL">ALL Divisions</option>
                </select>
              </div>
            </div>

            <div className="tt-grid-2">
              <div className="tt-field">
                <label htmlFor="extra-sub-code">Subject Code</label>
                <input
                  id="extra-sub-code"
                  type="text"
                  list="extra-subject-suggestions"
                  placeholder="e.g. BTCS501"
                  value={form.subjectCode}
                  onChange={(e) => handleSubjectCodeChange(e.target.value)}
                  required
                />
                <datalist id="extra-subject-suggestions">
                  {combinedCatalog.map((sub) => (
                    <option
                      key={`${sub.semester}-${sub.division}-${sub.subjectCode}`}
                      value={sub.subjectCode}
                    >
                      {sub.semester ? `Sem ${sub.semester} • ` : ""}
                      {sub.subjectCode} — {sub.subjectName}
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="tt-field">
                <label htmlFor="extra-sub-name">Subject Name</label>
                <input
                  id="extra-sub-name"
                  type="text"
                  placeholder="e.g. Theory of Computation"
                  value={form.subjectName}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, subjectName: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="tt-grid-2">
              <div className="tt-field">
                <label htmlFor="extra-slot">
                  Available Free Slot ({selectedDateDisplay})
                </label>
                {loadingFree ? (
                  <div className="tt-loading-inline">
                    <RefreshCw size={14} className="spin" />
                    <span>Checking free slots...</span>
                  </div>
                ) : (
                  <select
                    id="extra-slot"
                    value={form.slotIndex}
                    onChange={(e) => handleSlotChange(e.target.value)}
                    disabled={freeSlots.length === 0}
                    required
                  >
                    {freeSlots.length === 0 ? (
                      <option value="">No clash-free slots open on {selectedDateDisplay}</option>
                    ) : (
                      freeSlots.map((slot) => (
                        <option key={slot.slotIndex} value={String(slot.slotIndex)}>
                          Slot {slot.slotIndex}: {formatTime12Hour(slot.startTime)} –{" "}
                          {formatTime12Hour(slot.endTime)}
                        </option>
                      ))
                    )}
                  </select>
                )}
              </div>

              <div className="tt-field">
                <label htmlFor="extra-room">Unoccupied Room</label>
                <select
                  id="extra-room"
                  value={form.room}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, room: e.target.value }))
                  }
                  disabled={availableRooms.length === 0}
                  required
                >
                  {availableRooms.length === 0 ? (
                    <option value="">No rooms available</option>
                  ) : (
                    availableRooms.map((room) => (
                      <option key={room} value={room}>
                        {room}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {freeSlots.length > 0 && (
              <div className="extra-free-note">
                <Clock size={14} />
                <span>
                  Showing only conflict-free slots where neither you nor{" "}
                  <strong>
                    Sem {form.semester} Div {form.division}
                  </strong>{" "}
                  has another lecture on {selectedDateDisplay} ({availableRooms.length} free rooms in selected slot).
                </span>
              </div>
            )}

            {slotNotice && (
              <div className="extra-free-note">
                <AlertCircle size={14} />
                <span>{slotNotice}</span>
              </div>
            )}

            {errorMsg && (
              <div className="tt-clash-banner" role="alert">
                <AlertCircle size={18} />
                <div>
                  <strong>Unable to Schedule Extra Lecture</strong>
                  <p>{errorMsg}</p>
                </div>
              </div>
            )}
          </div>

          <div className="tt-modal-footer">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-emerald"
              disabled={saving || loadingFree || freeSlots.length === 0}
            >
              <CheckCircle2 size={15} />
              {saving ? "Booking..." : "Confirm Extra Lecture"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
