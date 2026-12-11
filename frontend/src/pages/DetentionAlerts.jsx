import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Mail,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  deleteStudent,
  dispatchDailyAlerts,
  getAlertSettings,
  getAttendanceShortage,
  sendDetentionWarning,
} from "../api/client";
import StudentHistoryModal from "../components/StudentHistoryModal";

export default function DetentionAlerts({
  faculty,
  activeSubject,
  onShortageCountChange,
}) {
  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "ALL";
  const activeSubjectCode = activeSubject?.subjectCode || "";

  const [shortageData, setShortageData] = useState({
    threshold: 75,
    completedSessionsCount: 0,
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
      const params = {};
      if (activeDepartment) params.department = activeDepartment;
      if (activeSemester) params.semester = activeSemester;
      if (activeDivision) params.division = activeDivision;
      if (activeSubjectCode) params.subjectCode = activeSubjectCode;
      const data = await getAttendanceShortage(params);
      const count = data.count ?? 0;
      setShortageData({
        threshold: data.threshold ?? 75,
        completedSessionsCount: data.completedSessionsCount ?? 0,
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
      const data = await sendDetentionWarning({
        studentId: student.studentId,
        department: student.department || activeDepartment,
        semester: student.semester || activeSemester,
        division: student.division || activeDivision,
        subjectCode: student.subjectCode || activeSubjectCode,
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
      const data = await sendDetentionWarning({
        sendAll: true,
        department: activeDepartment,
        semester: activeSemester,
        division: activeDivision,
        subjectCode: activeSubjectCode,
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
        data.message ||
          `Sent ${data.sentCount || 0} low-attendance warning email(s).`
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
        subjectCode: student.subjectCode || activeSubjectCode,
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

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <span className="eyebrow-pill">Compliance &amp; Automated Alerts</span>
          <h1>Detention &amp; Low Attendance (&lt;75%)</h1>
          <p className="subtitle">
            Monitor students falling below the {shortageData.threshold}% attendance requirement across{" "}
            {shortageData.completedSessionsCount} completed session
            {shortageData.completedSessionsCount === 1 ? "" : "s"}
            {activeSubjectCode ? ` for ${activeSubjectCode}` : ""}.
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
            disabled={
              warningAll || loading || shortageData.students.length === 0
            }
          >
            {warningAll ? (
              <RefreshCw size={15} className="spin" />
            ) : (
              <Mail size={15} />
            )}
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
        <div className="card-header space-between">
          <div className="flex-row">
            <ShieldAlert size={18} />
            <h2>At-Risk Students ({shortageData.count})</h2>
          </div>
          <span className="hint-pill">
            Threshold: &lt; {shortageData.threshold}%
          </span>
        </div>

        {loading && shortageData.students.length === 0 ? (
          <p className="muted-note">Calculating attendance compliance...</p>
        ) : shortageData.students.length === 0 ? (
          <div className="empty-state">
            <p>
              All enrolled students in the active workspace currently meet or exceed{" "}
              {shortageData.threshold}% attendance.
            </p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student</th>
                  <th>Dept / Sem</th>
                  <th>Attended</th>
                  <th>Attendance %</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shortageData.students.map((student) => {
                  const isSending = warningStudentId === student.studentId;
                  const isSent = warnedStudentIds.has(student.studentId);
                  const rowDisabled =
                    deletingStudentId === student.studentId ||
                    isSending ||
                    warningAll;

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

  return (
                    <tr key={student.studentId}>
                      <td className="mono">{student.studentId}</td>
                      <td className="font-medium">{student.name}</td>
                      <td>
                        {student.department || "—"} / Sem {student.semester || "—"}
                      </td>
                      <td className="mono">
                        {student.presentSessions} / {student.totalSessions}
                      </td>
                      <td>
                        <span className="status-badge status-absent">
                          <AlertTriangle size={12} />
                          {student.attendancePercentage}%
                        </span>
                      </td>
                      <td className="text-right">
                        <div className="table-actions-inline">
                          <button
                            type="button"
                            className={`btn btn-sm ${
                              isSent ? "btn-sent" : "btn-warning"
                            }`}
                            onClick={() => handleWarnSingle(student)}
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
                                : "Detention Warning"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => setEditingStudent(student)}
                            disabled={deletingStudentId === student.studentId}
                          >
                            <Edit3 size={13} />
                            Edit Attendance
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteStudent(student)}
                            disabled={deletingStudentId === student.studentId}
                          >
                            <Trash2 size={13} />
                            {deletingStudentId === student.studentId
                              ? "Deleting..."
                              : "Delete"}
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

      {editingStudent && (
        <StudentHistoryModal
          student={editingStudent}
          semester={editingStudent.semester || activeSemester}
          division={editingStudent.division || activeDivision}
          subjectCode={editingStudent.subjectCode || activeSubjectCode}
          onClose={() => setEditingStudent(null)}
          onAttendanceChanged={fetchShortage}
        />
      )}
    </div>
  );
}
