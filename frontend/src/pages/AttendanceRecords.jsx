import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Download,
  Eye,
  Filter,
  Percent,
  RefreshCw,
  RotateCcw,
  Trash2,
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
  resendAttendanceEmail,
  toggleAttendance,
} from "../api/client";
import AttendanceTable from "../components/AttendanceTable";

function formatDateTime(value) {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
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
  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "";
  const activeSubjectCode = activeSubject?.subjectCode || "";

  const [filters, setFilters] = useState(() =>
    isHod
      ? {
          semester: "",
          division: "",
          subjectCode: "",
          classroom: "",
          department: "",
          facultyId: "",
        }
      : {
          semester: activeSemester,
          division: activeDivision,
          subjectCode: activeSubjectCode,
          classroom: "",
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
      if (activeFilters.classroom.trim()) {
        params.classroom = activeFilters.classroom.trim();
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
  }, [filters, fetchSessions]);

  function handleFilterChange(e) {
    const { name, value } = e.target;
    setFilters((prev) => ({ ...prev, [name]: value }));
  }

  function handleClearFilters() {
    setFilters({
      semester: "",
      division: "",
      subjectCode: "",
      classroom: "",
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

  const totalClasses = sessions.length;
  const avgAttendancePct = useMemo(() => {
    if (sessions.length === 0) return 0;
    const sum = sessions.reduce(
      (acc, s) => acc + (Number(s.attendancePercentage) || 0),
      0
    );
    return Number((sum / sessions.length).toFixed(1));
  }, [sessions]);

  const subjectBreakdown = useMemo(() => {
    const map = new Map();
    for (const s of sessions) {
      const key = s.subjectCode || "UNKNOWN";
      const entry = map.get(key) || { subjectCode: key, classes: 0, pctSum: 0 };
      entry.classes += 1;
      entry.pctSum += Number(s.attendancePercentage) || 0;
      map.set(key, entry);
    }
    return Array.from(map.values()).map((entry) => ({
      subjectCode: entry.subjectCode,
      classes: entry.classes,
      avgPct: Number((entry.pctSum / entry.classes).toFixed(1)),
    }));
  }, [sessions]);

  const hasActiveFilter = Boolean(
    filters.semester.trim() ||
      filters.division.trim() ||
      filters.subjectCode.trim() ||
      filters.classroom.trim() ||
      filters.department.trim() ||
      filters.facultyId?.trim()
  );

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          {isHod && (
            <span className="eyebrow-pill">
              Department-Wide HOD Class Records ({faculty?.department})
            </span>
          )}
          <h1>Attendance Records</h1>
          <p className="subtitle">
            {isHod
              ? `Unrestricted view of every lecture session conducted across ${
                  faculty?.department || "your"
                } department — click any row to inspect or export the full roster.`
              : "Browse subject-wise, semester-wise, and classroom-wise lecture attendance history and export individual class sheets."}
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
            <span>Classroom</span>
            <input
              type="text"
              name="classroom"
              placeholder="e.g. LH-302"
              value={filters.classroom}
              onChange={handleFilterChange}
            />
          </label>

          {!isHod && (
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
          )}

          {isHod && (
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
          )}
        </div>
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
            <h2>Lecture Sessions ({sessions.length})</h2>
          </div>
        </div>

        {loading && sessions.length === 0 ? (
          <p className="muted-note">Loading attendance records...</p>
        ) : sessions.length === 0 ? (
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
                  <th>Classroom Name</th>
                  <th>Department &amp; Semester</th>
                  <th>Present / Total</th>
                  <th>Attendance %</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((session) => {
                  const isBusy = loadingDetailId === session._id;
                  const isDeleting = deletingSessionId === session._id;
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
                      <td>{session.classroom}</td>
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
                      </td>
                      <td
                        className="text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="table-actions-inline">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleViewDetails(session._id)}
                            disabled={isBusy || isDeleting}
                          >
                            <Eye size={14} />
                            {isBusy ? "Loading..." : "View Attendance"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteSession(session)}
                            disabled={isBusy || isDeleting}
                          >
                            <Trash2 size={13} />
                            {isDeleting ? "Deleting..." : "Delete Session"}
                          </button>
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

              <div className="flex-row">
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
            </div>

            <div className="modal-body">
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
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
