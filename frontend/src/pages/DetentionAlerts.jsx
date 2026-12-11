import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Eye,
  Layers,
  Mail,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  deleteStudent,
  dispatchDailyAlerts,
  getAlertSettings,
  getDetentionStudents,
  sendDetentionWarning,
} from "../api/client";
import StudentHistoryModal from "../components/StudentHistoryModal";
import StudentProfileModal from "../components/StudentProfileModal";

export default function DetentionAlerts({
  faculty,
  activeSubject,
  onShortageCountChange,
}) {
  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "ALL";
  const activeSubjectCode = activeSubject?.subjectCode || "";
  const isHod = String(faculty?.role || "").toUpperCase() === "HOD";

  const [scope, setScope] = useState(activeSubjectCode && !isHod ? "subject" : "all");
  const [semesterFilter, setSemesterFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("ALL"); // ALL | DETAINED_RISK | LOW_ATTENDANCE
  const [shortageData, setShortageData] = useState({
    threshold: 75,
    detainedThreshold: 65,
    completedSessionsCount: 0,
    detainedRiskCount: 0,
    warningCount: 0,
    count: 0,
    students: [],
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");
  const [warningStudentId, setWarningStudentId] = useState(null);
  const [warningAll, setWarningAll] = useState(false);
  const [warnedStudentIds, setWarnedStudentIds] = useState(() => new Set());
  const [editingStudent, setEditingStudent] = useState(null);
  const [profileStudent, setProfileStudent] = useState(null);
  const [deletingStudentId, setDeletingStudentId] = useState(null);
  const [dispatchingDaily, setDispatchingDaily] = useState(false);
  const [forceOverrideDaily, setForceOverrideDaily] = useState(false);
  const [alertSchedule, setAlertSchedule] = useState({
    dispatchTime: "17:30",
    enabled: true,
    lastAutoDispatchDate: "",
  });

  useEffect(() => {
    getAlertSettings()
      .then((data) => {
        setAlertSchedule({
          dispatchTime: data?.dispatchTime || "17:30",
          enabled: data?.enabled !== false,
          lastAutoDispatchDate: data?.lastAutoDispatchDate || "",
        });
      })
      .catch(() => {});
  }, []);

  const fetchShortage = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const effectiveScope = scope === "subject" && !activeSubjectCode ? "all" : scope;
      const params = { scope: effectiveScope };
      if (activeDepartment) params.department = activeDepartment;

      if (effectiveScope === "subject") {
        if (activeSemester) params.semester = activeSemester;
        if (activeDivision) params.division = activeDivision;
        if (activeSubjectCode) params.subjectCode = activeSubjectCode;
      } else if (semesterFilter) {
        params.semester = semesterFilter;
      }

      const data = await getDetentionStudents(params);
      const count = data.count ?? 0;
      setShortageData({
        threshold: data.threshold ?? 75,
        detainedThreshold: data.detainedThreshold ?? 65,
        completedSessionsCount: data.completedSessionsCount ?? 0,
        detainedRiskCount: data.detainedRiskCount ?? 0,
        warningCount: data.warningCount ?? 0,
        count,
        students: Array.isArray(data.students) ? data.students : [],
      });
      onShortageCountChange?.(count);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to load low-attendance detention analytics."
      );
    } finally {
      setLoading(false);
    }
  }, [
    scope,
    semesterFilter,
    activeDepartment,
    activeSemester,
    activeDivision,
    activeSubjectCode,
    onShortageCountChange,
  ]);

  useEffect(() => {
    setWarnedStudentIds(new Set());
    fetchShortage();
  }, [fetchShortage]);

  async function handleWarnSingle(student) {
    setWarningStudentId(student.studentId);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const effectiveScope = scope === "subject" && !activeSubjectCode ? "all" : scope;
      const data = await sendDetentionWarning({
        studentId: student.studentId,
        scope: effectiveScope,
        department: student.department || activeDepartment,
        semester: student.semester || activeSemester,
        division: student.division || activeDivision,
        subjectCode:
          effectiveScope === "subject"
            ? student.subjectCode || activeSubjectCode
            : undefined,
      });
      setWarnedStudentIds((prev) => {
        const next = new Set(prev);
        next.add(student.studentId);
        return next;
      });
      setBannerMsg(
        data.message || `Detention warning email sent to ${student.name} & parent`
      );
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send detention warning email."
      );
    } finally {
      setWarningStudentId(null);
    }
  }

  async function handleWarnAll() {
    setWarningAll(true);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const effectiveScope = scope === "subject" && !activeSubjectCode ? "all" : scope;
      const data = await sendDetentionWarning({
        sendAll: true,
        scope: effectiveScope,
        department: activeDepartment,
        semester: effectiveScope === "subject" ? activeSemester : semesterFilter || undefined,
        division: effectiveScope === "subject" ? activeDivision : undefined,
        subjectCode: effectiveScope === "subject" ? activeSubjectCode : undefined,
      });
      const sentIds = Array.isArray(data.results)
        ? data.results.filter((r) => r.sent).map((r) => r.studentId)
        : [];
      setWarnedStudentIds((prev) => {
        const next = new Set(prev);
        sentIds.forEach((id) => next.add(id));
        return next;
      });
      setBannerMsg(
        data.message || `Sent ${data.sentCount || 0} low-attendance warning email(s).`
      );
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to dispatch bulk detention warning emails."
      );
    } finally {
      setWarningAll(false);
    }
  }

  async function handleDeleteStudent(student) {
    const confirmed = window.confirm(
      `Delete ${student.name} (${student.studentId}) from Semester ${
        student.semester || activeSemester
      }? This removes the student from the database and clears all their attendance records.`
    );
    if (!confirmed) return;

    setDeletingStudentId(student.studentId);
    setErrorMsg("");
    try {
      await deleteStudent(student.studentId, {
        department: student.department || activeDepartment,
        semester: student.semester || activeSemester,
      });
      setBannerMsg(`Removed ${student.name} (${student.studentId}) from registry.`);
      await fetchShortage();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Failed to delete student."
      );
    } finally {
      setDeletingStudentId(null);
    }
  }

  async function handleDispatchDailyConsolidated() {
    const confirmText = forceOverrideDaily
      ? "Bypass today's once-per-day lock and send consolidated absentee summary emails for all completed sessions today?"
      : "Dispatch today's consolidated daily absentee summary email to parents of students absent in completed sessions? (Students already notified today will be skipped.)";
    if (!window.confirm(confirmText)) return;

    setDispatchingDaily(true);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const data = await dispatchDailyAlerts({
        forceOverride: forceOverrideDaily,
      });
      setBannerMsg(
        data?.message ||
          `Consolidated daily digest completed: ${data?.sentCount ?? 0} sent, ${
            data?.skippedAlreadySentCount ?? 0
          } skipped.`
      );
      if (data?.failedCount > 0) {
        const firstFail = (data.results || []).find((r) => !r.sent && !r.skipped);
        if (firstFail?.reason) {
          setErrorMsg(
            `${data.failedCount} email(s) could not be delivered: ${firstFail.reason}`
          );
        }
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to dispatch today's consolidated alerts."
      );
    } finally {
      setDispatchingDaily(false);
    }
  }

  const visibleStudents = shortageData.students.filter((s) => {
    if (riskFilter === "ALL") return true;
    return s.riskLevel === riskFilter;
  });

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <span className="eyebrow-pill">Compliance &amp; Automated Alerts</span>
          <h1>Detention &amp; Low Attendance (&lt;75%)</h1>
          <p className="subtitle">
            Monitor students below {shortageData.threshold}% (Warning) and{" "}
            {shortageData.detainedThreshold}% (Detained Risk) across{" "}
            {shortageData.completedSessionsCount} completed session
            {shortageData.completedSessionsCount === 1 ? "" : "s"}
            {scope === "subject" && activeSubjectCode
              ? ` in ${activeSubjectCode}`
              : ` across ${activeDepartment || "Department"}`}
            .
          </p>
        </div>

        <div className="header-actions flex-row">
          <button
            type="button"
            className="btn btn-outline"
            onClick={fetchShortage}
            disabled={loading || warningAll}
          >
            <RefreshCw size={15} className={loading ? "spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-warning"
            onClick={handleWarnAll}
            disabled={warningAll || loading || shortageData.students.length === 0}
          >
            {warningAll ? <RefreshCw size={15} className="spin" /> : <Mail size={15} />}
            {warningAll
              ? "Sending Warnings..."
              : `Warn All Below 75% (${shortageData.count})`}
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <Mail size={18} />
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

      <div className="kpi-grid kpi-grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Total Below 75%</span>
          <strong className="kpi-value">{shortageData.count}</strong>
          <span className="kpi-sub">
            Across {shortageData.completedSessionsCount} completed lectures
          </span>
        </div>
        <div className="kpi-card kpi-danger">
          <span className="kpi-label">Detained Risk (&lt;65%)</span>
          <strong className="kpi-value">{shortageData.detainedRiskCount}</strong>
          <span className="kpi-sub">Critical examination eligibility risk</span>
        </div>
        <div className="kpi-card kpi-warning">
          <span className="kpi-label">Low Attendance Warning (65%–74.9%)</span>
          <strong className="kpi-value">{shortageData.warningCount}</strong>
          <span className="kpi-sub">Parent &amp; student notice advised</span>
        </div>
      </div>

      <div className="card daily-digest-card">
        <div className="card-header space-between">
          <div>
            <h2 className="flex-row">
              <CalendarClock size={18} />
              End-of-Day Consolidated Parent Digest
            </h2>
            <p className="muted-note">
              {alertSchedule.enabled
                ? `Automated daily dispatch is ON — runs once daily after ${alertSchedule.dispatchTime} with strict once-per-day deduplication per student.`
                : "Automated daily dispatch is currently OFF (configurable in Institution Settings)."}
            </p>
          </div>

          <div className="digest-actions">
            <label className="digest-override-check">
              <input
                type="checkbox"
                checked={forceOverrideDaily}
                onChange={(e) => setForceOverrideDaily(e.target.checked)}
                disabled={dispatchingDaily}
              />
              <span>Override once-per-day lock</span>
            </label>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleDispatchDailyConsolidated}
              disabled={dispatchingDaily}
            >
              {dispatchingDaily ? (
                <RefreshCw size={15} className="spin" />
              ) : (
                <Send size={15} />
              )}
              {dispatchingDaily
                ? "Dispatching Digest..."
                : "Dispatch Today's Consolidated Alerts Now"}
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header space-between wrap-row">
          <div className="flex-row">
            <ShieldAlert size={18} />
            <h2>At-Risk Students ({visibleStudents.length})</h2>
          </div>

          <div className="filter-controls-inline">
            <div className="segmented-tabs">
              <button
                type="button"
                className={`seg-tab ${scope === "subject" ? "active" : ""}`}
                onClick={() => setScope("subject")}
                disabled={!activeSubjectCode}
                title={
                  activeSubjectCode
                    ? `Filter to ${activeSubjectCode}`
                    : "Select an active subject from the sidebar to scope to one subject"
                }
              >
                Current Subject {activeSubjectCode ? `(${activeSubjectCode})` : ""}
              </button>
              <button
                type="button"
                className={`seg-tab ${scope === "all" ? "active" : ""}`}
                onClick={() => setScope("all")}
              >
                <Layers size={13} />
                All Subjects &amp; Semesters
              </button>
            </div>

            {scope === "all" && (
              <select
                className="compact-select"
                value={semesterFilter}
                onChange={(e) => setSemesterFilter(e.target.value)}
                aria-label="Filter by semester"
              >
                <option value="">All Semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            )}

            <select
              className="compact-select"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              aria-label="Filter by risk level"
            >
              <option value="ALL">All Risk Levels</option>
              <option value="DETAINED_RISK">Detained Risk (&lt;65%)</option>
              <option value="LOW_ATTENDANCE">Low Attendance (65%–74.9%)</option>
            </select>
          </div>
        </div>

        {loading && shortageData.students.length === 0 ? (
          <p className="muted-note">Calculating attendance compliance...</p>
        ) : visibleStudents.length === 0 ? (
          <div className="empty-state">
            <p>
              No students match the selected risk filter in this{" "}
              {scope === "subject" ? "subject workspace" : "department scope"}.
            </p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student &amp; Guardian</th>
                  <th>Dept / Sem</th>
                  <th>Subject Breakdown</th>
                  <th>Attended</th>
                  <th>Status &amp; %</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleStudents.map((student) => {
                  const isSending = warningStudentId === student.studentId;
                  const isSent = warnedStudentIds.has(student.studentId);
                  const isDetained = student.riskLevel === "DETAINED_RISK";
                  const rowDisabled =
                    deletingStudentId === student.studentId ||
                    isSending ||
                    warningAll;

                  return (
                    <tr
                      key={`${student.department}-${student.semester}-${student.studentId}`}
                      className="clickable-row"
                      onClick={() => setProfileStudent(student)}
                      title="Click to inspect 360° student profile & subject breakdown"
                    >
                      <td className="mono">{student.studentId}</td>
                      <td>
                        <div className="font-medium">{student.name}</div>
                        <div className="muted-subline">
                          <Mail size={11} /> {student.parentEmail || "No parent email"}
                        </div>
                        {student.parentPhone ? (
                          <div className="muted-subline">
                            <Phone size={11} /> {student.parentPhone}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {student.department || "—"} / Sem {student.semester || "—"}
                        {student.division && student.division !== "ALL"
                          ? ` (${student.division})`
                          : ""}
                      </td>
                      <td>
                        <div className="subject-chip-list">
                          {(student.subjectBreakdown || []).slice(0, 4).map((sub) => (
                            <span
                              key={sub.subjectCode}
                              className={`mini-subject-chip ${
                                sub.percentage < 65
                                  ? "chip-danger"
                                  : sub.percentage < 75
                                    ? "chip-warning"
                                    : "chip-safe"
                              }`}
                              title={`${sub.subjectCode}${sub.subjectName ? ` (${sub.subjectName})` : ""}: ${sub.attended}/${sub.total}`}
                            >
                              {sub.subjectCode}: {sub.percentage}%
                            </span>
                          ))}
                          {(student.subjectBreakdown || []).length > 4 && (
                            <span className="mini-subject-chip chip-muted">
                              +{student.subjectBreakdown.length - 4} more
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="mono">
                        {student.presentSessions} / {student.totalSessions}
                      </td>
                      <td>
                        <div className="risk-cell-stack">
                          <span
                            className={`risk-pill ${
                              isDetained ? "badge-danger" : "badge-warning"
                            }`}
                          >
                            {isDetained ? (
                              <ShieldAlert size={12} />
                            ) : (
                              <AlertTriangle size={12} />
                            )}
                            {student.attendancePercentage}% ·{" "}
                            {isDetained ? "Detained Risk" : "Low Attendance"}
                          </span>
                        </div>
                      </td>
                      <td className="text-right">
                        <div className="table-actions-inline">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setProfileStudent(student);
                            }}
                          >
                            <Eye size={13} />
                            View Profile &amp; Subjects
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${
                              isSent ? "btn-sent" : "btn-warning"
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleWarnSingle(student);
                            }}
                            disabled={rowDisabled}
                          >
                            {isSending ? (
                              <RefreshCw size={13} className="spin" />
                            ) : isSent ? (
                              <CheckCircle2 size={13} />
                            ) : (
                              <Mail size={13} />
                            )}
                            {isSending
                              ? "Sending..."
                              : isSent
                                ? "Warning Sent"
                                : "Warn"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingStudent(student);
                            }}
                            disabled={deletingStudentId === student.studentId}
                          >
                            <Edit3 size={13} />
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteStudent(student);
                            }}
                            disabled={deletingStudentId === student.studentId}
                          >
                            <Trash2 size={13} />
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

      {profileStudent && (
        <StudentProfileModal
          studentId={profileStudent.studentId}
          department={profileStudent.department || activeDepartment}
          semester={profileStudent.semester || activeSemester}
          studentPreview={profileStudent}
          onClose={() => setProfileStudent(null)}
        />
      )}

      {editingStudent && (
        <StudentHistoryModal
          student={editingStudent}
          semester={editingStudent.semester || activeSemester}
          division={editingStudent.division || activeDivision}
          subjectCode={
            scope === "subject"
              ? editingStudent.subjectCode || activeSubjectCode
              : ""
          }
          onClose={() => setEditingStudent(null)}
          onAttendanceChanged={fetchShortage}
        />
      )}
    </div>
  );
}
