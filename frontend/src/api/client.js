import axios from "axios";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://localhost:5000/api";

const AUTH_TOKEN_KEY = "classroom_attendance_faculty_token";
const AUTH_USER_KEY = "classroom_attendance_faculty_user";

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === "function" ? handler : null;
}

export function getStoredAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function getStoredFacultyUser() {
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredAuth(token, faculty) {
  try {
    if (token) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    }
    if (faculty) {
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(faculty));
    }
  } catch {
    // Ignore storage quota issues.
  }
}

export function clearStoredAuth() {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  } catch {
    // Ignore storage errors.
  }
}

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 120000,
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredAuthToken();
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || "");
    const isAuthAttempt =
      reqUrl.includes("/auth/signin") || reqUrl.includes("/auth/signup");

    if (status === 401 && !isAuthAttempt) {
      clearStoredAuth();
      unauthorizedHandler?.();
    }
    return Promise.reject(error);
  }
);

export async function signupFaculty(payload) {
  const { data } = await apiClient.post("/auth/signup", payload);
  return data;
}

export async function signinFaculty(payload) {
  const { data } = await apiClient.post("/auth/signin", payload);
  return data;
}

export async function getFacultyProfile() {
  const { data } = await apiClient.get("/auth/profile");
  return data;
}

export async function updateFacultyProfile(payload) {
  const { data } = await apiClient.put("/auth/profile", payload);
  return data;
}

/**
 * HOD: Fetch all registered faculty in the HOD's department with session & attendance stats.
 */
export async function getHodFacultyDirectory() {
  const { data } = await apiClient.get("/hod/faculty");
  return data;
}

/**
 * HOD: Fetch department-wide lecture compliance across all assigned faculty subjects.
 */
export async function getHodLectureCompliance() {
  const { data } = await apiClient.get("/hod/lecture-compliance");
  return data;
}

/**
 * HOD: Toggle or explicitly update a faculty member's active/approved status.
 * @param {string} facultyId
 * @param {boolean} [isApproved]
 */
export async function toggleHodFacultyStatus(facultyId, isApproved) {
  const payload = typeof isApproved === "boolean" ? { isApproved } : {};
  const { data } = await apiClient.patch(
    `/hod/faculty/${encodeURIComponent(facultyId)}/status`,
    payload
  );
  return data;
}

/**
 * Enroll or update a student with 3-5 facial images.
 * @param {FormData} formData
 */
export async function enrollStudent(formData) {
  const { data } = await apiClient.post("/students/enroll", formData, {
    timeout: 120000,
  });
  return data;
}

/**
 * Bulk import 200+ student roster rows into the central student registry.
 * @param {Array<{ studentId: string, name: string, department: string, semester: number | string, division?: string, studentEmail: string, parentEmail: string }>} students
 */
export async function bulkImportStudents(students) {
  const { data } = await apiClient.post(
    "/students/bulk-import",
    { students },
    { timeout: 60000 }
  );
  return data;
}

/**
 * List central registry students (without raw embeddings).
 * @param {{ department?: string, semester?: string | number, division?: string }} [params]
 */
export async function listStudents(params = {}) {
  const { data } = await apiClient.get("/students", { params });
  return data;
}

/**
 * Delete an enrolled student by MongoDB _id or studentId.
 * @param {string} id
 * @param {{ semester?: number | string, subjectCode?: string }} [params]
 */
export async function deleteStudent(id, params = {}) {
  const { data } = await apiClient.delete(`/students/${encodeURIComponent(id)}`, {
    params,
  });
  return data;
}

/**
 * Reset a student's face enrollment (faceEnrolled = false) so they can re-capture.
 * @param {string} studentId
 * @param {{ department?: string, semester?: number | string }} [params]
 */
export async function resetStudentFace(studentId, params = {}) {
  const { data } = await apiClient.patch(
    `/students/${encodeURIComponent(studentId)}/reset-face`,
    null,
    { params }
  );
  return data;
}

/**
 * Public: Verify student identity against CSV-imported batch before self-capture.
 * @param {{ studentId: string, studentEmail: string }} payload
 */
export async function selfVerifyStudent(payload) {
  const { data } = await apiClient.post("/students/self-verify", payload);
  return data;
}

/**
 * Public: Submit 3 guided face angles for student self-enrollment.
 * @param {FormData} formData
 */
export async function selfEnrollStudent(formData) {
  const { data } = await apiClient.post("/students/self-enroll", formData, {
    timeout: 120000,
  });
  return data;
}

/**
 * Start a new ACTIVE attendance session and pre-populate the roster.
 * @param {{ subjectCode: string, classroom: string, department: string, semester: string }} payload
 */
export async function startSession(payload) {
  const { data } = await apiClient.post("/sessions/start", payload);
  return data;
}

/**
 * End an ACTIVE attendance session.
 * @param {string} sessionId
 */
export async function endSession(sessionId) {
  const { data } = await apiClient.post(`/sessions/${sessionId}/end`);
  return data;
}

/**
 * Fetch a session and its roster.
 * @param {string} sessionId
 */
export async function getSession(sessionId) {
  const { data } = await apiClient.get(`/sessions/${sessionId}`);
  return data;
}

/**
 * List sessions newest-first with optional subjectCode, semester, department, and classroom filters.
 * @param {{ subjectCode?: string, semester?: string, department?: string, classroom?: string }} [params]
 */
export async function listSessions(params = {}) {
  const { data } = await apiClient.get("/sessions", { params });
  return data;
}

/**
 * Fetch complete session metadata, summary counts, and populated Attendance roster.
 * @param {string} sessionId
 */
export async function getSessionDetails(sessionId) {
  const { data } = await apiClient.get(`/sessions/${sessionId}/details`);
  return data;
}

/**
 * Send one sampled JPEG frame (base64) to backend for multi-face recognition & temporal voting.
 * @param {string} sessionId
 * @param {string} imageBase64
 * @param {number} [threshold=0.34]
 */
export async function scanFrame(sessionId, imageBase64, threshold = 0.34) {
  const { data } = await apiClient.post(`/sessions/${sessionId}/scan-frame`, {
    imageBase64,
    threshold,
  });
  return data;
}

/**
 * Pull and recognize the latest frame from a classroom RTSP IP camera.
 * @param {string} sessionId
 * @param {string} rtspUrl
 * @param {number} [threshold=0.34]
 */
export async function scanRtsp(sessionId, rtspUrl, threshold = 0.34) {
  const { data } = await apiClient.post(`/sessions/${sessionId}/scan-rtsp`, {
    rtspUrl,
    threshold,
  });
  return data;
}

/**
 * Send a burst of sharpest frames (e.g. top 6 from 50 captures) for batch recognition.
 * @param {string} sessionId
 * @param {string[]} frames
 * @param {number} [threshold=0.34]
 */
export async function scanBurst(sessionId, frames, threshold = 0.34) {
  const { data } = await apiClient.post(
    `/sessions/${sessionId}/scan-burst`,
    { frames, threshold },
    { timeout: 60000 }
  );
  return data;
}

/**
 * Fetch students whose overall attendance across completed sessions is below 75%.
 * @param {{ department?: string, semester?: string }} [params]
 */
export async function getAttendanceShortage(params = {}) {
  const { data } = await apiClient.get("/analytics/shortage", { params });
  return data;
}

/**
 * Send low attendance (<75%) & detention warning email(s) to students and parents.
 * @param {{ studentId?: string, sendAll?: boolean }} payload
 */
export async function sendDetentionWarning(payload) {
  const { data } = await apiClient.post(
    "/analytics/send-detention-warning",
    payload
  );
  return data;
}

/**
 * Fetch End-of-Day parent alert schedule settings.
 */
export async function getAlertSettings() {
  const { data } = await apiClient.get("/analytics/alert-settings");
  return data;
}

/**
 * Update End-of-Day parent alert schedule settings.
 * @param {{ dispatchTime?: string, enabled?: boolean }} payload
 */
export async function updateAlertSettings(payload) {
  const { data } = await apiClient.put("/analytics/alert-settings", payload);
  return data;
}

/**
 * Manually dispatch today's consolidated daily absentee summary emails.
 * @param {{ forceOverride?: boolean }} [payload]
 */
export async function dispatchDailyAlerts(payload = {}) {
  const { data } = await apiClient.post("/analytics/dispatch-daily-alerts", payload);
  return data;
}

/**
 * Manually toggle or set a student's attendance record (FACULTY_OVERRIDE).
 * @param {string} recordId
 * @param {"PRESENT" | "ABSENT"} [status]
 */
export async function toggleAttendance(recordId, status) {
  const payload = status ? { status } : {};
  const { data } = await apiClient.patch(`/attendance/${recordId}`, payload);
  return data;
}

/**
 * Fetch all session attendance records for a specific student.
 * @param {string} studentId
 */
export async function getStudentAttendanceHistory(studentId, params = {}) {
  const { data } = await apiClient.get(
    `/attendance/student/${encodeURIComponent(studentId)}`,
    { params }
  );
  return data;
}

/**
 * Manually grant or upsert attendance for a student in a session.
 * @param {{ sessionId: string, studentId: string, status?: "PRESENT" | "ABSENT" }} payload
 */
export async function grantAttendance({ sessionId, studentId, status = "PRESENT" }) {
  const { data } = await apiClient.post("/attendance/grant", {
    sessionId,
    studentId,
    status,
  });
  return data;
}

/**
 * Delete an individual attendance record.
 * @param {string} recordId
 */
export async function deleteAttendanceRecord(recordId) {
  const { data } = await apiClient.delete(`/attendance/${recordId}`);
  return data;
}

/**
 * Delete a session and all of its attendance records.
 * @param {string} sessionId
 */
export async function deleteSession(sessionId) {
  const { data } = await apiClient.delete(`/sessions/${sessionId}`);
  return data;
}

/**
 * Send or resend an absentee notification email for an ABSENT record.
 * @param {string} recordId
 */
export async function resendAttendanceEmail(recordId) {
  const { data } = await apiClient.post(`/attendance/${recordId}/resend-email`);
  return data;
}

/**
 * Build the CSV download URL for a session (attaching auth token for direct link downloads).
 * @param {string} sessionId
 * @returns {string}
 */
export function getSessionExportUrl(sessionId) {
  const token = getStoredAuthToken();
  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${API_BASE_URL}/sessions/${sessionId}/export${query}`;
}

export default apiClient;
