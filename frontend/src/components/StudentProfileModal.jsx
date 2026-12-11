import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Mail,
  Phone,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  UserCheck,
  X,
} from "lucide-react";
import { getStudentAnalytics } from "../api/client";
import StudentAvatar from "./StudentAvatar";

function riskBadgeMeta(status) {
  if (status === "DETAINED_RISK") {
    return { label: "Detained Risk (<65%)", className: "badge-danger" };
  }
  if (status === "LOW_ATTENDANCE") {
    return { label: "Low Attendance (<75%)", className: "badge-warning" };
  }
  if (status === "SAFE") {
    return { label: "Safe (>=75%)", className: "badge-success" };
  }
  return { label: "No Sessions Yet", className: "badge-muted" };
}

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function StudentProfileModal({
  studentId,
  department,
  semester,
  studentPreview = null,
  onClose,
}) {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [activeSection, setActiveSection] = useState("subjects");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg("");

    getStudentAnalytics(studentId, { department, semester })
      .then((data) => {
        if (!cancelled) setAnalytics(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err?.response?.data?.error ||
              err?.message ||
              "Failed to load 360° student analytics."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [studentId, department, semester]);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const student = analytics?.student || studentPreview || {};
  const summary = analytics?.summary || {
    overallPercentage: 0,
    attendedCount: 0,
    totalSessions: 0,
    riskLevel: "NO_DATA",
  };
  const subjectWise = analytics?.subjectWise || [];
  const sessionLog = analytics?.sessionLog || [];
  const badge = riskBadgeMeta(summary.riskLevel);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="360 Student Profile"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="modal-card modal-card-wide profile-360-modal">
        <div className="modal-header space-between">
          <div className="profile-360-identity">
            <StudentAvatar
              photoUrl={student.photoUrl}
              name={student.name || studentId}
              size={52}
            />
            <div>
              <div className="flex-row">
                <h2 className="modal-title">{student.name || studentId}</h2>
                <span className="pill-chip mono">{student.studentId || studentId}</span>
              </div>
              <p className="muted-note">
                {student.department || department || "—"} • Semester{" "}
                {student.semester || semester || "—"} • Division{" "}
                {student.division || "ALL"}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn"
            aria-label="Close student profile"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body profile-360-body">
          {errorMsg && (
            <div className="alert alert-error">
              <AlertCircle size={18} />
              <span>{errorMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="loading-center">
              <RefreshCw size={20} className="spin" />
              <span>Loading 360° student record &amp; subject breakdown...</span>
            </div>
          ) : (
            <>
              <div className="profile-360-top-grid">
                <div className="profile-360-stat-card">
                  <span className="stat-label">Overall Attendance</span>
                  <div className="profile-360-pct-row">
                    <strong>{summary.overallPercentage}%</strong>
                    <span className={`risk-pill ${badge.className}`}>
                      {summary.riskLevel === "DETAINED_RISK" ? (
                        <ShieldAlert size={13} />
                      ) : summary.riskLevel === "LOW_ATTENDANCE" ? (
                        <AlertTriangle size={13} />
                      ) : (
                        <CheckCircle2 size={13} />
                      )}
                      {badge.label}
                    </span>
                  </div>
                  <p className="muted-note">
                    {summary.attendedCount} of {summary.totalSessions} completed lectures attended
                  </p>
                </div>

                <div className="profile-360-stat-card">
                  <span className="stat-label">Student &amp; Guardian Contact</span>
                  <div className="profile-contact-list">
                    <div className="contact-line">
                      <Mail size={13} />
                      <span>Student: {student.studentEmail || "—"}</span>
                    </div>
                    <div className="contact-line">
                      <Mail size={13} />
                      <span>Parent: {student.parentEmail || "—"}</span>
                    </div>
                    <div className="contact-line">
                      <Phone size={13} />
                      <span>Parent Phone: {student.parentPhone || "Not provided"}</span>
                    </div>
                  </div>
                </div>

                <div className="profile-360-stat-card">
                  <span className="stat-label">Biometric Verification</span>
                  <div className="profile-360-pct-row">
                    {student.faceEnrolled ? (
                      <span className="risk-pill badge-success">
                        <ScanFace size={13} />
                        Face Enrolled ({student.embeddingsCount || 1} angle vectors)
                      </span>
                    ) : (
                      <span className="risk-pill badge-muted">
                        <UserCheck size={13} />
                        Pending Face Enrollment
                      </span>
                    )}
                  </div>
                  <p className="muted-note">
                    Last EOD Parent Alert: {student.lastAbsentAlertDate || "Never sent"}
                  </p>
                </div>
              </div>

              <div className="segmented-tabs profile-360-tabs">
                <button
                  type="button"
                  className={`seg-tab ${activeSection === "subjects" ? "active" : ""}`}
                  onClick={() => setActiveSection("subjects")}
                >
                  <BookOpen size={14} />
                  Subject-Wise Breakdown ({subjectWise.length})
                </button>
                <button
                  type="button"
                  className={`seg-tab ${activeSection === "log" ? "active" : ""}`}
                  onClick={() => setActiveSection("log")}
                >
                  <Calendar size={14} />
                  Chronological Session Log ({sessionLog.length})
                </button>
              </div>

              {activeSection === "subjects" ? (
                subjectWise.length === 0 ? (
                  <div className="empty-state">
                    <p>No completed lecture sessions recorded for this student yet.</p>
                  </div>
                ) : (
                  <div className="table-wrapper">
                    <table className="attendance-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Subject</th>
                          <th>Faculty</th>
                          <th>Attended</th>
                          <th>Attendance %</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {subjectWise.map((sub) => {
                          const sBadge = riskBadgeMeta(sub.status);
                          return (
                            <tr key={sub.subjectCode}>
                              <td className="mono font-medium">{sub.subjectCode}</td>
                              <td>{sub.subjectName || "—"}</td>
                              <td>{sub.facultyName || sub.facultyId || "—"}</td>
                              <td className="mono">
                                {sub.attended} / {sub.total}
                              </td>
                              <td>
                                <div className="pct-bar-cell">
                                  <div className="pct-track">
                                    <div
                                      className={`pct-fill ${
                                        sub.percentage < 65
                                          ? "fill-danger"
                                          : sub.percentage < 75
                                            ? "fill-warning"
                                            : "fill-success"
                                      }`}
                                      style={{ width: `${Math.min(100, sub.percentage)}%` }}
                                    />
                                  </div>
                                  <span className="mono">{sub.percentage}%</span>
                                </div>
                              </td>
                              <td>
                                <span className={`risk-pill ${sBadge.className}`}>
                                  {sBadge.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : sessionLog.length === 0 ? (
                <div className="empty-state">
                  <p>No completed lecture session logs available.</p>
                </div>
              ) : (
                <div className="table-wrapper">
                  <table className="attendance-table">
                    <thead>
                      <tr>
                        <th>Date &amp; Time</th>
                        <th>Subject</th>
                        <th>Faculty</th>
                        <th>Room</th>
                        <th>Status</th>
                        <th>Verification</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessionLog.map((item) => (
                        <tr key={item.sessionId}>
                          <td className="mono">{formatDateTime(item.date)}</td>
                          <td>
                            <span className="mono font-medium">{item.subjectCode}</span>
                            {item.subjectName ? (
                              <span className="muted-inline"> · {item.subjectName}</span>
                            ) : null}
                          </td>
                          <td>{item.facultyName || item.facultyId || "—"}</td>
                          <td className="mono">{item.classroom || "—"}</td>
                          <td>
                            <span
                              className={`status-badge ${
                                item.status === "PRESENT" ? "status-present" : "status-absent"
                              }`}
                            >
                              {item.status}
                            </span>
                          </td>
                          <td className="muted-note">
                            {item.markedBy === "FACULTY_OVERRIDE"
                              ? "Faculty Override"
                              : item.status === "PRESENT"
                                ? `Biometric (${item.framesMatched || 0} frames)`
                                : "Not detected"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
