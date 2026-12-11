import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  BookOpen,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Eye,
  FileSearch,
  Mail,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
  X,
} from "lucide-react";
import {
  deleteAttendanceRecord,
  getHodEditRequests,
  getHodFacultyDirectory,
  getHodLectureCompliance,
  getSessionDetails,
  getSessionExportUrl,
  grantAttendance,
  listStudents,
  resendAttendanceEmail,
  reviewHodEditRequest,
  toggleAttendance,
  toggleHodFacultyStatus,
} from "../api/client";
import AttendanceTable from "../components/AttendanceTable";
import HodCascadingFilters from "../components/HodCascadingFilters";
import {
  notifyTimetableSynced,
  useRealtimeSchedule,
} from "../context/RealtimeScheduleContext";
import { matchesTermType, sortSubjects } from "../utils/subjects";

function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "FA";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function getComplianceBadgeMeta(status) {
  if (status === "TAKEN TODAY") {
    return { label: "Taken Today", className: "compliance-pill-today" };
  }
  if (status === "ACTIVE") {
    return { label: "Taken Previously", className: "compliance-pill-active" };
  }
  return { label: "Not Taken Yet", className: "compliance-pill-missing" };
}

export default function HodDashboard({ faculty }) {
  const [directory, setDirectory] = useState({
    department: faculty?.department || "",
    summary: {
      totalFaculty: 0,
      approvedFaculty: 0,
      suspendedFaculty: 0,
      activeSubjects: 0,
      totalSessions: 0,
      departmentAvgAttendancePct: 0,
    },
    faculty: [],
  });
  const [complianceData, setComplianceData] = useState({
    summary: {
      totalAssignedSubjects: 0,
      takenTodayCount: 0,
      activeCount: 0,
      notTakenYetCount: 0,
    },
    compliance: [],
  });

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [complianceSearch, setComplianceSearch] = useState("");
  const [complianceFilter, setComplianceFilter] = useState("ALL");
  const [hodCascade, setHodCascade] = useState({
    termType: "ALL",
    semester: "",
    subjectCode: "",
    division: "",
  });
  const { syncTick } = useRealtimeSchedule();
  const [editRequestsData, setEditRequestsData] = useState({
    summary: { total: 0, pendingCount: 0, approvedCount: 0, rejectedCount: 0 },
    requests: [],
  });
  const [reviewingReqId, setReviewingReqId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);

  // Faculty Full Audit Modal state
  const [auditFaculty, setAuditFaculty] = useState(null);

  // Session Attendance Detail Modal state (for "View Attendance")
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [loadingSessionId, setLoadingSessionId] = useState(null);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [modalError, setModalError] = useState("");
  const [modalBanner, setModalBanner] = useState("");
  const [modalTogglingId, setModalTogglingId] = useState(null);
  const [modalResendingId, setModalResendingId] = useState(null);
  const [modalDeletingRecordId, setModalDeletingRecordId] = useState(null);
  const [modalGranting, setModalGranting] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const [dirRes, compRes, editReqRes] = await Promise.all([
        getHodFacultyDirectory(),
        getHodLectureCompliance(),
        getHodEditRequests().catch(() => ({
          summary: { total: 0, pendingCount: 0, approvedCount: 0, rejectedCount: 0 },
          requests: [],
        })),
      ]);

      setEditRequestsData({
        summary: editReqRes?.summary || {
          total: 0,
          pendingCount: 0,
          approvedCount: 0,
          rejectedCount: 0,
        },
        requests: Array.isArray(editReqRes?.requests) ? editReqRes.requests : [],
      });

      const nextFacultyList = Array.isArray(dirRes?.faculty) ? dirRes.faculty : [];
      setDirectory({
        department: dirRes?.department || faculty?.department || "",
        summary: dirRes?.summary || {
          totalFaculty: 0,
          approvedFaculty: 0,
          suspendedFaculty: 0,
          activeSubjects: 0,
          totalSessions: 0,
          departmentAvgAttendancePct: 0,
        },
        faculty: nextFacultyList,
      });

      setComplianceData({
        summary: compRes?.summary || {
          totalAssignedSubjects: 0,
          takenTodayCount: 0,
          activeCount: 0,
          notTakenYetCount: 0,
        },
        compliance: Array.isArray(compRes?.compliance) ? compRes.compliance : [],
      });

      setAuditFaculty((prev) => {
        if (!prev) return null;
        return nextFacultyList.find((item) => item._id === prev._id) || prev;
      });
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to load department faculty directory."
      );
    } finally {
      setLoading(false);
    }
  }, [faculty?.department]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory, syncTick]);

  async function handleReviewEditRequest(reqItem, action) {
    setReviewingReqId(reqItem._id);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const res = await reviewHodEditRequest(reqItem._id, action);
      setBannerMsg(
        res?.message ||
          `Edit request ${action === "APPROVE" ? "approved for 1 hour" : "rejected"}.`
      );
      notifyTimetableSynced();
      await loadDirectory();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to update edit unlock request."
      );
    } finally {
      setReviewingReqId(null);
    }
  }

  const hasCascadeFilter = Boolean(
    hodCascade.termType !== "ALL" ||
      hodCascade.semester ||
      hodCascade.subjectCode ||
      hodCascade.division
  );

  function matchesHodCascade(sub) {
    if (!matchesTermType(sub.semester, hodCascade.termType)) return false;
    if (hodCascade.semester && Number(sub.semester) !== Number(hodCascade.semester)) {
      return false;
    }
    if (
      hodCascade.subjectCode &&
      String(sub.subjectCode || "").toUpperCase() !== hodCascade.subjectCode
    ) {
      return false;
    }
    if (
      hodCascade.division &&
      String(sub.division || "ALL").toUpperCase() !== hodCascade.division
    ) {
      return false;
    }
    return true;
  }

  const filteredFaculty = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return directory.faculty.filter((member) => {
      const isApproved = member.isApproved !== false;
      if (statusFilter === "ACTIVE" && !isApproved) return false;
      if (statusFilter === "SUSPENDED" && isApproved) return false;
      if (hasCascadeFilter) {
        const subs = Array.isArray(member.subjects) ? member.subjects : [];
        if (!subs.some(matchesHodCascade)) return false;
      }
      if (!query) return true;

      const subjectMatch = Array.isArray(member.subjects)
        ? member.subjects.some(
            (s) =>
              String(s.subjectCode || "").toLowerCase().includes(query) ||
              String(s.subjectName || "").toLowerCase().includes(query)
          )
        : false;

      return (
        String(member.universityId || "").toLowerCase().includes(query) ||
        String(member.fullName || "").toLowerCase().includes(query) ||
        String(member.email || "").toLowerCase().includes(query) ||
        String(member.designation || "").toLowerCase().includes(query) ||
        subjectMatch
      );
    });
  }, [directory.faculty, searchQuery, statusFilter, hodCascade, hasCascadeFilter]);

  const filteredCompliance = useMemo(() => {
    const query = complianceSearch.trim().toLowerCase();
    const matched = complianceData.compliance.filter((row) => {
      if (complianceFilter !== "ALL" && row.status !== complianceFilter) {
        return false;
      }
      if (!matchesHodCascade(row)) return false;
      if (!query) return true;
      return (
        String(row.subjectCode || "").toLowerCase().includes(query) ||
        String(row.subjectName || "").toLowerCase().includes(query) ||
        String(row.facultyName || "").toLowerCase().includes(query) ||
        String(row.facultyId || "").toLowerCase().includes(query)
      );
    });
    return sortSubjects(matched);
  }, [complianceData.compliance, complianceSearch, complianceFilter, hodCascade]);

  async function handleViewSessionAttendance(sessionId) {
    if (!sessionId) return;
    setLoadingSessionId(sessionId);
    setModalError("");
    setModalBanner("");
    setErrorMsg("");
    try {
      const data = await getSessionDetails(sessionId);
      setSelectedDetail(data);
      if (data?.session?.department && data?.session?.semester) {
        const studentRes = await listStudents({
          department: data.session.department,
          semester: data.session.semester,
          division: data.session.division || "ALL",
        }).catch(() => ({ students: [] }));
        setEnrolledStudents(
          Array.isArray(studentRes?.students) ? studentRes.students : []
        );
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to load lecture attendance details."
      );
    } finally {
      setLoadingSessionId(null);
    }
  }

  async function refreshSessionModal(sessionId) {
    const [detail] = await Promise.all([
      getSessionDetails(sessionId),
      loadDirectory(),
    ]);
    setSelectedDetail(detail);
  }

  async function handleModalToggle(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    setModalTogglingId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      const data = await toggleAttendance(record._id);
      await refreshSessionModal(sessionId);
      if (data?.emailDispatched) {
        setModalBanner(
          `Absentee notification email sent to ${record.name} (${record.studentId}).`
        );
      }
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to update attendance status."
      );
    } finally {
      setModalTogglingId(null);
    }
  }

  async function handleModalResendEmail(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    setModalResendingId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      const data = await resendAttendanceEmail(record._id);
      await refreshSessionModal(sessionId);
      setModalBanner(data?.message || "Absentee email sent to student & parent.");
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send absentee email."
      );
    } finally {
      setModalResendingId(null);
    }
  }

  async function handleModalDeleteRecord(record) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !record?._id) return;
    const confirmed = window.confirm(
      `Remove ${record.name} (${record.studentId}) from this session?`
    );
    if (!confirmed) return;

    setModalDeletingRecordId(record._id);
    setModalError("");
    setModalBanner("");
    try {
      await deleteAttendanceRecord(record._id);
      await refreshSessionModal(sessionId);
      setModalBanner(`Removed ${record.name} from session roster.`);
    } catch (err) {
      setModalError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to delete attendance record."
      );
    } finally {
      setModalDeletingRecordId(null);
    }
  }

  async function handleModalGrantAttendance(studentId) {
    const sessionId = selectedDetail?.session?._id;
    if (!sessionId || !studentId) return;
    setModalGranting(true);
    setModalError("");
    setModalBanner("");
    try {
      const data = await grantAttendance({
        sessionId,
        studentId,
        status: "PRESENT",
      });
      await refreshSessionModal(sessionId);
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
      setModalGranting(false);
    }
  }

  async function handleToggleStatus(member) {
    setTogglingId(member._id);
    setErrorMsg("");
    setBannerMsg("");
    try {
      const nextApproved = member.isApproved === false;
      const data = await toggleHodFacultyStatus(member._id, nextApproved);
      const updated = data?.faculty;
      setDirectory((prev) => {
        const nextList = prev.faculty.map((item) =>
          item._id === member._id
            ? { ...item, isApproved: updated?.isApproved ?? nextApproved }
            : item
        );
        const approvedCount = nextList.filter((f) => f.isApproved !== false).length;
        return {
          ...prev,
          summary: {
            ...prev.summary,
            approvedFaculty: approvedCount,
            suspendedFaculty: nextList.length - approvedCount,
          },
          faculty: nextList,
        };
      });
      setBannerMsg(
        data?.message ||
          `${member.fullName} status updated to ${
            nextApproved ? "Active" : "Suspended"
          }.`
      );
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to update faculty account status."
      );
    } finally {
      setTogglingId(null);
    }
  }

  function handleExportAuditCsv() {
    const headers = [
      "University ID",
      "Full Name",
      "Role",
      "Designation",
      "Department",
      "Email",
      "Phone",
      "Status",
      "Assigned Subjects Count",
      "Lectures Taken",
      "Subjects With No Attendance",
      "Assigned Subjects",
      "Avg Attendance %",
      "Last Active",
    ];

    const rows = filteredFaculty.map((member) => {
      const subjectsStr = Array.isArray(member.subjects)
        ? member.subjects
            .map(
              (s) =>
                `${s.subjectCode} (Sem ${s.semester} Div ${s.division || "ALL"})`
            )
            .join("; ")
        : "";

      return [
        member.universityId,
        member.fullName,
        member.role || "FACULTY",
        member.designation || "Assistant Professor",
        member.department || directory.department,
        member.email,
        member.phone || "",
        member.isApproved !== false ? "ACTIVE" : "SUSPENDED",
        member.assignedSubjectsCount ?? 0,
        member.lecturesTakenCount ?? member.sessionsCount ?? 0,
        member.subjectsWithNoAttendanceCount ?? 0,
        subjectsStr,
        `${member.avgAttendancePct ?? 0}%`,
        member.lastActiveAt ? new Date(member.lastActiveAt).toISOString() : "",
      ];
    });

    const csvContent = [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(","))
      .join("\r\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const datePart = new Date().toISOString().slice(0, 10);
    const safeDept = String(directory.department || "DEPT").replace(
      /[^a-zA-Z0-9_-]/g,
      "_"
    );
    link.href = url;
    link.setAttribute("download", `${safeDept}_Department_Audit_${datePart}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const { summary } = directory;
  const { summary: compSummary } = complianceData;

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <span className="eyebrow-pill">HOD Oversight Command Center</span>
          <h1>{directory.department || faculty?.department} Department Audit &amp; Compliance</h1>
          <p className="subtitle">
            Monitor department-wide faculty activity, subject-level lecture compliance, and individual class attendance sheets.
          </p>
        </div>

        <div className="header-actions flex-row">
          <button
            type="button"
            className="btn btn-outline"
            onClick={loadDirectory}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "spin" : ""} />
            Refresh Audit
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportAuditCsv}
            disabled={loading || filteredFaculty.length === 0}
          >
            <Download size={15} />
            Export Department Audit CSV
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <CheckCircle2 size={18} />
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

      {/* 4 Department KPI Cards */}
      <div className="saas-kpi-grid">
        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Total Registered Faculty</span>
            <div className="kpi-icon kpi-indigo">
              <Users size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{summary.totalFaculty}</strong>
            <span className="trend-badge trend-up">
              <UserCheck size={12} />
              {summary.approvedFaculty} active
            </span>
          </div>
          <span className="saas-kpi-foot">
            {summary.suspendedFaculty > 0
              ? `${summary.suspendedFaculty} suspended account(s)`
              : `All ${directory.department || "department"} faculty verified`}
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Active Subjects</span>
            <div className="kpi-icon kpi-blue">
              <BookOpen size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{summary.activeSubjects}</strong>
            <span className="trend-badge trend-neutral">
              <Building2 size={12} />
              {compSummary.notTakenYetCount} pending
            </span>
          </div>
          <span className="saas-kpi-foot">
            {compSummary.takenTodayCount} subject(s) taken today
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Total Department Sessions</span>
            <div className="kpi-icon kpi-green">
              <CalendarCheck2 size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{summary.totalSessions}</strong>
            <span className="trend-badge trend-up">Live Audited</span>
          </div>
          <span className="saas-kpi-foot">
            Cumulative biometric classes conducted
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Department Avg Attendance %</span>
            <div className="kpi-icon kpi-indigo">
              <Activity size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">
              {summary.departmentAvgAttendancePct}%
            </strong>
            <span
              className={`trend-badge ${
                summary.departmentAvgAttendancePct >= 75
                  ? "trend-up"
                  : "trend-down"
              }`}
            >
              {summary.departmentAvgAttendancePct >= 75
                ? "Above 75% Target"
                : "Below 75% Target"}
            </span>
          </div>
          <span className="saas-kpi-foot">
            Weighted across all department lectures
          </span>
        </div>
      </div>

      {/* HOD Cascading Academic Scope Filter: Odd/Even Term -> Semester -> Subject -> Division */}
      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <BookOpen size={17} />
            <h2>Academic Hierarchy Filter (Term → Semester → Subject → Division)</h2>
          </div>
          {hasCascadeFilter && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() =>
                setHodCascade({
                  termType: "ALL",
                  semester: "",
                  subjectCode: "",
                  division: "",
                })
              }
            >
              Reset Scope
            </button>
          )}
        </div>
        <HodCascadingFilters
          subjects={complianceData.compliance}
          value={hodCascade}
          onChange={setHodCascade}
        />
      </div>

      {/* Attendance Edit Requests Queue (Post-6 PM HOD Approval) */}
      <div className="card">
        <div className="card-header space-between wrap-row">
          <div className="flex-row">
            <Clock size={18} />
            <h2>
              Attendance Edit Requests ({editRequestsData.summary.pendingCount} Pending)
            </h2>
          </div>
          <span className="hint-pill">
            Approvals grant a 1-hour temporary edit unlock
          </span>
        </div>

        {editRequestsData.requests.length === 0 ? (
          <div className="empty-state">
            <p>No post-6:00 PM attendance edit unlock requests submitted yet.</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Faculty</th>
                  <th>Subject &amp; Batch</th>
                  <th>Lecture Date</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th className="text-right">Decision</th>
                </tr>
              </thead>
              <tbody>
                {editRequestsData.requests.map((reqItem) => {
                  const isPending = reqItem.status === "PENDING";
                  const isBusy = reviewingReqId === reqItem._id;
                  return (
                    <tr key={reqItem._id}>
                      <td>
                        <div className="font-medium">{reqItem.facultyName || reqItem.facultyId}</div>
                        <span className="muted-note mono">{reqItem.facultyId}</span>
                      </td>
                      <td>
                        <span className="mono font-medium">{reqItem.subjectCode}</span>
                        <span className="muted-note">
                          {" "}
                          • Sem {reqItem.semester} Div {reqItem.division || "ALL"}
                        </span>
                      </td>
                      <td className="mono">{reqItem.lectureDate || "—"}</td>
                      <td style={{ maxWidth: 280 }}>{reqItem.reason}</td>
                      <td>
                        <span
                          className={`risk-pill ${
                            reqItem.status === "APPROVED"
                              ? "badge-success"
                              : reqItem.status === "REJECTED"
                                ? "badge-danger"
                                : "badge-warning"
                          }`}
                        >
                          {reqItem.status}
                        </span>
                        {reqItem.status === "APPROVED" && reqItem.approvedUntil && (
                          <div className="muted-note">
                            Until {formatDateTime(reqItem.approvedUntil)}
                          </div>
                        )}
                      </td>
                      <td className="text-right">
                        {isPending ? (
                          <div className="table-actions-inline">
                            <button
                              type="button"
                              className="btn btn-emerald btn-sm"
                              onClick={() =>
                                handleReviewEditRequest(reqItem, "APPROVE")
                              }
                              disabled={isBusy}
                            >
                              <CheckCircle2 size={13} />
                              {isBusy ? "Saving..." : "Approve (1-Hr Unlock)"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() =>
                                handleReviewEditRequest(reqItem, "REJECT")
                              }
                              disabled={isBusy}
                            >
                              <X size={13} />
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="muted-note">
                            Reviewed {formatDateTime(reqItem.reviewedAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Lecture & Attendance Compliance Tracker */}
      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <ClipboardCheck size={18} />
            <h2>Lecture &amp; Attendance Compliance Tracker ({filteredCompliance.length})</h2>
          </div>

          <div className="directory-toolbar">
            <div className="directory-search">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search subject or professor..."
                aria-label="Search compliance tracker"
                value={complianceSearch}
                onChange={(e) => setComplianceSearch(e.target.value)}
              />
            </div>

            <div className="filter-pills" role="group" aria-label="Lecture compliance filter">
              <button
                type="button"
                className={`filter-pill ${complianceFilter === "ALL" ? "active" : ""}`}
                onClick={() => setComplianceFilter("ALL")}
              >
                All ({compSummary.totalAssignedSubjects})
              </button>
              <button
                type="button"
                className={`filter-pill ${complianceFilter === "TAKEN TODAY" ? "active" : ""}`}
                onClick={() => setComplianceFilter("TAKEN TODAY")}
              >
                Taken Today ({compSummary.takenTodayCount})
              </button>
              <button
                type="button"
                className={`filter-pill ${complianceFilter === "ACTIVE" ? "active" : ""}`}
                onClick={() => setComplianceFilter("ACTIVE")}
              >
                Taken Previously ({compSummary.activeCount})
              </button>
              <button
                type="button"
                className={`filter-pill ${complianceFilter === "NOT TAKEN YET" ? "active" : ""}`}
                onClick={() => setComplianceFilter("NOT TAKEN YET")}
              >
                Not Taken Yet ({compSummary.notTakenYetCount})
              </button>
            </div>
          </div>
        </div>

        {loading && complianceData.compliance.length === 0 ? (
          <p className="muted-note">Auditing department subject compliance...</p>
        ) : filteredCompliance.length === 0 ? (
          <div className="empty-state">
            <p>No assigned subjects match the current compliance filter.</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Assigned Professor</th>
                  <th>Lectures Conducted</th>
                  <th>Last Lecture</th>
                  <th>Avg Attendance</th>
                  <th>Compliance Status</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredCompliance.map((row, idx) => {
                  const badge = getComplianceBadgeMeta(row.status);
                  const isLoadingRow =
                    row.lastSessionId && loadingSessionId === row.lastSessionId;
                  return (
                    <tr
                      key={`${row.facultyId}-${row.subjectCode}-${row.semester}-${row.division}-${idx}`}
                    >
                      <td>
                        <div className="font-medium mono">
                          {row.subjectCode} • Sem {row.semester} • Div{" "}
                          {row.division || "ALL"}
                        </div>
                        <span className="muted-note">
                          {row.subjectName || "Assigned Subject"}
                        </span>
                      </td>
                      <td>
                        <div className="font-medium">{row.facultyName}</div>
                        <span className="muted-note mono">
                          {row.facultyId}
                          {row.facultyEmail ? ` • ${row.facultyEmail}` : ""}
                        </span>
                      </td>
                      <td className="mono">{row.sessionsCount}</td>
                      <td>{formatDateTime(row.lastSessionDate)}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            row.sessionsCount === 0 || row.averageAttendancePct >= 75
                              ? "status-present"
                              : "status-absent"
                          }`}
                        >
                          {row.sessionsCount > 0
                            ? `${row.averageAttendancePct}%`
                            : "—"}
                        </span>
                      </td>
                      <td>
                        <span className={`status-badge ${badge.className}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="text-right">
                        {row.lastSessionId ? (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() =>
                              handleViewSessionAttendance(row.lastSessionId)
                            }
                            disabled={Boolean(isLoadingRow)}
                          >
                            <Eye size={13} />
                            {isLoadingRow ? "Loading..." : "View Attendance"}
                          </button>
                        ) : (
                          <span className="muted-note">No lectures yet</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Searchable, Filterable Registered Faculty Directory Table */}
      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <ShieldCheck size={18} />
            <h2>Registered Faculty Directory ({filteredFaculty.length})</h2>
          </div>

          <div className="directory-toolbar">
            <div className="directory-search">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search ID, name, email, subject..."
                aria-label="Search department faculty"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="filter-pills" role="group" aria-label="Faculty account status filter">
              <button
                type="button"
                className={`filter-pill ${statusFilter === "ALL" ? "active" : ""}`}
                onClick={() => setStatusFilter("ALL")}
              >
                All ({directory.faculty.length})
              </button>
              <button
                type="button"
                className={`filter-pill ${statusFilter === "ACTIVE" ? "active" : ""}`}
                onClick={() => setStatusFilter("ACTIVE")}
              >
                Active ({summary.approvedFaculty})
              </button>
              <button
                type="button"
                className={`filter-pill ${statusFilter === "SUSPENDED" ? "active" : ""}`}
                onClick={() => setStatusFilter("SUSPENDED")}
              >
                Suspended ({summary.suspendedFaculty})
              </button>
            </div>
          </div>
        </div>

        {loading && directory.faculty.length === 0 ? (
          <p className="muted-note">Loading department faculty directory...</p>
        ) : filteredFaculty.length === 0 ? (
          <div className="empty-state">
            <p>No faculty accounts match the current search or status filter.</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>University ID</th>
                  <th>Faculty</th>
                  <th>Designation</th>
                  <th>Contact</th>
                  <th>Assigned Subjects</th>
                  <th>Sessions</th>
                  <th>Avg Attendance</th>
                  <th>Status</th>
                  <th className="text-right">Audit &amp; Access</th>
                </tr>
              </thead>
              <tbody>
                {filteredFaculty.map((member) => {
                  const isApproved = member.isApproved !== false;
                  const isSelf = member._id === faculty?._id;
                  const isBusy = togglingId === member._id;
                  const isHodMember = (member.role || "FACULTY") === "HOD";

                  return (
                    <tr
                      key={member._id}
                      className="clickable-row"
                      onClick={() => setAuditFaculty(member)}
                    >
                      <td className="mono">{member.universityId}</td>
                      <td>
                        <div className="name-with-avatar">
                          <div
                            className="student-avatar-wrap"
                            style={{ width: 34, height: 34 }}
                          >
                            <span className="student-avatar-fallback">
                              {getInitials(member.fullName)}
                            </span>
                          </div>
                          <div>
                            <div className="font-medium flex-row">
                              <span>{member.fullName}</span>
                              {isHodMember && (
                                <span className="hod-role-pill">HOD</span>
                              )}
                            </div>
                            <span className="muted-note">
                              {member.subjectsWithNoAttendanceCount > 0
                                ? `${member.subjectsWithNoAttendanceCount} subject(s) pending`
                                : `${member.assignedSubjectsCount ?? 0} subject(s) compliant`}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>{member.designation || "Assistant Professor"}</td>
                      <td>
                        <div className="hod-contact-cell">
                          <span className="flex-row">
                            <Mail size={12} />
                            {member.email}
                          </span>
                          {member.phone && (
                            <span className="muted-note flex-row">
                              <Phone size={11} />
                              {member.phone}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {Array.isArray(member.subjects) &&
                        member.subjects.length > 0 ? (
                          <div className="subject-pills">
                            {sortSubjects(member.subjects).map((sub, idx) => (
                              <span
                                key={`${sub.subjectCode}-${sub.semester}-${idx}`}
                                className="subject-pill mono"
                              >
                                Sem {sub.semester} • {sub.subjectCode} • Div{" "}
                                {sub.division || "ALL"}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="muted-note">No subjects</span>
                        )}
                      </td>
                      <td className="mono">{member.sessionsCount ?? 0}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            (member.avgAttendancePct ?? 0) >= 75 ||
                            (member.sessionsCount ?? 0) === 0
                              ? "status-present"
                              : "status-absent"
                          }`}
                        >
                          {member.avgAttendancePct ?? 0}%
                        </span>
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            isApproved ? "status-present" : "status-absent"
                          }`}
                        >
                          {isApproved ? "Active" : "Suspended"}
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
                            onClick={() => setAuditFaculty(member)}
                          >
                            <FileSearch size={13} />
                            View Full Audit
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              className={`btn btn-sm ${
                                isApproved ? "btn-outline" : "btn-primary"
                              }`}
                              onClick={() => handleToggleStatus(member)}
                              disabled={isBusy}
                            >
                              {isBusy ? (
                                <RefreshCw size={13} className="spin" />
                              ) : isApproved ? (
                                <UserX size={13} />
                              ) : (
                                <ShieldAlert size={13} />
                              )}
                              {isBusy
                                ? "Updating..."
                                : isApproved
                                  ? "Suspend"
                                  : "Activate"}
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

      {/* Faculty Full Audit Modal */}
      {auditFaculty && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setAuditFaculty(null)}
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="name-with-avatar">
                <div
                  className="student-avatar-wrap"
                  style={{ width: 46, height: 46 }}
                >
                  <span className="student-avatar-fallback">
                    {getInitials(auditFaculty.fullName)}
                  </span>
                </div>
                <div>
                  <h2 className="modal-title flex-row">
                    <span>{auditFaculty.fullName}</span>
                    <span className="hod-role-pill">
                      {auditFaculty.role || "FACULTY"}
                    </span>
                  </h2>
                  <p className="subtitle">
                    <span className="mono">{auditFaculty.universityId}</span> •{" "}
                    {auditFaculty.designation || "Assistant Professor"} •{" "}
                    {auditFaculty.department}
                  </p>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setAuditFaculty(null)}
              >
                <X size={14} />
                Close
              </button>
            </div>

            <div className="modal-body profile-modal-body">
              <div className="audit-profile-grid">
                <div className="audit-meta-box">
                  <span className="kpi-label">Contact Email</span>
                  <strong className="mono">{auditFaculty.email}</strong>
                </div>
                <div className="audit-meta-box">
                  <span className="kpi-label">Phone Number</span>
                  <strong className="mono">{auditFaculty.phone || "Not provided"}</strong>
                </div>
                <div className="audit-meta-box">
                  <span className="kpi-label">Account Status</span>
                  <strong>
                    {auditFaculty.isApproved !== false ? "Active" : "Suspended"}
                  </strong>
                </div>
                <div className="audit-meta-box">
                  <span className="kpi-label">Last Active Lecture</span>
                  <strong>{formatDateTime(auditFaculty.lastActiveAt)}</strong>
                </div>
              </div>

              <div className="audit-summary-strip">
                <div className="audit-stat-pill">
                  <span>Assigned Subjects</span>
                  <strong>{auditFaculty.assignedSubjectsCount ?? 0}</strong>
                </div>
                <div className="audit-stat-pill">
                  <span>Lectures Conducted</span>
                  <strong>{auditFaculty.lecturesTakenCount ?? 0}</strong>
                </div>
                <div className="audit-stat-pill">
                  <span>Subjects With No Attendance</span>
                  <strong>{auditFaculty.subjectsWithNoAttendanceCount ?? 0}</strong>
                </div>
                <div className="audit-stat-pill">
                  <span>Avg Attendance %</span>
                  <strong>{auditFaculty.avgAttendancePct ?? 0}%</strong>
                </div>
              </div>

              <div>
                <h3 className="audit-section-title">
                  <ClipboardCheck size={16} />
                  Assigned Subjects Compliance Checklist
                </h3>
                {!Array.isArray(auditFaculty.subjectCompliance) ||
                auditFaculty.subjectCompliance.length === 0 ? (
                  <p className="muted-note">
                    This faculty member has not assigned any subjects yet.
                  </p>
                ) : (
                  <div className="table-wrapper">
                    <table className="attendance-table">
                      <thead>
                        <tr>
                          <th>Subject</th>
                          <th>Lectures</th>
                          <th>Last Lecture</th>
                          <th>Avg Attendance</th>
                          <th>Status</th>
                          <th className="text-right">Latest Sheet</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditFaculty.subjectCompliance.map((sub, idx) => {
                          const badge = getComplianceBadgeMeta(sub.status);
                          return (
                            <tr
                              key={`${sub.subjectCode}-${sub.semester}-${sub.division}-${idx}`}
                            >
                              <td>
                                <strong className="mono">{sub.subjectCode}</strong> •{" "}
                                Sem {sub.semester} • Div {sub.division || "ALL"}
                                {sub.subjectName ? (
                                  <div className="muted-note">{sub.subjectName}</div>
                                ) : null}
                              </td>
                              <td className="mono">{sub.sessionsCount}</td>
                              <td>{formatDateTime(sub.lastSessionDate)}</td>
                              <td className="mono">
                                {sub.sessionsCount > 0
                                  ? `${sub.averageAttendancePct}%`
                                  : "—"}
                              </td>
                              <td>
                                <span className={`status-badge ${badge.className}`}>
                                  {badge.label}
                                </span>
                              </td>
                              <td className="text-right">
                                {sub.lastSessionId ? (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() =>
                                      handleViewSessionAttendance(sub.lastSessionId)
                                    }
                                    disabled={loadingSessionId === sub.lastSessionId}
                                  >
                                    <Eye size={13} />
                                    {loadingSessionId === sub.lastSessionId
                                      ? "Loading..."
                                      : "View Attendance"}
                                  </button>
                                ) : (
                                  <span className="muted-note">Not taken</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="audit-section-title">
                  <Clock size={16} />
                  Lectures Conducted History (
                  {auditFaculty.recentSessions?.length ?? 0})
                </h3>
                {!Array.isArray(auditFaculty.recentSessions) ||
                auditFaculty.recentSessions.length === 0 ? (
                  <p className="muted-note">
                    No lectures have been conducted by this professor yet.
                  </p>
                ) : (
                  <div className="table-wrapper">
                    <table className="attendance-table">
                      <thead>
                        <tr>
                          <th>Date &amp; Time</th>
                          <th>Subject</th>
                          <th>Classroom</th>
                          <th>Batch</th>
                          <th>Present / Total</th>
                          <th>Rate</th>
                          <th className="text-right">Sheet</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditFaculty.recentSessions.map((sess) => (
                          <tr key={sess._id}>
                            <td>{formatDateTime(sess.startedAt)}</td>
                            <td className="mono font-medium">{sess.subjectCode}</td>
                            <td>{sess.classroom}</td>
                            <td>
                              Sem {sess.semester} • Div {sess.division || "ALL"}
                            </td>
                            <td className="mono">
                              {sess.presentCount} / {sess.totalStudents}
                            </td>
                            <td>
                              <span
                                className={`status-badge ${
                                  sess.attendancePercentage >= 75
                                    ? "status-present"
                                    : "status-absent"
                                }`}
                              >
                                {sess.attendancePercentage}%
                              </span>
                            </td>
                            <td className="text-right">
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() =>
                                  handleViewSessionAttendance(sess._id)
                                }
                                disabled={loadingSessionId === sess._id}
                              >
                                <Eye size={13} />
                                {loadingSessionId === sess._id
                                  ? "Loading..."
                                  : "View Attendance"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Session Student-by-Student Attendance Modal */}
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
                  download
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
                togglingId={modalTogglingId}
                onResendEmail={handleModalResendEmail}
                resendingId={modalResendingId}
                onDeleteRecord={handleModalDeleteRecord}
                deletingRecordId={modalDeletingRecordId}
                enrolledStudents={enrolledStudents}
                onGrantAttendance={handleModalGrantAttendance}
                granting={modalGranting}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
