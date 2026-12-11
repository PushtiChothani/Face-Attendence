import React, { useEffect, useState } from "react";
import {
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ImagePlus,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Save,
  ScanFace,
  Sun,
  UserCog,
} from "lucide-react";
import { getAlertSettings, updateAlertSettings } from "../api/client";
import { notifyTimetableSynced } from "../context/RealtimeScheduleContext";
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  syncDocumentBranding,
} from "../utils/branding";

export default function InstitutionSettings({
  branding,
  onSaveBranding,
  colorSchemePref,
  onChangeColorScheme,
  systemPrefersDark,
  faculty,
  onOpenProfile,
}) {
  const [form, setForm] = useState({
    institutionName: branding?.institutionName || DEFAULT_BRANDING.institutionName,
    institutionTagline: branding?.institutionTagline || DEFAULT_BRANDING.institutionTagline,
    logoUrl: branding?.logoUrl || "",
    accentId: branding?.accentId || DEFAULT_BRANDING.accentId,
  });
  const [savedBanner, setSavedBanner] = useState("");
  const [logoError, setLogoError] = useState("");

  const [alertSchedule, setAlertSchedule] = useState({
    dispatchTime: "17:30",
    enabled: true,
    lastAutoDispatchDate: "",
    demoTimeLockBypass: false,
  });
  const [loadingAlertSchedule, setLoadingAlertSchedule] = useState(true);
  const [savingAlertSchedule, setSavingAlertSchedule] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getAlertSettings()
      .then((data) => {
        if (cancelled) return;
        setAlertSchedule({
          dispatchTime: data?.dispatchTime || "17:30",
          enabled: data?.enabled !== false,
          lastAutoDispatchDate: data?.lastAutoDispatchDate || "",
          demoTimeLockBypass: Boolean(data?.demoTimeLockBypass),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingAlertSchedule(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSaveAlertSchedule(e) {
    e.preventDefault();
    setSavingAlertSchedule(true);
    setLogoError("");
    setSavedBanner("");
    try {
      const data = await updateAlertSettings({
        dispatchTime: alertSchedule.dispatchTime,
        enabled: alertSchedule.enabled,
        demoTimeLockBypass: alertSchedule.demoTimeLockBypass,
      });
      setAlertSchedule({
        dispatchTime: data?.dispatchTime || alertSchedule.dispatchTime,
        enabled: data?.enabled !== false,
        lastAutoDispatchDate: data?.lastAutoDispatchDate || "",
        demoTimeLockBypass: Boolean(data?.demoTimeLockBypass),
      });
      setSavedBanner(
        data?.message || "Schedule & attendance policy settings updated."
      );
      notifyTimetableSynced();
    } catch (err) {
      setLogoError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to update parent alert schedule."
      );
    } finally {
      setSavingAlertSchedule(false);
    }
  }

  function handleLogoFileChange(e) {
    const file = e.target.files?.[0];
    setLogoError("");
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLogoError("Please choose an image file (PNG, JPG, SVG, or WebP).");
      return;
    }
    if (file.size > 512 * 1024) {
      setLogoError("Logo file should be under 512 KB for local browser persistence.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const next = { ...form, logoUrl: reader.result };
        setForm(next);
        onSaveBranding(next);
        setSavedBanner("Institution logo updated and applied across the workspace.");
      }
    };
    reader.readAsDataURL(file);
  }

  function handleSubmit(e) {
    e.preventDefault();
    const updated = onSaveBranding(form);
    setForm(updated);
    syncDocumentBranding(updated);
    setSavedBanner("White-label institution settings saved.");
  }

  function handleResetDefaults() {
    setForm(DEFAULT_BRANDING);
    onSaveBranding(DEFAULT_BRANDING);
    setLogoError("");
    setSavedBanner("Restored default CampusPulse AI branding.");
  }

  const activePreset =
    ACCENT_PRESETS.find((p) => p.id === form.accentId) || ACCENT_PRESETS[0];

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <span className="eyebrow-pill">White-Label Configuration</span>
          <h1>Institution Settings</h1>
          <p className="subtitle">
            Customize institution branding, primary accent tokens, appearance mode, and faculty workspace assignments.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-outline"
          onClick={onOpenProfile}
        >
          <UserCog size={16} />
          Faculty Profile &amp; Subjects
        </button>
      </div>

      {savedBanner && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <CheckCircle2 size={18} />
            <span>{savedBanner}</span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setSavedBanner("")}
          >
            Dismiss
          </button>
        </div>
      )}

      {logoError && (
        <div className="alert alert-error">
          <span>{logoError}</span>
        </div>
      )}

      <div className="two-col-grid">
        <form className="card settings-card" onSubmit={handleSubmit}>
          <div className="card-header">
            <Building2 size={18} />
            <h2>Institution Identity &amp; Logo</h2>
          </div>

          <div className="auth-form">
            <label className="field">
              <span>Institution / University Name</span>
              <input
                type="text"
                value={form.institutionName}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, institutionName: e.target.value }))
                }
                placeholder="e.g. Stanford School of Engineering"
                required
              />
            </label>

            <label className="field">
              <span>Portal Tagline / Subtitle</span>
              <input
                type="text"
                value={form.institutionTagline}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, institutionTagline: e.target.value }))
                }
                placeholder="e.g. Academic Biometric ERP"
              />
            </label>

            <label className="field">
              <span>Custom Logo URL (optional)</span>
              <input
                type="url"
                value={form.logoUrl.startsWith("data:") ? "" : form.logoUrl}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, logoUrl: e.target.value }))
                }
                placeholder="https://example.edu/logo.png"
              />
            </label>

            <div className="bulk-upload-controls">
              <label className="csv-file-picker">
                <ImagePlus size={16} />
                <span>Upload Logo Image</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoFileChange}
                />
              </label>
              {form.logoUrl && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    const next = { ...form, logoUrl: "" };
                    setForm(next);
                    onSaveBranding(next);
                  }}
                >
                  Remove Logo
                </button>
              )}
            </div>

            <div className="field">
              <span>Brand Accent Palette</span>
              <div className="accent-swatch-row">
                {ACCENT_PRESETS.map((preset) => {
                  const selected = form.accentId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`accent-swatch-btn ${selected ? "active" : ""}`}
                      onClick={() => {
                        const next = { ...form, accentId: preset.id };
                        setForm(next);
                        onSaveBranding(next);
                      }}
                      aria-pressed={selected}
                    >
                      <span
                        className="accent-dot"
                        style={{ backgroundColor: preset.hex }}
                      />
                      <span>{preset.label}</span>
                      {selected && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="modal-footer-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={handleResetDefaults}
              >
                <RotateCcw size={15} />
                Reset Defaults
              </button>
              <button type="submit" className="btn btn-primary">
                Save Branding
              </button>
            </div>
          </div>
        </form>

        <div className="page-stack">
          <div className="card">
            <div className="card-header">
              <BellRing size={18} />
              <h2>Automated End-of-Day Parent Alerts</h2>
            </div>
            <p className="muted-note mb-1">
              Absentee notifications are consolidated into a single daily summary email per student after college hours—never during live camera tests.
            </p>
            <form className="auth-form" onSubmit={handleSaveAlertSchedule}>
              <label className="schedule-toggle-row">
                <div>
                  <strong>Enable Automated End-of-Day Parent Emails</strong>
                  <span className="muted-note">
                    Automatically dispatch one daily consolidated digest per absent student.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={alertSchedule.enabled}
                  onChange={(e) =>
                    setAlertSchedule((prev) => ({
                      ...prev,
                      enabled: e.target.checked,
                    }))
                  }
                  disabled={loadingAlertSchedule}
                />
              </label>

              <label className="field">
                <span className="flex-row">
                  <Clock size={14} />
                  Parent Alert Dispatch Time (After College Hours)
                </span>
                <input
                  type="time"
                  value={alertSchedule.dispatchTime}
                  onChange={(e) =>
                    setAlertSchedule((prev) => ({
                      ...prev,
                      dispatchTime: e.target.value,
                    }))
                  }
                  disabled={loadingAlertSchedule || !alertSchedule.enabled}
                  required
                />
              </label>

              <label className="schedule-toggle-row">
                <div>
                  <strong>Demo Time-Lock Bypass (Off-Schedule Testing)</strong>
                  <span className="muted-note">
                    Allow starting biometric attendance sessions outside scheduled timetable hours for demos and presentations.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={alertSchedule.demoTimeLockBypass}
                  onChange={(e) =>
                    setAlertSchedule((prev) => ({
                      ...prev,
                      demoTimeLockBypass: e.target.checked,
                    }))
                  }
                  disabled={loadingAlertSchedule}
                />
              </label>

              <div className="modal-footer-actions">
                {alertSchedule.lastAutoDispatchDate && (
                  <span className="muted-note" style={{ marginRight: "auto" }}>
                    Last auto-dispatch: {alertSchedule.lastAutoDispatchDate}
                  </span>
                )}
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={loadingAlertSchedule || savingAlertSchedule}
                >
                  <Save size={14} />
                  {savingAlertSchedule ? "Saving Schedule..." : "Save Alert Schedule"}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <Palette size={18} />
              <h2>Appearance &amp; Theme Preference</h2>
            </div>
            <p className="muted-note mb-1">
              Choose how the dashboard renders across Light, Dark, or your OS system preference.
            </p>
            <div className="theme-tri-grid" role="radiogroup" aria-label="Appearance theme">
              <button
                type="button"
                className={`theme-option-card ${
                  colorSchemePref === "system" ? "active" : ""
                }`}
                onClick={() => onChangeColorScheme("system")}
                aria-pressed={colorSchemePref === "system"}
              >
                <Monitor size={18} />
                <div>
                  <strong>System</strong>
                  <span>Currently {systemPrefersDark ? "Dark" : "Light"}</span>
                </div>
              </button>
              <button
                type="button"
                className={`theme-option-card ${
                  colorSchemePref === "light" ? "active" : ""
                }`}
                onClick={() => onChangeColorScheme("light")}
                aria-pressed={colorSchemePref === "light"}
              >
                <Sun size={18} />
                <div>
                  <strong>Light</strong>
                  <span>Crisp enterprise daylight</span>
                </div>
              </button>
              <button
                type="button"
                className={`theme-option-card ${
                  colorSchemePref === "dark" ? "active" : ""
                }`}
                onClick={() => onChangeColorScheme("dark")}
                aria-pressed={colorSchemePref === "dark"}
              >
                <Moon size={18} />
                <div>
                  <strong>Dark</strong>
                  <span>Low-glare studio slate</span>
                </div>
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <ScanFace size={18} />
              <h2>Live White-Label Sidebar Preview</h2>
            </div>
            <div className="branding-preview-shell">
              <div className="branding-preview-sidebar">
                <div className="sidebar-brand">
                  <div
                    className="sidebar-logo-box"
                    style={{ background: activePreset.hex }}
                  >
                    {form.logoUrl ? (
                      <img
                        src={form.logoUrl}
                        alt={form.institutionName}
                        className="sidebar-logo-img"
                      />
                    ) : (
                      <ScanFace size={18} />
                    )}
                  </div>
                  <div className="sidebar-brand-text">
                    <span className="sidebar-brand-name">
                      {form.institutionName || "CampusPulse AI"}
                    </span>
                    <span className="sidebar-brand-sub">
                      {form.institutionTagline || "Biometric Attendance ERP"}
                    </span>
                  </div>
                </div>
                <div className="branding-preview-pill">
                  <span>Signed in as</span>
                  <strong>
                    {faculty?.fullName} ({faculty?.universityId})
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
