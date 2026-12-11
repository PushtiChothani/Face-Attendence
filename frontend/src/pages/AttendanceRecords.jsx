import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Clock,
  Download,
  Eye,
  Filter,
  Lock,
  Percent,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Unlock,
  X,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import {
  deleteAttendanceRecord,
  deleteSession,
  getHodFacultyDirectory,
  getSessionDetails,
  getSessionExportUrl,
  grantAttendance,
  listSessions,
  listStudents,
  requestSessionEdit,
  resendAttendanceEmail,
  toggleAttendance,
} from "../api/client";
import AttendanceTable from "../components/AttendanceTable";
import HodCascadingFilters from "../components/HodCascadingFilters";
import {
  notifyTimetableSynced,
  useRealtimeSchedule,
} from "../context/RealtimeScheduleContext";
import { formatFullDayDate, isSameLocalDate } from "../utils/scheduleSlots";
import { matchesTermType, sortSubjects } from "../utils/subjects";

function formatCountdown(targetIsoOrDate, nowDate) {
  if (!targetIsoOrDate) return "";
  const target = new Date(targetIsoOrDate).getTime();
  const diffMs = target - nowDate.getTime();
  if (Number.isNaN(target) || diffMs <= 0) return "0:00";
  const totalSec = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const timePart = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${formatFullDayDate(d)} • ${timePart}`;
}

function buildCsvFilename(session) {
  if (!session) return "attendance.csv";
  const subject = String(session.subjectCode || "SUBJECT").replace(/[^a-zA-Z0-9_-]/g, "_");
  const classroom = String(session.classroom || "ROOM").replace(/[^a-zA-Z0-9_-]/g, "_");
  const sem = String(session.semester || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const datePart = (session.startedAt ? new Date(session.startedAt) : new Date())
    .toISOString()
    .slice(0, 10);
  return `${subject}_${classroom}_Sem${sem}_${datePart}.csv`;
}

export default function AttendanceRecords({ faculty, activeSubject }) {
  const isHod = String(faculty?.role || "FACULTY").toUpperCase() === "HOD";
  const {
    now,
    demoTimeBypass,
    isSameDayEditOpen,
    todayFormatted,
    syncTick,
  } = useRealtimeSchedule();
  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "";
  const activeSubjectCode = activeSubject?.subjectCode || "";

  const [filters, setFilters] = useState(() =>
    isHod
      ? {
          termType: "ALL",
          semester: "",
          division: "",
          subjectCode: "",
          department: "",
          facultyId: "",
        }
      : {
          termType: "ALL",
          semester: activeSemester,
          division: activeDivision,
          subjectCode: activeSubjectCode,
          department: activeDepartment,
          facultyId: "",
        }
  );

  useEffect(() => {
    if (isHod) return;
    setFilters((prev) => ({
      ...prev,
      semester: activeSemester,
      division: activeDivision,
      subjectCode: activeSubjectCode,
      department: activeDepartment || prev.department,
    }));
  }, [isHod, activeDepartment, activeSemester, activeDivision, activeSubjectCode]);

  const [sessions, setSessions] = useState([]);
  const [departmentFaculty, setDepartmentFaculty] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [selectedDetail, setSelectedDetail] = useState(null);
  const [loadingDetailId, setLoadingDetailId] = useState(null);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [deletingSessionId, setDeletingSessionId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [resendingId, setResendingId] = useState(null);
  const [deletingRecordId, setDeletingRecordId] = useState(null);
  const [granting, setGranting] = useState(false);
  const [unlockModalSession, setUnlockModalSession] = useState(null);
  const [unlockReason, setUnlockReason] = useState("");
  const [submittingUnlock, setSubmittingUnlock] = useState(false);
  const [pageBanner, setPageBanner] = useState("");
  const [modalBanner, setModalBanner] = useState("");
  const [modalError, setModalError] = useState("");

  const fetchEnrolledStudentsForModal = useCallback(
    async (sessionOverride = null) => {
      const targetDept = sessionOverride?.department || activeDepartment;
      const targetSem = sessionOverride?.semester || activeSemester;
      const targetDiv = sessionOverride?.division ?? activeDivision;

      if (!targetDept || !targetSem) {
        setEnrolledStudents([]);
        return;
      }
      try {
        const params = {
          department: targetDept,
          semester: targetSem,
        };
        if (targetDiv) params.division = targetDiv;
        const data = await listStudents(params);
        setEnrolledStudents(Array.isArray(data.students) ? data.students : []);
      } catch {
        // Keep UI functional if student roster fails to preload.
      }
    },
    [activeDepartment, activeSemester, activeDivision]
  );

  useEffect(() => {
    fetchEnrolledStudentsForModal();
  }, [fetchEnrolledStudentsForModal]);

  useEffect(() => {
    if (!isHod) {
      setDepartmentFaculty([]);
      return;
    }
    let cancelled = false;
    getHodFacultyDirectory()
      .then((data) => {
        if (!cancelled && Array.isArray(data?.faculty)) {
          setDepartmentFaculty(data.faculty);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isHod]);

  const fetchSessions = useCallback(async (activeFilters) => {
    setLoading(true);
    setErrorMsg("");
    try {
      const params = {};
      if (activeFilters.semester.trim()) {
        params.semester = activeFilters.semester.trim();
      }
      if (activeFilters.division?.trim()) {
        params.division = activeFilters.division.trim();
      }
      if (activeFilters.subjectCode.trim()) {
        params.subjectCode = activeFilters.subjectCode.trim();
      }
      if (activeFilters.department.trim()) {
        params.department = activeFilters.department.trim();
      }
      if (activeFilters.facultyId?.trim()) {
        params.facultyId = activeFilters.facultyId.trim();
      }

      const data = await listSessions(params);
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to load attendance sessions."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSessions(filters);
    }, 200);
    return () => clearTimeout(timer);
  }, [filters, fetchSessions, syncTick]);

  function getSessionAccessMeta(sess) {
    if (!sess) return { isLocked: true, mode: "LOCKED", countdown: "" };
    if (isHod) return { isLocked: false, mode: "HOD", countdown: "" };
    if (demoTimeBypass) {
      return { isLocked: false, mode: "DEMO_BYPASS", countdown: "" };
    }
    if (
      isSameLocalDate(sess.startedAt || sess.createdAt, now) &&
      isSameDayEditOpen
    ) {
      const sixPmDeadline = new Date(now);
      sixPmDeadline.setHours(18, 0, 0, 0);
      return {
        isLocked: false,
        mode: "SAME_DAY_UNTIL_6PM",
        countdown: formatCountdown(sixPmDeadline, now),
      };
    }
    if (
      sess.approvedUntil &&
      now.getTime() < new Date(sess.approvedUntil).getTime()
    ) {
      return {
        isLocked: false,
        mode: "HOD_APPROVED",
        countdown: formatCountdown(sess.approvedUntil, now),
      };
    }
    return {
      isLocked: true,
      mode: "LOCKED",
      countdown: "",
      editRequestStatus: sess.editRequestStatus || null,
    };
  }

  async function handleRequestUnlockSubmit(e) {
    e.preventDefault();
    if (!unlockModalSession?._id || !unlockReason.trim()) return;
    setSubmittingUnlock(true);
    setErrorMsg("");
    try {
      const res = await requestSessionEdit(
        unlockModalSession._id,
        unlockReason.trim()
      );
      setPageBanner(
        res?.message || "Unlock request sent to your Head of Department for review."
      );
      setUnlockModalSession(null);
      setUnlockReason("");
      notifyTimetableSynced();
      await fetchSessions(filters);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to submit HOD unlock request."
      );
    } finally {
      setSubmittingUnlock(false);
    }
  }

  function handleFilterChange(e) {
    const { name, value } = e.target;
    setFilters((prev) => ({ ...prev, [name]: value }));
  }

  function handleClearFilters() {
    setFilters({
      termType: "ALL",
      semester: "",
      division: "",
      subjectCode: "",
      department: "",
      facultyId: "",
    });
  }

  async function handleViewDetails(sessionId) {
    setLoadingDetailId(sessionId);
    setErrorMsg("");
    setModalBanner("");
    setModalError("");
    try {
      const data = await getSessionDetails(sessionId);
      setSelectedDetail(data);
      if (data?.session) {
        fetchEnrolledStudentsForModal(data.session);
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to load session attendance details."
      );
    } finally {
      setLoadingDetailId(null);
    }
  }

  async function refreshActiveSessionDetail(sessionId) {
    const [detail] = await Promise.all([
      getSessionDetails(sessionId),
      fetchSessions(filters),
    ]);
    setSelectedDetail(detail);
  }

  async function handleDeleteSession(session) {
    if (!session?._id) return;
    const confirmed = window.confirm(
      `Delete session "${session.subjectCode} • ${session.classroom}" and all its attendance records?`
    );
    if (!confirmed) return;

    setDeletingSessionId(session._id);
    setErrorMsg("");
    try {
      await deleteSession(session._id);
      setSessions((prev) => prev.filter((item) => item._id !== session._id));
      if (selectedDetail?.session?._id === session._id) {
        setSelectedDetail(null);
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to delete session."
      );
    } finally {
      setDeletingSessionId(null);
    }
  }

  async function handleModalGrantAttendance(studentId) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !studentId) return;
    setGranting(true);
    setModalError("");
    setModalBanner("");
    try {
      const data = await grantAttendance({
        sessionId,
        studentId,
        status: "PRESENT",
      });
      await refreshActiveSessionDetail(sessionId);
      setModalBanner(
        `Granted attendance to ${data?.record?.name || studentId}.`
      );
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to grant attendance."
      );
    } finally {
      setGranting(false);
    }
  }

  async function handleModalToggle(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    setTogglingId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      const data = await toggleAttendance(record._id);
      await refreshActiveSessionDetail(sessionId);
      if (data?.emailDispatched) {
        setModalBanner(
          `Absentee notification email sent to ${record.name} (${record.studentId}) and parent.`
        );
      } else if (data?.emailError) {
        setModalError(data.emailError);
      }
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to override attendance."
      );
    } finally {
      setTogglingId(null);
    }
  }

  async function handleModalResendEmail(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    setResendingId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      const data = await resendAttendanceEmail(record._id);
      await refreshActiveSessionDetail(sessionId);
      setModalBanner(data?.message || "Absentee email sent to student & parent.");
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send absentee email."
      );
    } finally {
      setResendingId(null);
    }
  }

  async function handleModalDeleteRecord(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    const confirmed = window.confirm(
      `Remove ${record.name} (${record.studentId}) from this session?`
    );
    if (!confirmed) return;

    setDeletingRecordId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      await deleteAttendanceRecord(record._id);
      await refreshActiveSessionDetail(sessionId);
      setModalBanner(
        `Removed ${record.name} (${record.studentId}) from session roster.`
      );
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to delete attendance record."
      );
    } finally {
      setDeletingRecordId(null);
    }
  }

  const hodFilterSubjects = useMemo(() => {
    if (!isHod) return [];
    const seen = new Map();
    for (const member of departmentFaculty) {
      for (const sub of member.subjects || []) {
        const key = `${Number(sub.semester)}::${String(sub.subjectCode || "").toUpperCase()}::${String(sub.division || "ALL").toUpperCase()}`;
        if (!seen.has(key)) {
          seen.set(key, {
            semester: Number(sub.semester),
            subjectCode: String(sub.subjectCode || "").toUpperCase(),
            subjectName: sub.subjectName || "",
            division: String(sub.division || "ALL").toUpperCase(),
          });
        }
      }
    }
    return sortSubjects(Array.from(seen.values()));
  }, [isHod, departmentFaculty]);

  const displayedSessions = useMemo(() => {
    if (!isHod || !filters.termType || filters.termType === "ALL") {
      return sessions;
    }
    return sessions.filter((s) => matchesTermType(s.semester, filters.termType));
  }, [isHod, sessions, filters.termType]);

  const totalClasses = displayedSessions.length;
  const avgAttendancePct = useMemo(() => {
    if (displayedSessions.length === 0) return 0;
    const sum = displayedSessions.reduce(
      (acc, s) => acc + (Number(s.attendancePercentage) || 0),
      0
    );
    return Number((sum / displayedSessions.length).toFixed(1));
  }, [displayedSessions]);

  const subjectBreakdown = useMemo(() => {
    const map = new Map();
    for (const s of displayedSessions) {
      const key = s.subjectCode || "UNKNOWN";
      const entry = map.get(key) || { subjectCode: key, classes: 0, pctSum: 0 };
      entry.classes += 1;
      entry.pctSum += Number(s.attendancePercentage) || 0;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .map((entry) => ({
        subjectCode: entry.subjectCode,
        classes: entry.classes,
        avgPct: Number((entry.pctSum / entry.classes).toFixed(1)),
      }))
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  }, [displayedSessions]);

  const hasActiveFilter = Boolean(
    (filters.termType && filters.termType !== "ALL") ||
      filters.semester.trim() ||
      filters.division.trim() ||
      filters.subjectCode.trim() ||
      filters.department.trim() ||
      filters.facultyId?.trim()
  );

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <div className="flex-row wrap-row mb-half">
            {isHod && (
              <span className="eyebrow-pill">
                Department-Wide HOD Class Records ({faculty?.department})
              </span>
            )}
            <span className="today-date-badge">
              <CalendarDays size={13} />
              Today: {todayFormatted || formatFullDayDate(now)}
            </span>
          </div>
          <h1>Attendance Records</h1>
          <p className="subtitle">
            {isHod
              ? `Unrestricted view of every lecture session conducted across ${
                  faculty?.department || "your"
                } department — click any row to inspect or export the full roster.`
              : "Browse subject-wise, semester-wise, and division-wise lecture attendance history and export individual class sheets."}
          </p>
        </div>

        <button
          type="button"
          className="btn btn-outline"
          onClick={() => fetchSessions(filters)}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? "spin" : ""} />
          Refresh
        </button>
      </div>

      {pageBanner && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <CheckCircle2 size={18} />
            <span>{pageBanner}</span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setPageBanner("")}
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

      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <Filter size={17} />
            <h2>Filter Classes</h2>
          </div>
          {hasActiveFilter && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleClearFilters}
            >
              <RotateCcw size={13} />
              Clear Filters
            </button>
          )}
        </div>

        {isHod ? (
          <HodCascadingFilters
            subjects={hodFilterSubjects}
            value={filters}
            onChange={(nextCascade) =>
              setFilters((prev) => ({
                ...prev,
                termType: nextCascade.termType,
                semester: nextCascade.semester,
                subjectCode: nextCascade.subjectCode,
                division: nextCascade.division,
              }))
            }
          >
            <label className="field">
              <span>Conducting Faculty</span>
              <select
                name="facultyId"
                value={filters.facultyId}
                onChange={handleFilterChange}
              >
                <option value="">All Department Faculty</option>
                {departmentFaculty.map((member) => (
                  <option key={member._id} value={member.universityId}>
                    {member.fullName} ({member.universityId})
                  </option>
                ))}
              </select>
            </label>
          </HodCascadingFilters>
        ) : (
          <div className="records-filter-grid">
            <label className="field">
              <span>Semester</span>
              <input
                type="text"
                name="semester"
                placeholder="e.g. 5"
                value={filters.semester}
                onChange={handleFilterChange}
              />
            </label>

            <label className="field">
              <span>Division</span>
              <input
                type="text"
                name="division"
                placeholder="e.g. A or ALL"
                value={filters.division}
                onChange={handleFilterChange}
              />
            </label>

            <label className="field">
              <span>Subject Code</span>
              <input
                type="text"
                name="subjectCode"
                placeholder="e.g. CS501"
                value={filters.subjectCode}
                onChange={handleFilterChange}
              />
            </label>

            <label className="field">
              <span>Department</span>
              <input
                type="text"
                name="department"
                placeholder="e.g. CSE"
                value={filters.department}
                onChange={handleFilterChange}
              />
            </label>
          </div>
        )}
      </div>

      <div className="records-summary-grid">
        <div className="kpi-card">
          <div className="kpi-icon kpi-blue">
            <CalendarDays size={20} />
          </div>
          <div>
            <span className="kpi-label">Total Classes Held</span>
            <strong className="kpi-value">{totalClasses}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-icon kpi-green">
            <Percent size={20} />
          </div>
          <div>
            <span className="kpi-label">Average Attendance %</span>
            <strong className="kpi-value">{avgAttendancePct}%</strong>
          </div>
        </div>

        <div className="kpi-card subject-breakdown-card">
          <div className="kpi-icon kpi-indigo">
            <BookOpen size={20} />
          </div>
          <div className="subject-breakdown-body">
            <span className="kpi-label">Subject-Wise Breakdown</span>
            {subjectBreakdown.length === 0 ? (
              <span className="muted-note">No classes recorded yet</span>
            ) : (
              <div className="subject-pills">
                {subjectBreakdown.map((item) => (
                  <span key={item.subjectCode} className="subject-pill">
                    <strong>{item.subjectCode}</strong> • {item.classes} cls (
                    {item.avgPct}%)
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <ClipboardList size={18} />
            <h2>Lecture Sessions ({displayedSessions.length})</h2>
          </div>
        </div>

        {loading && displayedSessions.length === 0 ? (
          <p className="muted-note">Loading attendance records...</p>
        ) : displayedSessions.length === 0 ? (
          <p className="muted-note">
            No lecture sessions match the current filters.
          </p>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Subject Code</th>
                  {isHod && <th>Conducting Professor</th>}
                  <th>Department &amp; Semester</th>
                  <th>Present / Total</th>
                  <th>Attendance %</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayedSessions.map((session) => {
                  const isBusy = loadingDetailId === session._id;
                  const isDeleting = deletingSessionId === session._id;
                  const access = getSessionAccessMeta(session);
                  const isLocked = access.isLocked;
                  const pct = Number(session.attendancePercentage) || 0;
                  const profName =
                    session.faculty?.fullName || session.facultyId || "—";
                  const profId =
                    session.faculty?.universityId || session.facultyId || "";
                  return (
                    <tr
                      key={session._id}
                      className="clickable-row"
                      onClick={() => handleViewDetails(session._id)}
                    >
                      <td>{formatDateTime(session.startedAt)}</td>
                      <td className="mono font-medium">{session.subjectCode}</td>
                      {isHod && (
                        <td>
                          <div className="font-medium">{profName}</div>
                          {profId && (
                            <span className="muted-note mono">{profId}</span>
                          )}
                        </td>
                      )}
                      <td>
                        {session.department} • Sem {session.semester} • Div{" "}
                        {session.division || "ALL"}
                      </td>
                      <td className="mono">
                        {session.presentCount ?? 0} / {session.totalStudents ?? 0}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            pct >= 75 ? "status-present" : "status-absent"
                          }`}
                        >
                          {pct}%
                        </span>
                        {access.mode === "SAME_DAY_UNTIL_6PM" ? (
                          <span className="grace-status-pill ml-half">
                            <Clock size={11} />
                            Open until 6:00 PM ({access.countdown})
                          </span>
                        ) : access.mode === "HOD_APPROVED" ? (
                          <span className="grace-status-pill ml-half">
                            <Unlock size={11} />
                            HOD Unlocked ({access.countdown})
                          </span>
                        ) : isLocked && access.editRequestStatus === "PENDING" ? (
                          <span className="pending-hod-pill ml-half">
                            <Clock size={11} />
                            Pending HOD Approval
                          </span>
                        ) : isLocked ? (
                          <span className="locked-status-pill ml-half">
                            <Lock size={11} />
                            Locked (6:00 PM Cutoff)
                          </span>
                        ) : null}
                      </td>
                      <td
                        className="text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="table-actions-inline">
                          <button
                            type="button"
                            className={`btn btn-sm ${
                              access.mode === "SAME_DAY_UNTIL_6PM" ||
                              access.mode === "HOD_APPROVED"
                                ? "btn-emerald"
                                : "btn-outline"
                            }`}
                            onClick={() => handleViewDetails(session._id)}
                            disabled={isBusy || isDeleting}
                          >
                            <Eye size={14} />
                            {isBusy
                              ? "Loading..."
                              : access.mode === "SAME_DAY_UNTIL_6PM"
                                ? "Edit Today's Attendance (Open until 6:00 PM)"
                                : access.mode === "HOD_APPROVED"
                                  ? "Edit Attendance (HOD Unlocked)"
                                  : "View Attendance"}
                          </button>
                          {isLocked && access.editRequestStatus !== "PENDING" && (
                            <button
                              type="button"
                              className="btn btn-warning btn-sm"
                              onClick={() => {
                                setUnlockModalSession(session);
                                setUnlockReason("");
                              }}
                              disabled={isBusy}
                            >
                              <Unlock size={13} />
                              Request HOD Unlock
                            </button>
                          )}
                          {!isLocked && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteSession(session)}
                              disabled={isBusy || isDeleting}
                            >
                              <Trash2 size={13} />
                              {isDeleting ? "Deleting..." : "Delete Session"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedDetail?.session && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedDetail(null)}
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2 className="modal-title">
                  {selectedDetail.session.subjectCode} •{" "}
                  {selectedDetail.session.classroom} •{" "}
                  {selectedDetail.session.department} • Sem{" "}
                  {selectedDetail.session.semester} • Div{" "}
                  {selectedDetail.session.division || "ALL"}
                </h2>
                <p className="subtitle">
                  {formatDateTime(selectedDetail.session.startedAt)}
                  {selectedDetail.session.faculty?.fullName
                    ? ` • Prof. ${selectedDetail.session.faculty.fullName} (${selectedDetail.session.faculty.universityId})`
                    : ""}
                  {" • "}
                  {selectedDetail.summary?.presentCount ?? 0} /{" "}
                  {selectedDetail.summary?.totalStudents ?? 0} Present (
                  {selectedDetail.summary?.attendancePercentage ?? 0}%)
                </p>
              </div>

              {(() => {
                const detailAccess = getSessionAccessMeta(selectedDetail.session);
                return (
                  <div className="flex-row wrap-row">
                    {detailAccess.mode === "SAME_DAY_UNTIL_6PM" ? (
                      <span className="grace-status-pill">
                        <Clock size={12} />
                        Open until 6:00 PM ({detailAccess.countdown} left)
                      </span>
                    ) : detailAccess.mode === "HOD_APPROVED" ? (
                      <span className="grace-status-pill">
                        <Unlock size={12} />
                        HOD Unlocked ({detailAccess.countdown} left)
                      </span>
                    ) : detailAccess.isLocked ? (
                      <span className="locked-status-pill">
                        <Lock size={12} />
                        {detailAccess.editRequestStatus === "PENDING"
                          ? "Pending HOD Approval"
                          : "Locked (6:00 PM Cutoff)"}
                      </span>
                    ) : null}
                    {detailAccess.isLocked &&
                      detailAccess.editRequestStatus !== "PENDING" && (
                        <button
                          type="button"
                          className="btn btn-warning btn-sm"
                          onClick={() => {
                            setUnlockModalSession(selectedDetail.session);
                            setUnlockReason("");
                          }}
                        >
                          <Unlock size={13} />
                          Request HOD Unlock
                        </button>
                      )}
                    <a
                      href={getSessionExportUrl(selectedDetail.session._id)}
                      download={buildCsvFilename(selectedDetail.session)}
                      className="btn btn-primary btn-sm"
                    >
                      <Download size={14} />
                      Export Class CSV
                    </a>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setSelectedDetail(null)}
                    >
                      <X size={14} />
                      Close
                    </button>
                  </div>
                );
              })()}
            </div>

            <div className="modal-body">
              {(() => {
                const detailAccess = getSessionAccessMeta(selectedDetail.session);
                return (
                  <>
                    {detailAccess.mode === "SAME_DAY_UNTIL_6PM" && (
                      <div className="alert alert-success mb-1">
                        <Clock size={16} />
                        <span>
                          <strong>Same-Day Attendance Editing Open Until 6:00 PM:</strong> You can edit or toggle today&apos;s student attendance for the next{" "}
                          <strong className="mono">{detailAccess.countdown}</strong> until 6:00 PM.
                        </span>
                      </div>
                    )}

                    {detailAccess.mode === "HOD_APPROVED" && (
                      <div className="alert alert-success mb-1">
                        <Unlock size={16} />
                        <span>
                          <strong>HOD Temporary Unlock Active:</strong> Editing is unlocked for{" "}
                          <strong className="mono">{detailAccess.countdown}</strong>.
                        </span>
                      </div>
                    )}

                    {detailAccess.isLocked && (
                      <div className="alert alert-warning mb-1">
                        <Lock size={16} />
                        <span>
                          <strong>Daily 6:00 PM Attendance Cutoff Reached:</strong> Attendance for today locked at 6:00 PM. Request HOD approval to unlock editing for 1 hour.
                        </span>
                      </div>
                    )}

                    {modalError && (
                      <div className="alert alert-error mb-1">
                        <AlertCircle size={16} />
                        <span>{modalError}</span>
                      </div>
                    )}

                    {modalBanner && (
                      <div className="alert alert-success mb-1">
                        <CheckCircle2 size={16} />
                        <span>{modalBanner}</span>
                      </div>
                    )}

                    <AttendanceTable
                      roster={selectedDetail.roster || []}
                      onToggle={handleModalToggle}
                      togglingId={togglingId}
                      onResendEmail={handleModalResendEmail}
                      resendingId={resendingId}
                      onDeleteRecord={handleModalDeleteRecord}
                      deletingRecordId={deletingRecordId}
                      enrolledStudents={enrolledStudents}
                      onGrantAttendance={handleModalGrantAttendance}
                      granting={granting}
                      readOnly={detailAccess.isLocked}
                    />
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {unlockModalSession && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Request HOD Attendance Unlock"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUnlockModalSession(null);
          }}
        >
          <div className="modal-card modal-card-confirm">
            <div className="modal-header space-between tt-modal-header">
              <div className="tt-modal-title-group">
                <h2 className="modal-title flex-row">
                  <Unlock size={17} />
                  Request HOD Unlock
                </h2>
                <p className="tt-modal-subtitle">
                  {unlockModalSession.subjectCode} • Sem {unlockModalSession.semester} Div{" "}
                  {unlockModalSession.division || "ALL"} •{" "}
                  {formatDateTime(unlockModalSession.startedAt)}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setUnlockModalSession(null)}
                aria-label="Close unlock request modal"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleRequestUnlockSubmit} className="modal-body tt-modal-body">
              <div className="tt-field">
                <label htmlFor="unlock-reason">Reason for Late Attendance Correction</label>
                <textarea
                  id="unlock-reason"
                  rows={3}
                  placeholder="e.g. Student CSE405 attended lab late due to medical dispensary visit..."
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  required
                />
              </div>

              <div className="tt-modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setUnlockModalSession(null)}
                  disabled={submittingUnlock}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submittingUnlock || !unlockReason.trim()}
                >
                  <Send size={14} />
                  {submittingUnlock ? "Submitting..." : "Send Request to HOD"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
