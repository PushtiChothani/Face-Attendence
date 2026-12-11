import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Lock,
  Menu,
  Moon,
  Plus,
  ScanFace,
  Sun,
  X,
} from "lucide-react";
import {
  clearStoredAuth,
  getAttendanceShortage,
  getFacultyProfile,
  getHodLectureCompliance,
  getStoredAuthToken,
  getStoredFacultyUser,
  setStoredAuth,
  setUnauthorizedHandler,
} from "./api/client";
import FacultyProfileModal from "./components/FacultyProfileModal";
import Sidebar from "./components/Sidebar";
import {
  RealtimeScheduleProvider,
  useRealtimeSchedule,
} from "./context/RealtimeScheduleContext";
import AttendanceRecords from "./pages/AttendanceRecords";
import Dashboard from "./pages/Dashboard";
import DetentionAlerts from "./pages/DetentionAlerts";
import EnrollStudent from "./pages/EnrollStudent";
import FacultyAuth from "./pages/FacultyAuth";
import HodDashboard from "./pages/HodDashboard";
import InstitutionSettings from "./pages/InstitutionSettings";
import LiveSession from "./pages/LiveSession";
import StudentSelfEnroll from "./pages/StudentSelfEnroll";
import Timetable from "./pages/Timetable";
import {
  applyAccentTokens,
  applyColorSchemePreference,
  buildSubjectKey,
  getStoredColorScheme,
  getSystemPrefersDark,
  loadBranding,
  resolveEffectiveScheme,
  saveBranding,
  syncDocumentBranding,
} from "./utils/branding";
import { sortSubjects } from "./utils/subjects";

const PAGE_TITLES = {
  dashboard: "Dashboard Overview",
  session: "Live Attendance Kiosk",
  enroll: "Student Registry",
  timetable: "Clash-Free Timetable",
  records: "Class Records",
  alerts: "Detention & Alerts",
  hod: "Department Faculty Directory",
  settings: "Institution Settings",
};

function TopbarKioskButton({ onOpenKiosk }) {
  const { kioskLocked } = useRealtimeSchedule();

  return (
    <button
      type="button"
      className={`btn btn-sm ${kioskLocked ? "btn-kiosk-locked" : "btn-primary"}`}
      onClick={onOpenKiosk}
      disabled={kioskLocked}
      title={
        kioskLocked
          ? "Available only during your scheduled or extra lecture slot"
          : "Open Live Attendance Kiosk"
      }
    >
      {kioskLocked ? <Lock size={14} /> : <ScanFace size={14} />}
      Live Kiosk
    </button>
  );
}

export default function App() {
  const isStudentSelfEnrollRoute =
    typeof window !== "undefined" &&
    window.location.pathname.replace(/\/+$/, "") === "/student-enroll";

  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [branding, setBranding] = useState(() => loadBranding());
  const [colorSchemePref, setColorSchemePref] = useState(() => getStoredColorScheme());
  const [systemPrefersDark, setSystemPrefersDark] = useState(() => getSystemPrefersDark());

  const [faculty, setFaculty] = useState(() =>
    getStoredAuthToken() ? getStoredFacultyUser() : null
  );
  const [checkingAuth, setCheckingAuth] = useState(() => Boolean(getStoredAuthToken()));

  const [selectedSubjectKey, setSelectedSubjectKey] = useState("");
  const [hodDepartmentSubjects, setHodDepartmentSubjects] = useState([]);
  const [kioskSubjectOverride, setKioskSubjectOverride] = useState(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileSaveToast, setProfileSaveToast] = useState("");
  const profileToastTimerRef = useRef(null);
  const [shortageCount, setShortageCount] = useState(0);

  useEffect(() => {
    return () => {
      if (profileToastTimerRef.current) {
        clearTimeout(profileToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    applyAccentTokens(branding.accentId);
    syncDocumentBranding(branding);
  }, [branding]);

  useEffect(() => {
    applyColorSchemePreference(colorSchemePref);
  }, [colorSchemePref]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handleMediaChange = (e) => setSystemPrefersDark(e.matches);
    mq.addEventListener("change", handleMediaChange);

    const handleStorage = (e) => {
      if (e.key === "color-scheme") {
        setColorSchemePref(getStoredColorScheme());
      } else if (e.key === "classroom_attendance_institution_branding") {
        setBranding(loadBranding());
      }
    };
    window.addEventListener("storage", handleStorage);

    return () => {
      mq.removeEventListener("change", handleMediaChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const effectiveScheme = resolveEffectiveScheme(colorSchemePref);

  const handleToggleTheme = useCallback(() => {
    const target = effectiveScheme === "dark" ? "light" : "dark";
    const systemScheme = systemPrefersDark ? "dark" : "light";
    // Follow two-state toggle semantics: revert to system when target matches OS preference
    setColorSchemePref(target === systemScheme ? "system" : target);
  }, [effectiveScheme, systemPrefersDark]);

  const handleSaveBranding = useCallback((nextBranding) => {
    const saved = saveBranding(nextBranding);
    setBranding(saved);
    return saved;
  }, []);

  const handleSignOut = useCallback(() => {
    clearStoredAuth();
    setFaculty(null);
    setSelectedSubjectKey("");
    setProfileModalOpen(false);
    setShortageCount(0);
    setActiveTab("dashboard");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleSignOut);
    return () => setUnauthorizedHandler(null);
  }, [handleSignOut]);

  useEffect(() => {
    const token = getStoredAuthToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }

    let cancelled = false;
    getFacultyProfile()
      .then((data) => {
        if (cancelled) return;
        if (data?.faculty) {
          setFaculty(data.faculty);
          setStoredAuth(token, data.faculty);
        }
      })
      .catch(() => {
        if (!cancelled) {
          handleSignOut();
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingAuth(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [handleSignOut]);

  const subjectCards = useMemo(() => {
    const raw = Array.isArray(faculty?.subjects) ? faculty.subjects : [];
    return sortSubjects(
      raw.map((sub) => ({
        ...sub,
        department: sub.department || faculty?.department || "",
        division: sub.division || "ALL",
        classroom: sub.classroom || "",
      }))
    );
  }, [faculty]);

  // For HODs, also load department-wide subjects so the workspace switcher can cascade Odd/Even across all semesters
  useEffect(() => {
    if (!faculty || String(faculty.role || "").toUpperCase() !== "HOD") {
      setHodDepartmentSubjects([]);
      return undefined;
    }
    let cancelled = false;
    getHodLectureCompliance()
      .then((data) => {
        if (cancelled) return;
        const rows = Array.isArray(data?.compliance) ? data.compliance : [];
        const normalized = rows.map((row) => ({
          semester: Number(row.semester),
          department: row.department || faculty.department || "",
          division: row.division || "ALL",
          subjectCode: row.subjectCode,
          subjectName: row.subjectName || "",
          classroom: row.classroom || "",
        }));
        setHodDepartmentSubjects(sortSubjects(normalized));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [faculty]);

  const workspaceSubjects = useMemo(() => {
    if (String(faculty?.role || "").toUpperCase() !== "HOD") {
      return subjectCards;
    }
    const merged = new Map();
    for (const item of [...subjectCards, ...hodDepartmentSubjects]) {
      const key = buildSubjectKey(item);
      if (!merged.has(key)) {
        merged.set(key, item);
      }
    }
    return sortSubjects(Array.from(merged.values()));
  }, [faculty?.role, subjectCards, hodDepartmentSubjects]);

  useEffect(() => {
    if (workspaceSubjects.length === 0) {
      setSelectedSubjectKey("");
      return;
    }
    const stillExists = workspaceSubjects.some(
      (s) => buildSubjectKey(s) === selectedSubjectKey
    );
    if (!stillExists) {
      const fallback = subjectCards[0] || workspaceSubjects[0];
      setSelectedSubjectKey(buildSubjectKey(fallback));
    }
  }, [workspaceSubjects, subjectCards, selectedSubjectKey]);

  const activeSubject = useMemo(() => {
    if (kioskSubjectOverride && activeTab === "session") {
      return kioskSubjectOverride;
    }
    if (workspaceSubjects.length === 0) return null;
    return (
      workspaceSubjects.find((s) => buildSubjectKey(s) === selectedSubjectKey) ||
      subjectCards[0] ||
      workspaceSubjects[0]
    );
  }, [
    workspaceSubjects,
    subjectCards,
    selectedSubjectKey,
    kioskSubjectOverride,
    activeTab,
  ]);

  // Keep sidebar shortage badge fresh across active workspace changes
  useEffect(() => {
    if (!faculty) return undefined;
    let cancelled = false;
    const params = {};
    if (activeSubject?.department || faculty.department) {
      params.department = activeSubject?.department || faculty.department;
    }
    if (activeSubject?.semester) params.semester = String(activeSubject.semester);
    if (activeSubject?.division) params.division = activeSubject.division;
    if (activeSubject?.subjectCode) params.subjectCode = activeSubject.subjectCode;

    getAttendanceShortage(params)
      .then((data) => {
        if (!cancelled) {
          setShortageCount(data?.count ?? 0);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [faculty, activeSubject]);

  function handleAuthenticated(loggedInFaculty) {
    setFaculty(loggedInFaculty);
    const first = Array.isArray(loggedInFaculty?.subjects)
      ? loggedInFaculty.subjects[0]
      : null;
    setSelectedSubjectKey(
      first
        ? buildSubjectKey({
            ...first,
            department: first.department || loggedInFaculty.department || "",
            division: first.division || "ALL",
          })
        : ""
    );
    setActiveTab("dashboard");
  }

  function handleProfileUpdated(updatedFaculty) {
    const token = getStoredAuthToken();
    setStoredAuth(token, updatedFaculty);
    setFaculty(updatedFaculty);
    setProfileModalOpen(false);
    setProfileSaveToast("Faculty profile & teaching assignments saved");
    if (profileToastTimerRef.current) {
      clearTimeout(profileToastTimerRef.current);
    }
    profileToastTimerRef.current = setTimeout(() => {
      setProfileSaveToast("");
      profileToastTimerRef.current = null;
    }, 4000);
  }

  function handleStartScheduledClass(card) {
    if (card) {
      setKioskSubjectOverride({
        semester: Number(card.semester),
        department: card.department || faculty?.department || "",
        division: card.division || "ALL",
        subjectCode: card.subjectCode,
        subjectName: card.subjectName || "",
        classroom: card.classroom || card.room || "",
      });
      const matched = subjectCards.find(
        (s) =>
          String(s.subjectCode).toUpperCase() ===
            String(card.subjectCode).toUpperCase() &&
          Number(s.semester) === Number(card.semester)
      );
      if (matched) {
        setSelectedSubjectKey(buildSubjectKey(matched));
      }
    }
    setActiveTab("session");
  }

  if (isStudentSelfEnrollRoute) {
    return <StudentSelfEnroll />;
  }

  if (checkingAuth) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <p className="muted-note">Verifying faculty session...</p>
        </div>
      </div>
    );
  }

  if (!faculty) {
    return <FacultyAuth onAuthenticated={handleAuthenticated} branding={branding} />;
  }

  return (
    <RealtimeScheduleProvider faculty={faculty}>
      <div
        className={`saas-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
      >
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        branding={branding}
        faculty={faculty}
        subjectCards={workspaceSubjects}
        activeSubject={activeSubject}
        onSelectSubjectKey={(key) => {
          setKioskSubjectOverride(null);
          setSelectedSubjectKey(key);
        }}
        onOpenProfile={() => setProfileModalOpen(true)}
        onSignOut={handleSignOut}
        shortageCount={shortageCount}
      />

      <div className="saas-main-column">
        <header className="saas-topbar">
          <div className="saas-topbar-left">
            <button
              type="button"
              className="topbar-menu-btn mobile-only"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu size={18} />
            </button>

            <div className="topbar-breadcrumb">
              <span className="topbar-org">{branding.institutionName}</span>
              <span className="topbar-sep">/</span>
              <span className="topbar-page">{PAGE_TITLES[activeTab] || "Workspace"}</span>
            </div>
          </div>

          <div className="saas-topbar-right">
            {activeSubject ? (
              <div className="topbar-workspace-chip">
                <span className="topbar-chip-dot" />
                <strong>{activeSubject.subjectCode}</strong>
                <span>
                  Sem {activeSubject.semester} • Div {activeSubject.division || "ALL"}
                </span>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setProfileModalOpen(true)}
              >
                <Plus size={14} />
                Assign Subject
              </button>
            )}

            <button
              type="button"
              className="theme-toggle-btn"
              onClick={handleToggleTheme}
              aria-label={
                effectiveScheme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
              title={
                effectiveScheme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
            >
              {effectiveScheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
              <span className="theme-toggle-text">
                {effectiveScheme === "dark" ? "Light" : "Dark"}
              </span>
            </button>

            {activeTab !== "session" && (
              <TopbarKioskButton onOpenKiosk={() => setActiveTab("session")} />
            )}
          </div>
        </header>

        <main className="saas-content">
          {profileSaveToast && (
            <div
              className="alert alert-success space-between mb-1 global-toast-banner"
              role="status"
              aria-live="polite"
            >
              <div className="flex-row">
                <CheckCircle2 size={17} />
                <span>{profileSaveToast}</span>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setProfileSaveToast("")}
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {!activeSubject && activeTab !== "settings" && (
            <div className="alert alert-warning mb-1 space-between">
              <span>
                Add at least one Subject &amp; Division quick-card in your Faculty Profile for 1-click lecture launch.
              </span>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                onClick={() => setProfileModalOpen(true)}
              >
                <Plus size={14} />
                Add Subject Card
              </button>
            </div>
          )}

          {activeTab === "dashboard" ? (
            <Dashboard
              faculty={faculty}
              subjectCards={subjectCards}
              activeSubject={activeSubject}
              onStartScheduledClass={handleStartScheduledClass}
              onNavigate={setActiveTab}
              onOpenProfile={() => setProfileModalOpen(true)}
              onShortageCountChange={setShortageCount}
            />
          ) : activeTab === "session" ? (
            <LiveSession
              faculty={faculty}
              activeSubject={activeSubject}
              onOpenProfile={() => setProfileModalOpen(true)}
              onNavigate={setActiveTab}
            />
          ) : activeTab === "enroll" ? (
            <EnrollStudent
              faculty={faculty}
              activeSubject={activeSubject}
              onOpenProfile={() => setProfileModalOpen(true)}
            />
          ) : activeTab === "timetable" ? (
            <Timetable
              faculty={faculty}
              activeSubject={activeSubject}
              onLaunchKiosk={handleStartScheduledClass}
            />
          ) : activeTab === "records" ? (
            <AttendanceRecords
              faculty={faculty}
              activeSubject={activeSubject}
            />
          ) : activeTab === "alerts" ? (
            <DetentionAlerts
              faculty={faculty}
              activeSubject={activeSubject}
              onShortageCountChange={setShortageCount}
            />
          ) : activeTab === "hod" && faculty?.role === "HOD" ? (
            <HodDashboard faculty={faculty} />
          ) : (
            <InstitutionSettings
              branding={branding}
              onSaveBranding={handleSaveBranding}
              colorSchemePref={colorSchemePref}
              onChangeColorScheme={setColorSchemePref}
              systemPrefersDark={systemPrefersDark}
              faculty={faculty}
              onOpenProfile={() => setProfileModalOpen(true)}
            />
          )}
        </main>
      </div>

      <FacultyProfileModal
        faculty={faculty}
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        onProfileUpdated={handleProfileUpdated}
      />
      </div>
    </RealtimeScheduleProvider>
  );
}
