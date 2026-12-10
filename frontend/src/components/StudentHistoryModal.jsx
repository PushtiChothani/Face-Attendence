import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw, X } from "lucide-react";
import { getStudentAttendanceHistory, toggleAttendance } from "../api/client";

function formatDateTime(isoString) {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Modal displaying a student's complete session attendance history with one-click status overrides.
 */
export default function StudentHistoryModal({
  student,
  semester = "",
  division = "",
  subjectCode = "",
  onClose,
  onAttendanceChanged,
}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [togglingId, setTogglingId] = useState(null);

  const loadHistory = useCallback(async () => {
    if (!student?.studentId) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const params = {};
      if (semester || student.semester) {
        params.semester = semester || student.semester;
      }
      if (division || student.division) {
        params.division = division || student.division;
      }
      if (subjectCode || student.subjectCode) {
        params.subjectCode = subjectCode || student.subjectCode;
      }
      const data = await getStudentAttendanceHistory(student.studentId, params);
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err.message ||
          "Failed to load student attendance history."
      );
    } finally {
      setLoading(false);
    }
  }, [
    student?.studentId,
    student?.semester,
    student?.division,
    student?.subjectCode,
    semester,
    division,
    subjectCode,
  ]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleToggle = async (rec) => {
    const nextStatus = rec.status === "PRESENT" ? "ABSENT" : "PRESENT";
    setTogglingId(rec.recordId);
    setErrorMsg("");
    try {
      const data = await toggleAttendance(rec.recordId, nextStatus);
      const updated = data?.record;
      setRecords((prev) =>
        prev.map((item) =>
          item.recordId === rec.recordId
            ? {
                ...item,
                status: updated?.status || nextStatus,
                markedBy: updated?.markedBy || "FACULTY_OVERRIDE",
                absentEmailSent:
                  updated?.absentEmailSent ?? item.absentEmailSent,
              }
            : item
        )
      );
      onAttendanceChanged?.();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err.message ||
          "Failed to update attendance status."
      );
    } finally {
      setTogglingId(null);
    }
  };

  if (!student) return null;

  const presentCount = records.filter((r) => r.status === "PRESENT").length;
  const totalCount = records.length;
  const livePct =
    totalCount > 0 ? Math.round((presentCount / totalCount) * 1000) / 10 : 0;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h3 className="modal-title">
              Edit Attendance — {student.name} ({student.studentId})
            </h3>
            <p className="muted-note">
              {student.department || "—"} • Sem {student.semester || "—"} •{" "}
              {presentCount} / {totalCount} Present ({livePct}%)
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={15} />
            Close
          </button>
        </div>

        <div className="modal-body">
          {errorMsg && (
            <div className="alert alert-error mb-1">
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {loading ? (
            <p className="muted-note">Loading attendance history...</p>
          ) : records.length === 0 ? (
            <p className="empty-state">
              No session attendance records found for this student.
            </p>
          ) : (
            <div className="table-wrapper">
              <table className="attendance-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Subject Code</th>
                    <th>Classroom</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((rec) => {
                    const isPresent = rec.status === "PRESENT";
                    const isBusy = togglingId === rec.recordId;
                    return (
                      <tr key={rec.recordId}>
                        <td>{formatDateTime(rec.startedAt)}</td>
                        <td className="mono font-medium">
                          {rec.subjectCode || "—"}
                        </td>
                        <td>{rec.classroom || "—"}</td>
                        <td>
                          <span
                            className={`status-badge ${
                              isPresent ? "status-present" : "status-absent"
                            }`}
                          >
                            {rec.status}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`source-tag ${
                              rec.markedBy === "FACULTY_OVERRIDE"
                                ? "source-override"
                                : "source-system"
                            }`}
                          >
                            {rec.markedBy === "FACULTY_OVERRIDE"
                              ? "Faculty Override"
                              : "System"}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleToggle(rec)}
                            disabled={isBusy}
                          >
                            <RefreshCw
                              size={13}
                              className={isBusy ? "spin" : ""}
                            />
                            {isBusy
                              ? "Saving..."
                              : isPresent
                                ? "Mark Absent"
                                : "Mark Present"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
