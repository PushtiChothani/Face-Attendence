import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  ScanFace,
  Settings,
  ShieldAlert,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { buildSubjectKey } from "../utils/branding";
import { useRealtimeSchedule } from "../context/RealtimeScheduleContext";
import {
  formatWorkspaceOptionLabel,
  getCascadingFilterOptions,
  matchesTermType,
  sortSubjects,
} from "../utils/subjects";

const NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard Overview", icon: LayoutDashboard },
  { id: "session", label: "Live Attendance Kiosk", icon: ScanFace },
  { id: "timetable", label: "Timetable", icon: CalendarDays },
  { id: "records", label: "Class Records", icon: ClipboardList },
  { id: "enroll", label: "Student Registry", icon: Users },
  { id: "alerts", label: "Detention & Alerts", icon: ShieldAlert },
  { id: "settings", label: "Institution Settings", icon: Settings },
];

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "FA";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function Sidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  branding,
  faculty,
  subjectCards = [],
  activeSubject,
  onSelectSubjectKey,
  onOpenProfile,
  onSignOut,
  shortageCount = 0,
}) {
  const closeBtnRef = useRef(null);
  const stayLoggedInBtnRef = useRef(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const isHod = String(faculty?.role || "").toUpperCase() === "HOD";
  const { kioskLocked } = useRealtimeSchedule();

  useEffect(() => {
    if (!showLogoutConfirm) return undefined;
    stayLoggedInBtnRef.current?.focus();
    const handleKey = (e) => {
      if (e.key === "Escape") {
        setShowLogoutConfirm(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [showLogoutConfirm]);

  const [hodCascade, setHodCascade] = useState({
    termType: "ALL",
    semester: "",
    subjectCode: "",
    division: "",
  });

  const sortedSubjectCards = useMemo(
    () => sortSubjects(subjectCards),
    [subjectCards]
  );

  const cascadeOptions = useMemo(
    () =>
      getCascadingFilterOptions(sortedSubjectCards, {
        termType: hodCascade.termType,
        semester: hodCascade.semester,
        subjectCode: hodCascade.subjectCode,
      }),
    [sortedSubjectCards, hodCascade]
  );

  const visibleWorkspaceSubjects = useMemo(() => {
    if (!isHod) return sortedSubjectCards;
    return sortedSubjectCards.filter((card) => {
      if (!matchesTermType(card.semester, hodCascade.termType)) return false;
      if (hodCascade.semester && Number(card.semester) !== Number(hodCascade.semester)) {
        return false;
      }
      if (
        hodCascade.subjectCode &&
        String(card.subjectCode || "").toUpperCase() !== hodCascade.subjectCode
      ) {
        return false;
      }
      if (
        hodCascade.division &&
        String(card.division || "ALL").toUpperCase() !== hodCascade.division
      ) {
        return false;
      }
      return true;
    });
  }, [isHod, sortedSubjectCards, hodCascade]);

  function applyCascadeFilter(nextCascade) {
    setHodCascade(nextCascade);
    const matching = sortedSubjectCards.filter((card) => {
      if (!matchesTermType(card.semester, nextCascade.termType)) return false;
      if (nextCascade.semester && Number(card.semester) !== Number(nextCascade.semester)) {
        return false;
      }
      if (
        nextCascade.subjectCode &&
        String(card.subjectCode || "").toUpperCase() !== nextCascade.subjectCode
      ) {
        return false;
      }
      if (
        nextCascade.division &&
        String(card.division || "ALL").toUpperCase() !== nextCascade.division
      ) {
        return false;
      }
      return true;
    });
    if (matching.length > 0) {
      const stillVisible = matching.some((m) => buildSubjectKey(m) === activeKey);
      if (!stillVisible) {
        onSelectSubjectKey?.(buildSubjectKey(matching[0]));
      }
    }
  }

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const handleKey = (e) => {
      if (e.key === "Escape") onCloseMobile?.();
    };
    window.addEventListener("keydown", handleKey);
    closeBtnRef.current?.focus();
    return () => window.removeEventListener("keydown", handleKey);
  }, [mobileOpen, onCloseMobile]);

  const activeKey = activeSubject ? buildSubjectKey(activeSubject) : "";

  const handleNavClick = (id) => {
    onSelectTab(id);
    onCloseMobile?.();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`saas-sidebar ${collapsed ? "is-collapsed" : ""} ${
          mobileOpen ? "is-mobile-open" : ""
        }`}
        aria-label="Primary Workspace Navigation"
      >
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-logo-box">
              {branding?.logoUrl ? (
                <img
                  src={branding.logoUrl}
                  alt={branding.institutionName}
                  className="sidebar-logo-img"
                />
              ) : (
                <ScanFace size={20} />
              )}
            </div>
            {!collapsed && (
              <div className="sidebar-brand-text">
                <span className="sidebar-brand-name">
                  {branding?.institutionName || "CampusPulse AI"}
                </span>
                <span className="sidebar-brand-sub">
                  {branding?.institutionTagline || "Biometric Attendance ERP"}
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sidebar-collapse-btn desktop-only"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>

          <button
            ref={closeBtnRef}
            type="button"
            className="sidebar-collapse-btn mobile-only"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
          >
            <X size={16} />
          </button>
        </div>

        {/* Active Subject / Semester Switcher */}
        <div className="sidebar-workspace-section">
          {!collapsed ? (
            <div className="sidebar-workspace-box">
              <div className="sidebar-section-label">
                <span>Active Workspace</span>
                <button
                  type="button"
                  className="sidebar-micro-btn"
                  onClick={onOpenProfile}
                  title="Configure assigned subjects"
                >
                  <Plus size={12} />
                  Manage
                </button>
              </div>
              {sortedSubjectCards.length > 0 ? (
                <>
                  {isHod && (
                    <div className="sidebar-hod-cascade">
                      <div className="sidebar-cascade-row">
                        <select
                          aria-label="Workspace Term Type"
                          className="sidebar-cascade-select"
                          value={hodCascade.termType}
                          onChange={(e) => {
                            const nextTerm = e.target.value;
                            const nextOpts = getCascadingFilterOptions(sortedSubjectCards, {
                              termType: nextTerm,
                            });
                            const keepSem =
                              hodCascade.semester &&
                              nextOpts.semesters.includes(Number(hodCascade.semester))
                                ? hodCascade.semester
                                : "";
                            applyCascadeFilter({
                              termType: nextTerm,
                              semester: keepSem,
                              subjectCode: "",
                              division: "",
                            });
                          }}
                        >
                          <option value="ALL">All Terms</option>
                          <option value="ODD">Odd Sem</option>
                          <option value="EVEN">Even Sem</option>
                        </select>

                        <select
                          aria-label="Workspace Semester"
                          className="sidebar-cascade-select"
                          value={hodCascade.semester}
                          onChange={(e) =>
                            applyCascadeFilter({
                              ...hodCascade,
                              semester: e.target.value,
                              subjectCode: "",
                              division: "",
                            })
                          }
                        >
                          <option value="">All Sem</option>
                          {cascadeOptions.semesters.map((sem) => (
                            <option key={sem} value={String(sem)}>
                              Sem {sem}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sidebar-cascade-row">
                        <select
                          aria-label="Workspace Subject"
                          className="sidebar-cascade-select"
                          value={hodCascade.subjectCode}
                          onChange={(e) =>
                            applyCascadeFilter({
                              ...hodCascade,
                              subjectCode: e.target.value,
                              division: "",
                            })
                          }
                        >
                          <option value="">All Subjects</option>
                          {cascadeOptions.subjects.map((sub) => (
                            <option
                              key={`${sub.semester}::${sub.subjectCode}`}
                              value={sub.subjectCode}
                            >
                              {sub.subjectCode}
                              {sub.subjectName ? ` — ${sub.subjectName}` : ""}
                            </option>
                          ))}
                        </select>

                        <select
                          aria-label="Workspace Division"
                          className="sidebar-cascade-select"
                          value={hodCascade.division}
                          onChange={(e) =>
                            applyCascadeFilter({
                              ...hodCascade,
                              division: e.target.value,
                            })
                          }
                        >
                          <option value="">All Div</option>
                          {cascadeOptions.divisions.map((div) => (
                            <option key={div} value={div}>
                              Div {div}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="sidebar-subject-select-wrap">
                    <BookOpen size={14} className="sidebar-subject-icon" />
                    <select
                      aria-label="Active subject and semester"
                      className="sidebar-subject-select"
                      value={
                        visibleWorkspaceSubjects.some(
                          (c) => buildSubjectKey(c) === activeKey
                        )
                          ? activeKey
                          : visibleWorkspaceSubjects[0]
                            ? buildSubjectKey(visibleWorkspaceSubjects[0])
                            : ""
                      }
                      onChange={(e) => onSelectSubjectKey(e.target.value)}
                    >
                      {visibleWorkspaceSubjects.length === 0 ? (
                        <option value="">No matching workspace</option>
                      ) : (
                        visibleWorkspaceSubjects.map((card) => {
                          const key = buildSubjectKey(card);
                          return (
                            <option key={key} value={key}>
                              {formatWorkspaceOptionLabel(card)}
                            </option>
                          );
                        })
                      )}
                    </select>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="sidebar-empty-workspace-btn"
                  onClick={onOpenProfile}
                >
                  <Plus size={14} />
                  <span>Add Subject &amp; Division</span>
                </button>
              )}
              {activeSubject?.subjectName && (
                <div className="sidebar-subject-caption" title={activeSubject.subjectName}>
                  {activeSubject.subjectName}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="sidebar-collapsed-pill"
              onClick={onOpenProfile}
              title={
                activeSubject
                  ? formatWorkspaceOptionLabel(activeSubject)
                  : "Manage Subjects"
              }
            >
              <BookOpen size={16} />
            </button>
          )}
        </div>

        {/* Primary Navigation Links */}
        <nav className="sidebar-nav">
          {!collapsed && <div className="sidebar-nav-heading">Platform</div>}
          <ul className="sidebar-nav-list">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const isSessionLocked = item.id === "session" && kioskLocked;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${isActive ? "active" : ""} ${
                      isSessionLocked ? "is-locked" : ""
                    }`}
                    onClick={() => {
                      if (!isSessionLocked) {
                        handleNavClick(item.id);
                      }
                    }}
                    disabled={isSessionLocked}
                    aria-current={isActive ? "page" : undefined}
                    title={
                      isSessionLocked
                        ? "Available only during your scheduled or extra lecture slot"
                        : collapsed
                          ? item.label
                          : undefined
                    }
                  >
                    <Icon size={18} className="sidebar-nav-icon" />
                    {!collapsed && (
                      <span className="sidebar-nav-label">{item.label}</span>
                    )}
                    {isSessionLocked && !collapsed && (
                      <Lock size={13} className="sidebar-lock-icon" />
                    )}
                    {item.id === "alerts" && shortageCount > 0 && (
                      <span className="sidebar-badge" aria-label={`${shortageCount} students below 75%`}>
                        {shortageCount}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          {faculty?.role === "HOD" && (
            <div className="sidebar-hod-section">
              {!collapsed && (
                <div className="sidebar-nav-heading">HOD Oversight</div>
              )}
              <ul className="sidebar-nav-list">
                <li>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${
                      activeTab === "hod" ? "active" : ""
                    }`}
                    onClick={() => handleNavClick("hod")}
                    aria-current={activeTab === "hod" ? "page" : undefined}
                    title={collapsed ? "Department Faculty Directory" : undefined}
                  >
                    <Building2 size={18} className="sidebar-nav-icon" />
                    {!collapsed && (
                      <span className="sidebar-nav-label">
                        Department Faculty Directory
                      </span>
                    )}
                    {!collapsed && (
                      <span className="sidebar-role-chip">HOD</span>
                    )}
                  </button>
                </li>
              </ul>
            </div>
          )}
        </nav>

        {/* Bottom Faculty Profile Card */}
        <div className="sidebar-footer">
          <div className={`sidebar-profile-card ${collapsed ? "is-collapsed" : ""}`}>
            <button
              type="button"
              className="sidebar-profile-main"
              onClick={onOpenProfile}
              title="Edit Faculty Profile & Subject Assignments"
            >
              <div className="sidebar-avatar">
                {getInitials(faculty?.fullName)}
              </div>
              {!collapsed && (
                <div className="sidebar-profile-meta">
                  <span className="sidebar-profile-name">
                    {faculty?.fullName}
                    {faculty?.role === "HOD" && (
                      <span className="sidebar-inline-hod">HOD</span>
                    )}
                  </span>
                  <span className="sidebar-profile-sub">
                    {faculty?.universityId} • {faculty?.department}
                  </span>
                </div>
              )}
            </button>

            {!collapsed ? (
              <div className="sidebar-profile-actions">
                <button
                  type="button"
                  className="sidebar-icon-btn"
                  onClick={onOpenProfile}
                  title="Profile & Subjects"
                  aria-label="Open Faculty Profile"
                >
                  <UserCog size={15} />
                </button>
                <button
                  type="button"
                  className="sidebar-icon-btn danger"
                  onClick={() => setShowLogoutConfirm(true)}
                  title="Sign Out"
                  aria-label="Sign Out"
                >
                  <LogOut size={15} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="sidebar-icon-btn danger"
                onClick={() => setShowLogoutConfirm(true)}
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut size={15} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {showLogoutConfirm && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-logout-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowLogoutConfirm(false);
            }
          }}
        >
          <div className="modal-card modal-card-confirm">
            <div className="confirm-logout-body">
              <div className="confirm-logout-icon" aria-hidden="true">
                <LogOut size={22} />
              </div>
              <div className="confirm-logout-text">
                <h2 id="confirm-logout-title" className="modal-title">
                  Confirm Sign Out
                </h2>
                <p>
                  Are you sure you want to log out of{" "}
                  <strong>{faculty?.fullName || faculty?.name || "your account"}</strong>?
                  Any active biometric kiosk session will remain saved.
                </p>
              </div>
            </div>

            <div className="confirm-logout-footer">
              <button
                ref={stayLoggedInBtnRef}
                type="button"
                className="btn btn-outline"
                onClick={() => setShowLogoutConfirm(false)}
                autoFocus
              >
                Stay Logged In
              </button>
              <button
                type="button"
                className="btn btn-rose-danger"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  onSignOut?.();
                }}
              >
                Yes, Log Out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
