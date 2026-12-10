import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CalendarCheck2,
  GraduationCap,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  getAttendanceShortage,
  listSessions,
  listStudents,
} from "../api/client";
import { buildSubjectKey } from "../utils/branding";

function isSameCalendarDay(dateValue, referenceDate) {
  if (!dateValue) return false;
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === referenceDate.getFullYear() &&
    d.getMonth() === referenceDate.getMonth() &&
    d.getDate() === referenceDate.getDate()
  );
}

function formatShortDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
}

export default function Dashboard({
  faculty,
  subjectCards = [],
  activeSubject,
  onStartScheduledClass,
  onNavigate,
  onOpenProfile,
  onShortageCountChange,
}) {
  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "";
  const activeSubjectCode = activeSubject?.subjectCode || "";

  const [sessions, setSessions] = useState([]);
  const [students, setStudents] = useState([]);
  const [shortageData, setShortageData] = useState({
    count: 0,
    completedSessionsCount: 0,
    students: [],
  });
  const [loading, setLoading] = useState(true);
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const shortageParams = {};
      if (activeDepartment) shortageParams.department = activeDepartment;
      if (activeSemester) shortageParams.semester = activeSemester;
      if (activeDivision) shortageParams.division = activeDivision;
      if (activeSubjectCode) shortageParams.subjectCode = activeSubjectCode;

      const studentParams = {};
      if (activeDepartment) studentParams.department = activeDepartment;
      if (activeSemester) studentParams.semester = activeSemester;
      if (activeDivision) studentParams.division = activeDivision;

      const [sessionsRes, studentsRes, shortageRes] = await Promise.all([
        listSessions().catch(() => ({ sessions: [] })),
        listStudents(studentParams).catch(() => ({ students: [] })),
        getAttendanceShortage(shortageParams).catch(() => ({
          count: 0,
          completedSessionsCount: 0,
          students: [],
        })),
      ]);

      setSessions(Array.isArray(sessionsRes?.sessions) ? sessionsRes.sessions : []);
      setStudents(Array.isArray(studentsRes?.students) ? studentsRes.students : []);
      const sCount = shortageRes?.count ?? 0;
      setShortageData({
        count: sCount,
        completedSessionsCount: shortageRes?.completedSessionsCount ?? 0,
        students: Array.isArray(shortageRes?.students) ? shortageRes.students : [],
      });
      onShortageCountChange?.(sCount);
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
    loadAnalytics();
  }, [loadAnalytics]);

  const analytics = useMemo(() => {
    const now = new Date();
    const todayClasses = sessions.filter((s) =>
      isSameCalendarDay(s.startedAt || s.createdAt, now)
    ).length;

    const sessionsWithRates = sessions.map((s) => {
      const total = Number(s.summary?.totalStudents ?? s.totalStudents ?? 0);
      const present = Number(s.summary?.presentCount ?? s.presentCount ?? 0);
      const pct =
        typeof s.summary?.attendancePercentage === "number"
          ? s.summary.attendancePercentage
          : total > 0
            ? Math.round((present / total) * 100)
            : 0;
      return {
        ...s,
        total,
        present,
        pct,
      };
    });

    const overallPct =
      sessionsWithRates.length > 0
        ? Math.round(
            sessionsWithRates.reduce((acc, s) => acc + s.pct, 0) /
              sessionsWithRates.length
          )
        : 0;

    // Compare newer half vs older half for trend badge
    let attendanceDelta = 0;
    if (sessionsWithRates.length >= 2) {
      const mid = Math.floor(sessionsWithRates.length / 2);
      const newerAvg =
        sessionsWithRates.slice(0, mid).reduce((a, b) => a + b.pct, 0) / mid;
      const olderAvg =
        sessionsWithRates.slice(mid).reduce((a, b) => a + b.pct, 0) /
        (sessionsWithRates.length - mid);
      attendanceDelta = Math.round(newerAvg - olderAvg);
    }

    const faceEnrolledCount = students.filter((s) => s.faceEnrolled).length;
    const faceReadyPct =
      students.length > 0
        ? Math.round((faceEnrolledCount / students.length) * 100)
        : 0;

    const batchKeys = new Set(
      subjectCards.map(
        (c) => `${c.department || ""}::${c.semester}::${c.division || "ALL"}`
      )
    );

    const chartSeries = [...sessionsWithRates]
      .slice(0, 10)
      .reverse();

    return {
      todayClasses,
      totalClasses: sessions.length,
      overallPct,
      attendanceDelta,
      activeBatches: Math.max(batchKeys.size, sessions.length > 0 ? 1 : 0),
      totalEnrolled: students.length,
      faceReadyPct,
      chartSeries,
      recentSessions: sessionsWithRates.slice(0, 5),
    };
  }, [sessions, students, subjectCards]);

  // SVG chart coordinate calculations
  const chartGeometry = useMemo(() => {
    const width = 680;
    const height = 220;
    const padLeft = 40;
    const padRight = 20;
    const padTop = 18;
    const padBottom = 34;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const series = analytics.chartSeries;

    const points = series.map((item, idx) => {
      const x =
        series.length === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (series.length - 1)) * plotW;
      const clampedPct = Math.max(0, Math.min(100, item.pct));
      const y = padTop + plotH - (clampedPct / 100) * plotH;
      return { x, y, item, idx };
    });

    const linePath = points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");

    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(
            padTop + plotH
          ).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + plotH).toFixed(
            1
          )} Z`
        : "";

    const thresholdY = padTop + plotH - 0.75 * plotH;

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      plotW,
      plotH,
      points,
      linePath,
      areaPath,
      thresholdY,
    };
  }, [analytics.chartSeries]);

  const activeHoveredPoint =
    hoveredIdx !== null ? chartGeometry.points[hoveredIdx] || null : null;

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <span className="eyebrow-pill">Executive Analytics</span>
          <h1>Welcome back, {faculty?.fullName || faculty?.name || "Faculty"}</h1>
          <p className="subtitle">
            Real-time biometric attendance velocity, batch health, and 1-click lecture launch across your assigned divisions.
          </p>
        </div>

        <div className="header-actions flex-row">
          <button
            type="button"
            className="btn btn-outline"
            onClick={loadAnalytics}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "spin" : ""} />
            Sync Metrics
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate("session")}
          >
            <Play size={15} />
            Open Live Kiosk
          </button>
        </div>
      </div>

      {/* 4 Executive KPI Cards with Trend Badges */}
      <div className="saas-kpi-grid">
        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Overall Attendance %</span>
            <div className="kpi-icon kpi-indigo">
              <Activity size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{analytics.overallPct}%</strong>
            <span
              className={`trend-badge ${
                analytics.attendanceDelta >= 0 ? "trend-up" : "trend-down"
              }`}
            >
              {analytics.attendanceDelta >= 0 ? (
                <TrendingUp size={12} />
              ) : (
                <TrendingDown size={12} />
              )}
              {analytics.attendanceDelta >= 0
                ? `+${analytics.attendanceDelta}%`
                : `${analytics.attendanceDelta}%`}
            </span>
          </div>
          <span className="saas-kpi-foot">
            Across {analytics.totalClasses} recorded lecture
            {analytics.totalClasses === 1 ? "" : "s"}
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Active Batches</span>
            <div className="kpi-icon kpi-blue">
              <Layers size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{analytics.activeBatches}</strong>
            <span className="trend-badge trend-neutral">
              <GraduationCap size={12} />
              {analytics.totalEnrolled} students
            </span>
          </div>
          <span className="saas-kpi-foot">
            {analytics.faceReadyPct}% biometric face-enrolled in active batch
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Today&apos;s Classes</span>
            <div className="kpi-icon kpi-green">
              <CalendarCheck2 size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{analytics.todayClasses}</strong>
            <span className="trend-badge trend-up">
              {subjectCards.length} assigned
            </span>
          </div>
          <span className="saas-kpi-foot">
            {analytics.todayClasses > 0
              ? "Sessions synced to MongoDB Atlas"
              : "Ready to launch today's first session"}
          </span>
        </div>

        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">Students Below 75% Risk</span>
            <div className="kpi-icon kpi-red">
              <ShieldAlert size={18} />
            </div>
          </div>
          <div className="saas-kpi-value-row">
            <strong className="saas-kpi-value">{shortageData.count}</strong>
            <button
              type="button"
              className={`trend-badge ${
                shortageData.count > 0 ? "trend-down" : "trend-up"
              }`}
              onClick={() => onNavigate("alerts")}
            >
              {shortageData.count > 0 ? (
                <>
                  <AlertTriangle size={12} />
                  Review Risk
                </>
              ) : (
                "All Compliant"
              )}
            </button>
          </div>
          <span className="saas-kpi-foot">
            Evaluated over {shortageData.completedSessionsCount} completed session
            {shortageData.completedSessionsCount === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {/* Interactive Attendance Trend Chart + 1-Click Start Scheduled Class */}
      <div className="dashboard-main-grid">
        <div className="card chart-card">
          <div className="card-header space-between">
            <div>
              <h2>Attendance Trend Across Recent Sessions</h2>
              <p className="muted-note">
                Hover or focus any session point to inspect attendance rate against the 75% compliance benchmark.
              </p>
            </div>
            <span className="hint-pill">75% Min Target</span>
          </div>

          {chartGeometry.points.length === 0 ? (
            <div className="empty-state chart-empty">
              <p>
                No completed sessions yet. Launch a class from the right panel to populate live attendance trend analytics.
              </p>
            </div>
          ) : (
            <div className="trend-chart-wrap">
              <svg
                viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                className="trend-chart-svg"
                role="img"
                aria-label="Attendance percentage trend across recent sessions"
              >
                <defs>
                  <linearGradient id="attendanceAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[0, 25, 50, 75, 100].map((tick) => {
                  const y =
                    chartGeometry.padTop +
                    chartGeometry.plotH -
                    (tick / 100) * chartGeometry.plotH;
                  return (
                    <g key={tick}>
                      <line
                        x1={chartGeometry.padLeft}
                        x2={chartGeometry.width - chartGeometry.padRight}
                        y1={y}
                        y2={y}
                        className={tick === 75 ? "chart-threshold-line" : "chart-grid-line"}
                      />
                      <text
                        x={chartGeometry.padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="chart-axis-text"
                      >
                        {tick}%
                      </text>
                    </g>
                  );
                })}

                {chartGeometry.points.length > 1 && (
                  <>
                    <path d={chartGeometry.areaPath} fill="url(#attendanceAreaGrad)" />
                    <path
                      d={chartGeometry.linePath}
                      fill="none"
                      stroke="var(--primary)"
                      strokeWidth="2.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {chartGeometry.points.map(({ x, y, item, idx }) => {
                  const isHovered = hoveredIdx === idx;
                  return (
                    <g key={item._id || idx}>
                      <text
                        x={x}
                        y={chartGeometry.height - 8}
                        textAnchor="middle"
                        className="chart-axis-text"
                      >
                        {item.subjectCode || formatShortDate(item.startedAt)}
                      </text>
                      <circle
                        cx={x}
                        cy={y}
                        r={isHovered ? 7 : 4.5}
                        className={`chart-dot ${
                          item.pct < 75 ? "is-warning" : ""
                        } ${isHovered ? "is-active" : ""}`}
                        tabIndex={0}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        onFocus={() => setHoveredIdx(idx)}
                        onBlur={() => setHoveredIdx(null)}
                      />
                    </g>
                  );
                })}
              </svg>

              {activeHoveredPoint && (
                <div className="chart-tooltip">
                  <strong>
                    {activeHoveredPoint.item.subjectCode} •{" "}
                    {formatShortDate(activeHoveredPoint.item.startedAt)}
                  </strong>
                  <span className="mono">
                    {activeHoveredPoint.item.present}/{activeHoveredPoint.item.total} present (
                    {activeHoveredPoint.item.pct}%)
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 1-Click Start Scheduled Class Cards */}
        <div className="card">
          <div className="card-header space-between">
            <div>
              <h2>Start Scheduled Class</h2>
              <p className="muted-note">1-click biometric kiosk launch</p>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={onOpenProfile}
            >
              <Plus size={14} />
              Edit Subjects
            </button>
          </div>

          {subjectCards.length === 0 ? (
            <div className="empty-state">
              <p>
                No subjects assigned yet. Add your teaching schedule in your Faculty Profile to enable 1-click class launch.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onOpenProfile}
              >
                <Plus size={14} />
                Add Assigned Subject
              </button>
            </div>
          ) : (
            <div className="scheduled-class-list">
              {subjectCards.map((card) => {
                const key = buildSubjectKey(card);
                return (
                  <div key={key} className="scheduled-class-card">
                    <div className="scheduled-class-info">
                      <div className="scheduled-class-title">
                        <BookOpen size={15} />
                        <strong>{card.subjectCode}</strong>
                        <span className="scheduled-meta-pill">
                          Sem {card.semester} • Div {card.division || "ALL"}
                        </span>
                      </div>
                      <span className="scheduled-class-sub">
                        {card.subjectName || card.department || "Assigned Subject"}
                        {card.classroom ? ` • Room ${card.classroom}` : ""}
                      </span>
                    </div>

                    <div className="scheduled-class-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onStartScheduledClass(card)}
                      >
                        <Play size={13} />
                        Start Class
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Sessions Snapshot */}
      <div className="card">
        <div className="card-header space-between">
          <h2>Recent Sessions</h2>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => onNavigate("records")}
          >
            View All Records
            <ArrowUpRight size={14} />
          </button>
        </div>

        {analytics.recentSessions.length === 0 ? (
          <p className="muted-note">No recorded classes yet.</p>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Subject</th>
                  <th>Batch</th>
                  <th>Classroom</th>
                  <th>Present</th>
                  <th>Rate</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {analytics.recentSessions.map((s) => (
                  <tr key={s._id}>
                    <td>{formatShortDate(s.startedAt || s.createdAt)}</td>
                    <td className="font-medium">{s.subjectCode}</td>
                    <td>
                      {s.department} • Sem {s.semester} • Div {s.division || "ALL"}
                    </td>
                    <td className="mono">{s.classroom || "—"}</td>
                    <td className="mono">
                      {s.present} / {s.total}
                    </td>
                    <td>
                      <span
                        className={`status-badge ${
                          s.pct >= 75 ? "status-present" : "status-absent"
                        }`}
                      >
                        {s.pct}%
                      </span>
                    </td>
                    <td>
                      <span className="hint-pill">{s.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
