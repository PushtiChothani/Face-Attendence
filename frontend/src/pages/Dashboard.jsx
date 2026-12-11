import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck2,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Coffee,
  GraduationCap,
  Layers,
  Lock,
  MapPin,
  Play,
  Radio,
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
import ExtraLectureModal from "../components/ExtraLectureModal";
import { useRealtimeSchedule } from "../context/RealtimeScheduleContext";
import {
  formatFullDayDate,
  LUNCH_BREAK,
  formatTime12Hour,
  getSlotTimeWindowStatus,
  parseTimeToMinutes,
} from "../utils/scheduleSlots";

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

  const [sessions, setSessions] = useState([]);
  const [students, setStudents] = useState([]);
  const {
    now: nowClock,
    todaySchedule,
    todayFormatted,
    isSameDayEditOpen,
    isPostCollegeEditWindow,
    syncTick,
    refreshSchedule,
  } = useRealtimeSchedule();
  const [scheduleScopeFilter, setScheduleScopeFilter] = useState("ALL"); // "ALL" | "SEMESTER"
  const [extraModalOpen, setExtraModalOpen] = useState(false);
  const [selectedSemester, setSelectedSemester] = useState(() => activeSemester || "");
  const [shortageData, setShortageData] = useState({
    count: 0,
    completedSessionsCount: 0,
    students: [],
  });
  const [loading, setLoading] = useState(true);
  const [hoveredIdx, setHoveredIdx] = useState(null);

  // Sync selectedSemester when active workspace switches semester
  useEffect(() => {
    if (activeSemester) {
      setSelectedSemester(activeSemester);
    }
  }, [activeSemester]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const targetSemester = selectedSemester || activeSemester;
      const shortageParams = {};
      if (activeDepartment) shortageParams.department = activeDepartment;
      if (targetSemester) shortageParams.semester = targetSemester;

      const studentParams = {};
      if (activeDepartment) studentParams.department = activeDepartment;
      if (targetSemester) studentParams.semester = targetSemester;

      const [sessionsRes, studentsRes, shortageRes] = await Promise.all([
        listSessions().catch(() => ({ sessions: [] })),
        listStudents(studentParams).catch(() => ({ students: [] })),
        getAttendanceShortage(shortageParams).catch(() => ({
          count: 0,
          completedSessionsCount: 0,
          students: [],
        })),
        refreshSchedule(),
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
    selectedSemester,
    refreshSchedule,
    onShortageCountChange,
  ]);

  // Keep session metrics and attendance counts synced in real time with background 15s poll
  useEffect(() => {
    if (syncTick <= 0) return;
    listSessions()
      .then((res) => {
        if (Array.isArray(res?.sessions)) {
          setSessions(res.sessions);
        }
      })
      .catch(() => {});
  }, [syncTick]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const analytics = useMemo(() => {
    const now = new Date();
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
        semesterNum: Number(s.semester) || 0,
        total,
        present,
        pct,
      };
    });

    // Aggregate per-semester stats for comparison strip
    const semStatsMap = new Map();
    for (const s of sessionsWithRates) {
      if (s.semesterNum <= 0) continue;
      if (!semStatsMap.has(s.semesterNum)) {
        semStatsMap.set(s.semesterNum, {
          semester: s.semesterNum,
          sessionsCount: 0,
          pctSum: 0,
        });
      }
      const entry = semStatsMap.get(s.semesterNum);
      entry.sessionsCount += 1;
      entry.pctSum += s.pct;
    }

    // Ensure assigned subject semesters appear in pills even before sessions exist
    for (const card of subjectCards) {
      const semNum = Number(card.semester) || 0;
      if (semNum > 0 && !semStatsMap.has(semNum)) {
        semStatsMap.set(semNum, {
          semester: semNum,
          sessionsCount: 0,
          pctSum: 0,
        });
      }
    }

    const semesterBreakdown = Array.from(semStatsMap.values())
      .map((entry) => {
        const avgPct =
          entry.sessionsCount > 0
            ? Math.round(entry.pctSum / entry.sessionsCount)
            : 0;
        return {
          semester: entry.semester,
          sessionsCount: entry.sessionsCount,
          avgPct,
          healthy: entry.sessionsCount === 0 || avgPct >= 75,
        };
      })
      .sort((a, b) => a.semester - b.semester);

    const availableSemesters = semesterBreakdown.map((item) => item.semester);
    const resolvedSemester =
      selectedSemester && Number(selectedSemester) > 0
        ? Number(selectedSemester)
        : availableSemesters[0] || 0;

    const semesterSessions = resolvedSemester
      ? sessionsWithRates.filter((s) => s.semesterNum === resolvedSemester)
      : sessionsWithRates;

    const todayClasses = semesterSessions.filter((s) =>
      isSameCalendarDay(s.startedAt || s.createdAt, now)
    ).length;

    const overallPct =
      semesterSessions.length > 0
        ? Math.round(
            semesterSessions.reduce((acc, s) => acc + s.pct, 0) /
              semesterSessions.length
          )
        : 0;

    // Compare newer half vs older half within the selected semester
    let attendanceDelta = 0;
    if (semesterSessions.length >= 2) {
      const mid = Math.floor(semesterSessions.length / 2);
      const newerAvg =
        semesterSessions.slice(0, mid).reduce((a, b) => a + b.pct, 0) / mid;
      const olderAvg =
        semesterSessions.slice(mid).reduce((a, b) => a + b.pct, 0) /
        (semesterSessions.length - mid);
      attendanceDelta = Math.round(newerAvg - olderAvg);
    }

    const faceEnrolledCount = students.filter((s) => s.faceEnrolled).length;
    const faceReadyPct =
      students.length > 0
        ? Math.round((faceEnrolledCount / students.length) * 100)
        : 0;

    const semSubjectCards = resolvedSemester
      ? subjectCards.filter((c) => Number(c.semester) === resolvedSemester)
      : subjectCards;

    const batchKeys = new Set(
      semSubjectCards.map(
        (c) => `${c.department || ""}::${c.semester}::${c.division || "ALL"}`
      )
    );

    const chartSeries = [...semesterSessions]
      .slice(0, 10)
      .reverse();

    return {
      resolvedSemester,
      availableSemesters,
      semesterBreakdown,
      todayClasses,
      semSessionCount: semesterSessions.length,
      overallPct,
      attendanceDelta,
      activeBatches: Math.max(batchKeys.size, semesterSessions.length > 0 ? 1 : 0),
      assignedSemSubjects: semSubjectCards.length || subjectCards.length,
      totalEnrolled: students.length,
      faceReadyPct,
      chartSeries,
      recentSessions: semesterSessions.slice(0, 5),
    };
  }, [sessions, students, subjectCards, selectedSemester]);

  useEffect(() => {
    setHoveredIdx(null);
  }, [analytics.resolvedSemester]);

  function handleSelectSemester(semNum) {
    setSelectedSemester(String(semNum));
  }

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

        <div className="header-actions flex-row wrap-row">
          {analytics.availableSemesters.length > 0 && (
            <div className="semester-pills-bar" role="group" aria-label="Select dashboard semester">
              {analytics.availableSemesters.map((sem) => {
                const isActive = analytics.resolvedSemester === sem;
                return (
                  <button
                    key={sem}
                    type="button"
                    className={`semester-pill-btn ${isActive ? "active" : ""}`}
                    onClick={() => handleSelectSemester(sem)}
                    aria-pressed={isActive}
                  >
                    Sem {sem}
                  </button>
                );
              })}
            </div>
          )}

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

      {(isPostCollegeEditWindow ||
        (isSameDayEditOpen &&
          (analytics.todayClasses > 0 ||
            todaySchedule.slots.some((s) => s.sessionRecorded)))) && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <Clock size={18} />
            <span>
              <strong>Same-Day Attendance Editing Open Until 6:00 PM ({todayFormatted}):</strong>{" "}
              You can review or edit attendance for today&apos;s earlier lectures inside Class Records until 6:00 PM.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => onNavigate("records")}
          >
            Open Class Records
          </button>
        </div>
      )}

      {/* 4 Executive KPI Cards with Trend Badges */}
      <div className="saas-kpi-grid">
        <div className="saas-kpi-card">
          <div className="saas-kpi-top">
            <span className="saas-kpi-label">
              {analytics.resolvedSemester
                ? `Sem ${analytics.resolvedSemester} Attendance %`
                : "Overall Attendance %"}
            </span>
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
            Across {analytics.semSessionCount} recorded{" "}
            {analytics.resolvedSemester ? `Sem ${analytics.resolvedSemester} ` : ""}
            lecture{analytics.semSessionCount === 1 ? "" : "s"}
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
              {analytics.assignedSemSubjects} assigned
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

      {/* Semester-Wise Attendance Overview Strip */}
      {analytics.semesterBreakdown.length > 0 && (
        <div className="card semester-overview-section">
          <div className="card-header space-between wrap-row">
            <div>
              <h2>Semester-Wise Attendance Overview</h2>
              <p className="muted-note">
                Click any semester card to inspect its dedicated attendance KPIs and session trend.
              </p>
            </div>
            <span className="hint-pill">
              {analytics.semesterBreakdown.length} Active Semester
              {analytics.semesterBreakdown.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="semester-comparison-grid">
            {analytics.semesterBreakdown.map((item) => {
              const isSelected = analytics.resolvedSemester === item.semester;
              return (
                <button
                  key={item.semester}
                  type="button"
                  className={`semester-overview-card ${isSelected ? "is-selected" : ""}`}
                  onClick={() => handleSelectSemester(item.semester)}
                  aria-pressed={isSelected}
                >
                  <div className="sem-card-top">
                    <span className="sem-card-title">Sem {item.semester}</span>
                    <span
                      className={`sem-health-badge ${
                        item.sessionsCount === 0
                          ? "badge-muted"
                          : item.healthy
                            ? "badge-success"
                            : "badge-warning"
                      }`}
                    >
                      {item.sessionsCount === 0 ? (
                        "No Lectures"
                      ) : item.healthy ? (
                        <>
                          <CheckCircle2 size={11} />
                          &ge;75% Healthy
                        </>
                      ) : (
                        <>
                          <AlertTriangle size={11} />
                          &lt;75% Attention
                        </>
                      )}
                    </span>
                  </div>

                  <div className="sem-card-metrics">
                    <strong className="sem-card-pct">{item.avgPct}%</strong>
                    <span className="sem-card-count">
                      {item.sessionsCount} lecture{item.sessionsCount === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="sem-card-bar-track">
                    <div
                      className={`sem-card-bar-fill ${
                        item.avgPct >= 75 ? "fill-success" : "fill-warning"
                      }`}
                      style={{ width: `${Math.min(100, item.avgPct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Attendance Trend Chart + 1-Click Start Scheduled Class */}
      <div className="dashboard-main-grid">
        <div className="card chart-card">
          <div className="card-header space-between">
            <div>
              <h2>
                Attendance Trend Across Recent Sessions
                {analytics.resolvedSemester ? ` — Sem ${analytics.resolvedSemester}` : ""}
              </h2>
              <p className="muted-note">
                {analytics.resolvedSemester
                  ? `Showing recent Sem ${analytics.resolvedSemester} lectures against the 75% compliance benchmark.`
                  : "Hover or focus any session point to inspect attendance rate against the 75% compliance benchmark."}
              </p>
            </div>
            <span className="hint-pill">75% Min Target</span>
          </div>

          {chartGeometry.points.length === 0 ? (
            <div className="empty-state chart-empty">
              <p>
                {analytics.resolvedSemester
                  ? `No completed sessions recorded for Sem ${analytics.resolvedSemester} yet. Launch a class from the right panel to populate trend analytics.`
                  : "No completed sessions yet. Launch a class from the right panel to populate live attendance trend analytics."}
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

        {/* Right Card: Real-Time Today's Schedule & Time-Gated Start Class */}
        <div className="card">
          <div className="card-header space-between wrap-row">
            <div>
              <h2 className="flex-row wrap-row">
                <Clock size={18} />
                <span>
                  Today&apos;s Schedule — {todayFormatted || formatFullDayDate(nowClock)}
                </span>
                <span className="live-clock-pill">
                  {nowClock.toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </h2>
              <p className="muted-note">
                Time-gated lecture feed synced from HOD Master Timetable (09:00 AM – 05:00 PM)
              </p>
            </div>

            <div className="flex-row">
              {todaySchedule.demoTimeLockBypass && (
                <span className="demo-bypass-pill">Demo Bypass ON</span>
              )}
              {analytics.resolvedSemester > 0 && todaySchedule.slots.length > 0 && (
                <button
                  type="button"
                  className="btn btn-outline btn-xs"
                  onClick={() =>
                    setScheduleScopeFilter((prev) =>
                      prev === "ALL" ? "SEMESTER" : "ALL"
                    )
                  }
                >
                  {scheduleScopeFilter === "ALL"
                    ? `All Today (${todaySchedule.slots.length})`
                    : `Sem ${analytics.resolvedSemester} Only`}
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setExtraModalOpen(true)}
              >
                <CalendarPlus size={14} />
                Arrange Extra Lecture
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => onNavigate("timetable")}
              >
                <CalendarDays size={14} />
                Full Timetable
              </button>
            </div>
          </div>

          {(() => {
            const visibleTodaySlots =
              scheduleScopeFilter === "SEMESTER" && analytics.resolvedSemester
                ? todaySchedule.slots.filter(
                    (s) => Number(s.semester) === analytics.resolvedSemester
                  )
                : todaySchedule.slots;

            if (visibleTodaySlots.length === 0) {
              return (
                <div className="empty-state">
                  <p>
                    {todaySchedule.dayOfWeek === "SUN"
                      ? "Sunday — No regular classes scheduled today."
                      : scheduleScopeFilter === "SEMESTER" &&
                          todaySchedule.slots.length > 0
                        ? `No lectures scheduled for Sem ${analytics.resolvedSemester} today. Switch to "All Today" to view your other lectures.`
                        : "No published lectures scheduled for you today."}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onNavigate("timetable")}
                  >
                    <CalendarDays size={14} />
                    View Weekly Timetable
                  </button>
                </div>
              );
            }

            const morningSlots = visibleTodaySlots.filter(
              (s) => (parseTimeToMinutes(s.startTime) ?? 0) < 12 * 60
            );
            const afternoonSlots = visibleTodaySlots.filter(
              (s) => (parseTimeToMinutes(s.startTime) ?? 0) >= 12 * 60
            );

            const renderSlotCard = (slot) => {
              const isExtra = Boolean(
                slot.isExtra || slot.isExtraLecture || slot.specificDate
              );
              const winStatus = getSlotTimeWindowStatus(slot, nowClock);
              const isLive = winStatus === "LIVE_NOW";
              const isOpenUntilSix = winStatus === "OPEN_UNTIL_6PM";
              const isOpen = isLive || isOpenUntilSix;
              const isUpcoming = winStatus === "UPCOMING";
              const formattedStart = formatTime12Hour(slot.startTime);
              const formattedEnd = formatTime12Hour(slot.endTime);

              return (
                <div
                  key={slot._id || `${slot.dayOfWeek}-${slot.slotIndex}-${slot.subjectCode}`}
                  className={`scheduled-class-card ${
                    isExtra ? "is-extra-lecture" : ""
                  } ${
                    isOpen ? "is-live-slot" : isUpcoming ? "is-upcoming-slot" : "is-ended-slot"
                  }`}
                >
                  <div className="scheduled-class-info">
                    <div className="scheduled-class-title">
                      <span className="slot-time-tag mono">
                        {formattedStart} – {formattedEnd}
                      </span>
                      <strong>{slot.subjectCode}</strong>
                      <span className="scheduled-meta-pill">
                        Sem {slot.semester} • Div {slot.division || "ALL"}
                      </span>
                      {isExtra && (
                        <span className="extra-lecture-card-stamp inline-stamp">
                          ★ EXTRA LECTURE • Today Only
                        </span>
                      )}
                      {isLive ? (
                        <span className="live-now-badge">
                          <Radio size={11} />
                          LIVE NOW
                        </span>
                      ) : isOpenUntilSix ? (
                        <span className="grace-status-pill">
                          <Clock size={11} />
                          Open until 6:00 PM
                        </span>
                      ) : null}
                    </div>
                    <span className="scheduled-class-sub">
                      {slot.subjectName || "Scheduled Lecture"}
                      {slot.room ? (
                        <span className="slot-room-inline">
                          {" "}
                          • <MapPin size={11} /> {slot.room}
                        </span>
                      ) : null}
                    </span>
                  </div>

                  <div className="scheduled-class-actions">
                    {isOpen ? (
                      <button
                        type="button"
                        className="btn btn-emerald btn-sm btn-take-attendance"
                        onClick={() => onStartScheduledClass(slot)}
                      >
                        <Play size={13} />
                        Take Attendance
                      </button>
                    ) : isUpcoming ? (
                      <button
                        type="button"
                        className="btn btn-slot-locked btn-sm"
                        disabled
                        title={`Locked until ${formattedStart}`}
                      >
                        <Lock size={12} />
                        Starts at {formattedStart}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-slot-ended btn-sm"
                        disabled
                      >
                        <Lock size={12} />
                        Locked (6:00 PM Cutoff)
                      </button>
                    )}
                  </div>
                </div>
              );
            };

            return (
              <div className="scheduled-class-list">
                {morningSlots.map(renderSlotCard)}

                <div className="lunch-break-card">
                  <Coffee size={15} />
                  <div>
                    <strong>{LUNCH_BREAK.title}</strong>
                    <span>{LUNCH_BREAK.label}</span>
                  </div>
                </div>

                {afternoonSlots.map(renderSlotCard)}
              </div>
            );
          })()}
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

      <ExtraLectureModal
        faculty={faculty}
        activeSubject={activeSubject}
        isOpen={extraModalOpen}
        onClose={() => setExtraModalOpen(false)}
        onBooked={() => refreshSchedule()}
      />
    </div>
  );
}
