import React, { useMemo, useState } from "react";
import { Lock, RefreshCw, ShieldAlert, Cpu, Trash2, UserPlus } from "lucide-react";
import StudentAvatar from "./StudentAvatar";

const VOTE_STEPS = [1, 2, 3];

/**
 * Displays the session attendance roster with 3-frame temporal voting progress and manual overrides.
 */
export default function AttendanceTable({
  roster = [],
  onToggle,
  togglingId = null,
  onResendEmail,
  resendingId = null,
  onDeleteRecord,
  deletingRecordId = null,
  enrolledStudents = [],
  onGrantAttendance,
  granting = false,
  readOnly = false,
}) {
  const [selectedStudentId, setSelectedStudentId] = useState("");

  const rosterIds = useMemo(
    () => new Set(roster.map((item) => item.studentId)),
    [roster]
  );

  const selectableStudents = useMemo(() => {
    if (!Array.isArray(enrolledStudents)) return [];
    return [...enrolledStudents].sort((a, b) => {
      const aIn = rosterIds.has(a.studentId) ? 1 : 0;
      const bIn = rosterIds.has(b.studentId) ? 1 : 0;
      if (aIn !== bIn) return aIn - bIn;
      return String(a.studentId).localeCompare(String(b.studentId));
    });
  }, [enrolledStudents, rosterIds]);

  const handleGrantSubmit = async (e) => {
    e.preventDefault();
    if (!selectedStudentId || !onGrantAttendance) return;
    await onGrantAttendance(selectedStudentId);
    setSelectedStudentId("");
  };

  const giveAttendanceBar = !readOnly && onGrantAttendance ? (
    <form className="give-attendance-bar" onSubmit={handleGrantSubmit}>
      <div className="give-attendance-field">
        <label htmlFor="grant-student-select" className="give-attendance-label">
          <UserPlus size={14} />
          <span>Give Attendance</span>
        </label>
        <select
          id="grant-student-select"
          value={selectedStudentId}
          onChange={(e) => setSelectedStudentId(e.target.value)}
          disabled={granting || selectableStudents.length === 0}
        >
          <option value="">
            {selectableStudents.length === 0
              ? "No enrolled students found"
              : "Select enrolled student..."}
          </option>
          {selectableStudents.map((student) => (
            <option key={student.studentId} value={student.studentId}>
              {student.studentId} — {student.name}
              {rosterIds.has(student.studentId) ? " (In roster)" : " (Add to session)"}
            </option>
          ))}
        </select>
      </div>
      <button
        type="submit"
        className="btn btn-primary btn-sm"
        disabled={granting || !selectedStudentId}
      >
        <UserPlus size={14} />
        {granting ? "Granting..." : "+ Give Attendance"}
      </button>
    </form>
  ) : null;

  if (!roster.length) {
    return (
      <div className="roster-stack">
        {giveAttendanceBar}
        <div className="empty-state">
          <p>
            No attendance records in this session yet. Enroll students for the
            matching department and semester, or use Give Attendance above.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="roster-stack">
      {giveAttendanceBar}
      <div className="table-wrapper">
      <table className="attendance-table">
        <thead>
          <tr>
            <th>Roll No</th>
            <th>Name</th>
            <th>Temporal Votes</th>
            <th>Confidence</th>
            <th>Status</th>
            <th>Marked By</th>
            <th className="text-right">Manual Action</th>
          </tr>
        </thead>
        <tbody>
          {roster.map((record) => {
            const frames = Number(record.framesMatched) || 0;
            const cappedFrames = Math.min(frames, 3);
            const confidencePct =
              record.confidence > 0
                ? `${(Number(record.confidence) * 100).toFixed(1)}%`
                : "—";
            const isPresent = record.status === "PRESENT";
            const isOverride = record.markedBy === "FACULTY_OVERRIDE";
            const isInstantLock =
              isPresent && !isOverride && Number(record.confidence) >= 0.62;
            const isBusy = togglingId === record._id;
            const isResending = resendingId === record._id;

            return (
              <tr key={record._id}>
                <td className="mono">{record.studentId}</td>
                <td>
                  <div className="name-with-avatar">
                    <StudentAvatar
                      name={record.name}
                      photoUrl={record.photoUrl}
                      size={36}
                    />
                    <span className="font-medium">{record.name}</span>
                  </div>
                </td>
                <td>
                  <div className="vote-cell">
                    <div className="vote-bars" aria-label={`${cappedFrames} of 3 frames`}>
                      {VOTE_STEPS.map((step) => (
                        <span
                          key={step}
                          className={`vote-pip ${frames >= step ? "filled" : ""}`}
                        />
                      ))}
                    </div>
                    <span className="vote-label">
                      {isInstantLock ? "INSTANT LOCK" : `${cappedFrames}/3`}
                    </span>
                  </div>
                </td>
                <td className="mono">{confidencePct}</td>
                <td>
                  <div className="status-cell">
                    <span
                      className={`status-badge ${
                        isPresent ? "status-present" : "status-absent"
                      }`}
                    >
                      {record.status}
                    </span>
                    {!isPresent && (
                      <button
                        type="button"
                        className={`email-action-btn ${
                          record.absentEmailSent ? "sent" : "pending"
                        }`}
                        onClick={() => onResendEmail?.(record)}
                        disabled={isResending}
                        title={
                          record.absentEmailSent
                            ? "Resend absentee notification email"
                            : "Send absentee notification email"
                        }
                      >
                        {isResending ? (
                          <>
                            <RefreshCw size={12} className="spin" /> Sending...
                          </>
                        ) : record.absentEmailSent ? (
                          "✓ Email Sent (Resend)"
                        ) : (
                          "✉ Send Email"
                        )}
                      </button>
                    )}
                  </div>
                </td>
                <td>
                  <span
                    className={`source-tag ${
                      isOverride ? "source-override" : "source-system"
                    }`}
                  >
                    {isOverride ? (
                      <>
                        <ShieldAlert size={13} /> FACULTY_OVERRIDE
                      </>
                    ) : (
                      <>
                        <Cpu size={13} /> SYSTEM
                      </>
                    )}
                  </span>
                </td>
                <td className="text-right">
                  {readOnly ? (
                    <span className="locked-status-pill" title="Class window has ended">
                      <Lock size={12} />
                      Locked
                    </span>
                  ) : (
                    <div className="table-actions-inline">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => onToggle?.(record)}
                        disabled={isBusy || deletingRecordId === record._id}
                      >
                        <RefreshCw size={13} className={isBusy ? "spin" : ""} />
                        {isBusy
                          ? "Updating..."
                          : record.status === "PRESENT"
                            ? "Mark Absent"
                            : "Mark Present"}
                      </button>
                      {onDeleteRecord && (
                        <button
                          type="button"
                          className="icon-btn-danger"
                          title={`Remove ${record.name} from this session`}
                          aria-label={`Remove ${record.name} from this session`}
                          onClick={() => onDeleteRecord(record)}
                          disabled={isBusy || deletingRecordId === record._id}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}
