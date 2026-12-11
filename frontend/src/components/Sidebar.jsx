import React, { useEffect, useRef } from "react";
import {
  BookOpen,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  LayoutDashboard,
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

const NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard Overview", icon: LayoutDashboard },
  { id: "session", label: "Live Attendance Kiosk", icon: ScanFace },
  { id: "enroll", label: "Student Registry", icon: Users },
  { id: "records", label: "Class Records", icon: ClipboardList },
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
              {subjectCards.length > 0 ? (
                <div className="sidebar-subject-select-wrap">
                  <BookOpen size={14} className="sidebar-subject-icon" />
                  <select
                    aria-label="Active subject and semester"
                    className="sidebar-subject-select"
                    value={activeKey}
                    onChange={(e) => onSelectSubjectKey(e.target.value)}
                  >
                    {subjectCards.map((card) => {
                      const key = buildSubjectKey(card);
                      return (
                        <option key={key} value={key}>
                          {card.subjectCode} • Sem {card.semester} • Div{" "}
                          {card.division || "ALL"}
                          {card.classroom ? ` (${card.classroom})` : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>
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
                  ? `${activeSubject.subjectCode} • Sem ${activeSubject.semester} • Div ${activeSubject.division || "ALL"}`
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
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`sidebar-nav-item ${isActive ? "active" : ""}`}
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon size={18} className="sidebar-nav-icon" />
                    {!collapsed && (
                      <span className="sidebar-nav-label">{item.label}</span>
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
                  onClick={onSignOut}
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
                onClick={onSignOut}
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut size={15} />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
