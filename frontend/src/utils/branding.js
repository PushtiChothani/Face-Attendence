const BRANDING_STORAGE_KEY = "classroom_attendance_institution_branding";
const COLOR_SCHEME_STORAGE_KEY = "color-scheme";

export const ACCENT_PRESETS = [
  { id: "indigo", label: "Linear Indigo", hex: "#4f46e5", hover: "#4338ca", soft: "rgba(79, 70, 229, 0.14)" },
  { id: "blue", label: "Vercel Blue", hex: "#2563eb", hover: "#1d4ed8", soft: "rgba(37, 99, 235, 0.14)" },
  { id: "violet", label: "Stripe Violet", hex: "#7c3aed", hover: "#6d28d9", soft: "rgba(124, 58, 237, 0.14)" },
  { id: "emerald", label: "Campus Emerald", hex: "#059669", hover: "#047857", soft: "rgba(5, 150, 105, 0.14)" },
  { id: "cyan", label: "Biometric Cyan", hex: "#0284c7", hover: "#0369a1", soft: "rgba(2, 132, 199, 0.14)" },
];

export const DEFAULT_BRANDING = {
  institutionName: "CampusPulse AI",
  institutionTagline: "Biometric Attendance ERP",
  logoUrl: "",
  accentId: "indigo",
};

export function loadBranding() {
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return DEFAULT_BRANDING;
    const parsed = JSON.parse(raw);
    return {
      institutionName: String(parsed.institutionName || "").trim() || DEFAULT_BRANDING.institutionName,
      institutionTagline: String(parsed.institutionTagline || "").trim() || DEFAULT_BRANDING.institutionTagline,
      logoUrl: typeof parsed.logoUrl === "string" ? parsed.logoUrl : "",
      accentId: ACCENT_PRESETS.some((p) => p.id === parsed.accentId)
        ? parsed.accentId
        : DEFAULT_BRANDING.accentId,
    };
  } catch {
    return DEFAULT_BRANDING;
  }
}

export function saveBranding(branding) {
  const normalized = {
    institutionName: String(branding?.institutionName || "").trim() || DEFAULT_BRANDING.institutionName,
    institutionTagline: String(branding?.institutionTagline || "").trim() || DEFAULT_BRANDING.institutionTagline,
    logoUrl: typeof branding?.logoUrl === "string" ? branding.logoUrl : "",
    accentId: ACCENT_PRESETS.some((p) => p.id === branding?.accentId)
      ? branding.accentId
      : DEFAULT_BRANDING.accentId,
  };
  try {
    localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota issues.
  }
  applyAccentTokens(normalized.accentId);
  return normalized;
}

export function applyAccentTokens(accentId) {
  if (typeof document === "undefined") return;
  const preset = ACCENT_PRESETS.find((p) => p.id === accentId) || ACCENT_PRESETS[0];
  const root = document.documentElement;
  root.style.setProperty("--primary", preset.hex);
  root.style.setProperty("--primary-hover", preset.hover);
  root.style.setProperty("--primary-soft", preset.soft);
}

export function getStoredColorScheme() {
  try {
    const val = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    return val === "light" || val === "dark" ? val : "system";
  } catch {
    return "system";
  }
}

export function getSystemPrefersDark() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveEffectiveScheme(preference) {
  if (preference === "light" || preference === "dark") return preference;
  return getSystemPrefersDark() ? "dark" : "light";
}

export function applyColorSchemePreference(preference) {
  const meta =
    typeof document !== "undefined"
      ? document.querySelector('meta[name="color-scheme"]')
      : null;

  try {
    if (preference === "light" || preference === "dark") {
      localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, preference);
      if (meta) meta.setAttribute("content", preference);
    } else {
      localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
      if (meta) meta.setAttribute("content", "light dark");
    }
  } catch {
    if (meta) {
      meta.setAttribute(
        "content",
        preference === "light" || preference === "dark" ? preference : "light dark"
      );
    }
  }
}

export function buildSubjectKey(sub) {
  if (!sub) return "";
  return `${sub.semester}::${sub.department || ""}::${sub.division || "ALL"}::${sub.subjectCode}`;
}
