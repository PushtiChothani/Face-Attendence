import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Square,
  Download,
  Users,
  UserCheck,
  UserX,
  Percent,
  AlertCircle,
  AlertTriangle,
  Radio,
  Video,
  Cctv,
  RefreshCw,
  Search,
  Zap,
  Maximize2,
  Mail,
  Edit3,
  Trash2,
  CheckCircle2,
  Clock,
  Lock,
  CalendarDays,
  ClipboardList,
} from "lucide-react";
import {
  deleteAttendanceRecord,
  deleteStudent,
  endSession,
  getAttendanceShortage,
  getSession,
  getSessionExportUrl,
  grantAttendance,
  listStudents,
  resendAttendanceEmail,
  scanBurst,
  scanFrame,
  scanRtsp,
  sendDetentionWarning,
  startSession,
  toggleAttendance,
} from "../api/client";
import AttendanceTable from "../components/AttendanceTable";
import CameraFeed from "../components/CameraFeed";
import StudentHistoryModal from "../components/StudentHistoryModal";
import { useRealtimeSchedule } from "../context/RealtimeScheduleContext";
import {
  formatFullDayDate,
  formatTime12Hour,
  getSlotTimeWindowStatus,
  isSlotForToday,
  isSlotOpenToday,
} from "../utils/scheduleSlots";

const SCAN_INTERVAL_MS = 250;
const BURST_FRAME_COUNT = 50;
const BURST_DURATION_MS = 1800;
const BURST_TOP_SHARPEST = 6;

export default function LiveSession({ faculty, activeSubject, onNavigate }) {
  const cameraRef = useRef(null);
  const isScanningRequestInFlight = useRef(false);
  const burstInProgressRef = useRef(false);
  const autoFinalizingRef = useRef(false);
  const announcedPresentIdsRef = useRef(new Set());
  const notificationTimersRef = useRef(new Map());

  const {
    now: gateClock,
    todaySchedule: todayGate,
    todayFormatted,
    demoTimeBypass,
    canLaunchKiosk,
    isFacultyRole,
    kioskLocked,
    refreshSchedule,
  } = useRealtimeSchedule();

  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "ALL";
  const activeSubjectCode = activeSubject?.subjectCode || "";
  const activeClassroom = activeSubject?.classroom || "";

  const [sessionConfig, setSessionConfig] = useState({
    subjectCode: activeSubjectCode,
    classroom: activeClassroom,
    department: activeDepartment,
    semester: activeSemester,
    division: activeDivision,
  });

  const [cameraSource, setCameraSource] = useState("webcam"); // "webcam" | "rtsp"
  const [rtspUrl, setRtspUrl] = useState("");
  const [activePanel, setActivePanel] = useState("roster"); // "roster" | "shortage"

  const [session, setSession] = useState(null);
  const [roster, setRoster] = useState([]);
  const [scanResult, setScanResult] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  const [loadingAction, setLoadingAction] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [expiredMidSession, setExpiredMidSession] = useState(false);
  const [resendingId, setResendingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [emailBanner, setEmailBanner] = useState("");
  const [framesSent, setFramesSent] = useState(0);
  const [liveFps, setLiveFps] = useState(0);
  const lastScanTimestampRef = useRef(0);
  const [rosterSearch, setRosterSearch] = useState("");
  const [rosterStatusFilter, setRosterStatusFilter] = useState("ALL"); // "ALL" | "PRESENT" | "ABSENT"
  const [presentNotifications, setPresentNotifications] = useState([]);

  const [burstStatus, setBurstStatus] = useState({
    active: false,
    stage: "idle", // "idle" | "capturing" | "processing" | "done"
    captured: 0,
    total: BURST_FRAME_COUNT,
    message: "",
  });

  const [shortageData, setShortageData] = useState({
    threshold: 75,
    completedSessionsCount: 0,
    count: 0,
    students: [],
  });
  const [loadingShortage, setLoadingShortage] = useState(false);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [granting, setGranting] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState(null);
  const [editingStudent, setEditingStudent] = useState(null);
  const [deletingStudentId, setDeletingStudentId] = useState(null);
  const [warningStudentId, setWarningStudentId] = useState(null);
  const [warningAll, setWarningAll] = useState(false);
  const [warnedStudentIds, setWarnedStudentIds] = useState(() => new Set());

  const fetchEnrolledStudents = useCallback(async () => {
    if (!activeDepartment || !activeSemester) {
      setEnrolledStudents([]);
      return;
    }
    try {
      const data = await listStudents({
        department: activeDepartment,
        semester: activeSemester,
        division: activeDivision,
      });
      setEnrolledStudents(Array.isArray(data.students) ? data.students : []);
    } catch {
      // Keep UI functional if backend is unavailable during initial load.
    }
  }, [activeDepartment, activeSemester, activeDivision]);

  const fetchShortage = useCallback(async () => {
    setLoadingShortage(true);
    try {
      const params = {};
      if (activeDepartment) params.department = activeDepartment;
      if (activeSemester) params.semester = activeSemester;
      if (activeDivision) params.division = activeDivision;
      if (activeSubjectCode) params.subjectCode = activeSubjectCode;
      const data = await getAttendanceShortage(params);
      setShortageData({
        threshold: data.threshold ?? 75,
        completedSessionsCount: data.completedSessionsCount ?? 0,
        count: data.count ?? 0,
        students: Array.isArray(data.students) ? data.students : [],
      });
    } catch {
      // Keep UI functional if backend is unavailable during initial load.
    } finally {
      setLoadingShortage(false);
    }
  }, [activeDepartment, activeSemester, activeDivision, activeSubjectCode]);

  useEffect(() => {
    setSessionConfig((prev) => ({
      ...prev,
      department: activeDepartment || prev.department,
      semester: activeSemester || "",
      division: activeDivision || "ALL",
      subjectCode: activeSubjectCode || "",
      classroom: activeClassroom || prev.classroom,
    }));
    setIsScanning(false);
    setSession(null);
    setRoster([]);
    setScanResult(null);
    setWarnedStudentIds(new Set());
  }, [
    activeDepartment,
    activeSemester,
    activeDivision,
    activeSubjectCode,
    activeClassroom,
  ]);

  useEffect(() => {
    fetchShortage();
    fetchEnrolledStudents();
  }, [fetchShortage, fetchEnrolledStudents]);

  const clearNotifications = useCallback(() => {
    notificationTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    notificationTimersRef.current.clear();
    setPresentNotifications([]);
  }, []);

  useEffect(() => {
    return () => {
      clearNotifications();
    };
  }, [clearNotifications]);

  const announceNewPresentStudents = useCallback((updatedRoster) => {
    if (!Array.isArray(updatedRoster)) return;

    const newlyPresent = [];
    for (const record of updatedRoster) {
      if (
        record &&
        record.status === "PRESENT" &&
        record.studentId &&
        !announcedPresentIdsRef.current.has(record.studentId)
      ) {
        announcedPresentIdsRef.current.add(record.studentId);
        newlyPresent.push({
          id: `${record.studentId}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 7)}`,
          studentId: record.studentId,
          name: record.name,
          confidence: Number(record.confidence) || 0,
          timestamp: Date.now(),
        });
      }
    }

    if (newlyPresent.length === 0) return;

    setPresentNotifications((prev) => [...prev, ...newlyPresent].slice(-3));

    for (const item of newlyPresent) {
      const timerId = setTimeout(() => {
        notificationTimersRef.current.delete(item.id);
        setPresentNotifications((prev) => prev.filter((t) => t.id !== item.id));
      }, 3000);
      notificationTimersRef.current.set(item.id, timerId);
    }
  }, []);

  const runBurstScan = useCallback(
    async (targetSessionId) => {
      const sid = targetSessionId || session?._id;
      if (!sid || burstInProgressRef.current || cameraSource !== "webcam") {
        return;
      }

      burstInProgressRef.current = true;
      setErrorMsg("");
      setBurstStatus({
        active: true,
        stage: "capturing",
        captured: 0,
        total: BURST_FRAME_COUNT,
        message: `Capturing 0/${BURST_FRAME_COUNT} frames...`,
      });

      try {
        const sharpestFrames = await cameraRef.current?.captureBurst({
          count: BURST_FRAME_COUNT,
          durationMs: BURST_DURATION_MS,
          topK: BURST_TOP_SHARPEST,
          maxWidth: 640,
          quality: 0.75,
          onProgress: ({ captured, total }) => {
            setBurstStatus({
              active: true,
              stage: "capturing",
              captured,
              total,
              message: `Capturing ${captured}/${total} frames...`,
            });
          },
        });

        if (!sharpestFrames || sharpestFrames.length === 0) {
          setBurstStatus({
            active: false,
            stage: "idle",
            captured: 0,
            total: BURST_FRAME_COUNT,
            message: "",
          });
          return;
        }

        setBurstStatus({
          active: true,
          stage: "processing",
          captured: BURST_FRAME_COUNT,
          total: BURST_FRAME_COUNT,
          message: `Capturing ${BURST_FRAME_COUNT}/${BURST_FRAME_COUNT} frames... -> Processing batch (${sharpestFrames.length} sharpest frames)...`,
        });

        const data = await scanBurst(sid, sharpestFrames, 0.34);
        setScanResult(data.scan || null);
        if (Array.isArray(data.roster)) {
          setRoster(data.roster);
          announceNewPresentStudents(data.roster);
        }
        setFramesSent((prev) => prev + (data.scan?.framesProcessed || sharpestFrames.length));

        const elapsedMs = data.scan?.processingTimeMs ?? 0;
        setBurstStatus({
          active: false,
          stage: "done",
          captured: BURST_FRAME_COUNT,
          total: BURST_FRAME_COUNT,
          message: `Burst scan complete: processed ${sharpestFrames.length} sharpest frames in ${elapsedMs} ms`,
        });
      } catch (err) {
        setErrorMsg(
          err?.response?.data?.error || err?.message || "Burst scan failed."
        );
        setBurstStatus({
          active: false,
          stage: "idle",
          captured: 0,
          total: BURST_FRAME_COUNT,
          message: "",
        });
      } finally {
        burstInProgressRef.current = false;
      }
    },
    [announceNewPresentStudents, cameraSource, session]
  );

  const captureAndScan = useCallback(async () => {
    if (
      !isScanning ||
      !session?._id ||
      session.status !== "ACTIVE" ||
      isScanningRequestInFlight.current ||
      burstInProgressRef.current
    ) {
      return;
    }

    let requestFn;
    if (cameraSource === "rtsp") {
      const cleanRtsp = rtspUrl.trim();
      if (!cleanRtsp) return;
      requestFn = () => scanRtsp(session._id, cleanRtsp, 0.34);
    } else {
      const imageBase64 = cameraRef.current?.captureFrame();
      if (!imageBase64) return;
      requestFn = () => scanFrame(session._id, imageBase64, 0.34);
    }

    isScanningRequestInFlight.current = true;
    try {
      const data = await requestFn();
      const now = performance.now();
      if (lastScanTimestampRef.current > 0) {
        const deltaSec = (now - lastScanTimestampRef.current) / 1000;
        if (deltaSec > 0.02) {
          const instantFps = Math.min(30, 1 / deltaSec);
          setLiveFps((prev) =>
            prev > 0 ? Number((prev * 0.6 + instantFps * 0.4).toFixed(1)) : Number(instantFps.toFixed(1))
          );
        }
      }
      lastScanTimestampRef.current = now;
      setScanResult(data.scan || null);
      if (Array.isArray(data.roster)) {
        setRoster(data.roster);
        announceNewPresentStudents(data.roster);
      }
      setFramesSent((prev) => prev + 1);
      setErrorMsg("");
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === "CLASS_WINDOW_ENDED") {
        setIsScanning(false);
        setExpiredMidSession(true);
        void refreshSchedule();
      }
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Frame scan failed."
      );
    } finally {
      isScanningRequestInFlight.current = false;
    }
  }, [announceNewPresentStudents, isScanning, session, cameraSource, rtspUrl, refreshSchedule]);

  const handleCameraReady = useCallback(() => {
    void captureAndScan();
  }, [captureAndScan]);

  useEffect(() => {
    if (!isScanning || !session?._id || session.status !== "ACTIVE") {
      return undefined;
    }

    // Immediate 0ms first scan attempt followed by non-overlapping 250ms polling.
    void captureAndScan();
    const intervalId = setInterval(() => {
      void captureAndScan();
    }, SCAN_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
      isScanningRequestInFlight.current = false;
    };
  }, [isScanning, session, captureAndScan]);

  function handleConfigChange(e) {
    const { name, value } = e.target;
    setSessionConfig((prev) => ({ ...prev, [name]: value }));
  }

  async function handleStartSession(e) {
    e.preventDefault();
    setErrorMsg("");

    if (
      cameraSource === "rtsp" &&
      !/^rtsps?:\/\//i.test(rtspUrl.trim())
    ) {
      setErrorMsg("Please enter a valid Classroom RTSP Camera URL (rtsp://...).");
      return;
    }

    setLoadingAction(true);
    try {
      const data = await startSession({
        subjectCode: sessionConfig.subjectCode.trim(),
        classroom: sessionConfig.classroom.trim(),
        department: sessionConfig.department.trim(),
        semester: sessionConfig.semester.trim(),
        division: sessionConfig.division.trim() || "ALL",
      });

      announcedPresentIdsRef.current = new Set();
      clearNotifications();
      setEmailBanner("");
      setSession(data.session);
      setRoster(Array.isArray(data.roster) ? data.roster : []);
      setScanResult(null);
      setFramesSent(0);
      setBurstStatus({
        active: false,
        stage: "idle",
        captured: 0,
        total: BURST_FRAME_COUNT,
        message: "",
      });
      setActivePanel("roster");
      setIsScanning(true);
      void refreshSchedule();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Unable to start session."
      );
    } finally {
      setLoadingAction(false);
    }
  }

  async function handleStopSession() {
    if (!session?._id) return;
    setLoadingAction(true);
    setIsScanning(false);

    try {
      const data = await endSession(session._id);
      setSession(data.session);
      if (Array.isArray(data.roster)) {
        setRoster(data.roster);
      }
      const dispatchedCount = Number(data.emailsDispatched) || 0;
      const detentionCount = Number(data.detentionWarningsSent) || 0;
      const errors = Array.isArray(data.emailErrors) ? data.emailErrors : [];
      const detentionErrors = Array.isArray(data.detentionWarningErrors)
        ? data.detentionWarningErrors
        : [];
      const allErrors = [...errors, ...detentionErrors];
      if (allErrors.length > 0) {
        setErrorMsg(
          `Failed to send ${allErrors.length} email(s): ${allErrors[0].reason}`
        );
      }

      if (detentionCount > 0) {
        setWarnedStudentIds((prev) => {
          const next = new Set(prev);
          const errorIds = new Set(detentionErrors.map((e) => e.studentId));
          roster.forEach((item) => {
            if (item?.studentId && !errorIds.has(item.studentId)) {
              next.add(item.studentId);
            }
          });
          return next;
        });
      }

      const bannerParts = [];
      if (dispatchedCount > 0) {
        bannerParts.push(
          `${dispatchedCount} absentee alert${dispatchedCount === 1 ? "" : "s"}`
        );
      }
      if (detentionCount > 0) {
        bannerParts.push(
          `${detentionCount} detention warning${detentionCount === 1 ? "" : "s"} (<75%)`
        );
      }
      setEmailBanner(
        bannerParts.length > 0
          ? `Session ended. Sent ${bannerParts.join(" and ")} to students & parents.`
          : allErrors.length > 0
          ? ""
          : "Session ended. All students marked present or already notified."
      );
      await fetchShortage();
      void refreshSchedule();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || "Failed to stop session."
      );
    } finally {
      setLoadingAction(false);
    }
  }

  async function handleToggleAttendance(record) {
    if (!record?._id) return;
    setTogglingId(record._id);
    setErrorMsg("");

    try {
      const data = await toggleAttendance(record._id);
      const updated = data.record;
      if (updated) {
        setRoster((prev) =>
          prev.map((item) => (item._id === updated._id ? updated : item))
        );
        if (data.emailDispatched) {
          setEmailBanner(
            `Absentee notification email sent to ${updated.name} (${updated.studentId}) and parent.`
          );
        } else if (data.emailError) {
          setErrorMsg(data.emailError);
        }
        await fetchShortage();
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to override attendance."
      );
    } finally {
      setTogglingId(null);
    }
  }

  async function handleGrantAttendance(studentId) {
    if (!session?._id || !studentId) return;
    setGranting(true);
    setErrorMsg("");
    setEmailBanner("");
    try {
      const data = await grantAttendance({
        sessionId: session._id,
        studentId,
        status: "PRESENT",
      });
      if (data.record) {
        setRoster((prev) => {
          const exists = prev.some((item) => item._id === data.record._id);
          if (exists) {
            return prev.map((item) =>
              item._id === data.record._id ? data.record : item
            );
          }
          return [...prev, data.record];
        });
        announceNewPresentStudents([data.record]);
        setEmailBanner(
          `Granted attendance to ${data.record.name} (${data.record.studentId}).`
        );
        await fetchShortage();
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to grant attendance."
      );
    } finally {
      setGranting(false);
    }
  }

  async function handleDeleteRecord(record) {
    if (!record?._id) return;
    const confirmed = window.confirm(
      `Remove ${record.name} (${record.studentId}) from this session's attendance roster?`
    );
    if (!confirmed) return;

    setDeletingRecordId(record._id);
    setErrorMsg("");
    setEmailBanner("");
    try {
      await deleteAttendanceRecord(record._id);
      setRoster((prev) => prev.filter((item) => item._id !== record._id));
      announcedPresentIdsRef.current.delete(record.studentId);
      setEmailBanner(
        `Removed ${record.name} (${record.studentId}) from session roster.`
      );
      await fetchShortage();
      void refreshSchedule();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to delete attendance record."
      );
    } finally {
      setDeletingRecordId(null);
    }
  }

  async function handleDeleteStudentFromShortage(student) {
    if (!student?.studentId) return;
    const confirmed = window.confirm(
      `Delete student ${student.name} (${student.studentId}) and all their attendance records?`
    );
    if (!confirmed) return;

    setDeletingStudentId(student.studentId);
    setErrorMsg("");
    setEmailBanner("");
    try {
      await deleteStudent(student.studentId);
      setRoster((prev) =>
        prev.filter((item) => item.studentId !== student.studentId)
      );
      announcedPresentIdsRef.current.delete(student.studentId);
      setEmailBanner(
        `Deleted student ${student.name} (${student.studentId}) and their attendance records.`
      );
      await Promise.all([fetchShortage(), fetchEnrolledStudents()]);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to delete student."
      );
    } finally {
      setDeletingStudentId(null);
    }
  }

  async function handleSendSingleDetentionWarning(student) {
    if (!student?.studentId) return;
    setWarningStudentId(student.studentId);
    setErrorMsg("");
    setEmailBanner("");

    try {
      const data = await sendDetentionWarning({
        studentId: student.studentId,
        department: student.department || activeDepartment,
        semester: student.semester || activeSemester,
        division: student.division || activeDivision,
        subjectCode: student.subjectCode || activeSubjectCode,
      });
      const details = Array.isArray(data.details) ? data.details : [];
      const sentIds = details
        .filter((d) => d.status === "SENT")
        .map((d) => d.studentId);
      const failed = details.find((d) => d.status === "FAILED");

      if (sentIds.length > 0) {
        setWarnedStudentIds((prev) => {
          const next = new Set(prev);
          sentIds.forEach((id) => next.add(id));
          return next;
        });
      }

      if ((data.sentCount || 0) > 0) {
        setEmailBanner(
          `Detention warning email sent to ${student.name} (${student.studentId}) and parent.`
        );
      } else {
        setErrorMsg(
          failed?.error || "Failed to send detention warning email."
        );
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send detention warning email."
      );
    } finally {
      setWarningStudentId(null);
    }
  }

  async function handleWarnAllLowAttendance() {
    setWarningAll(true);
    setErrorMsg("");
    setEmailBanner("");

    try {
      const data = await sendDetentionWarning({
        sendAll: true,
        department: activeDepartment,
        semester: activeSemester,
        division: activeDivision,
        subjectCode: activeSubjectCode,
      });
      const details = Array.isArray(data.details) ? data.details : [];
      const sentIds = details
        .filter((d) => d.status === "SENT")
        .map((d) => d.studentId);
      const firstFailure = details.find((d) => d.status === "FAILED");

      if (sentIds.length > 0) {
        setWarnedStudentIds((prev) => {
          const next = new Set(prev);
          sentIds.forEach((id) => next.add(id));
          return next;
        });
      }

      const sentCount = Number(data.sentCount) || 0;
      const failedCount = Number(data.failedCount) || 0;

      if (sentCount > 0) {
        setEmailBanner(
          `Sent ${sentCount} detention warning email${sentCount === 1 ? "" : "s"} to low-attendance (<75%) students & parents.`
        );
      }
      if (failedCount > 0) {
        setErrorMsg(
          `Failed to send ${failedCount} warning email${failedCount === 1 ? "" : "s"}: ${firstFailure?.error || "SMTP error"}`
        );
      }
      if (sentCount === 0 && failedCount === 0) {
        setEmailBanner("No students are currently below 75% attendance.");
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send bulk detention warning emails."
      );
    } finally {
      setWarningAll(false);
    }
  }

  async function handleResendEmail(record) {
    if (!record?._id) return;
    setResendingId(record._id);
    setErrorMsg("");
    setEmailBanner("");

    try {
      const data = await resendAttendanceEmail(record._id);
      if (data.record) {
        setRoster((prev) =>
          prev.map((item) => (item._id === data.record._id ? data.record : item))
        );
      }
      setEmailBanner(data.message || "Absentee email sent to student & parent");
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to send absentee email."
      );
    } finally {
      setResendingId(null);
    }
  }

  const totalFaces = scanResult?.totalFaces ?? 0;
  const unknownFaces = scanResult?.unknownCount ?? 0;
  const presentCount = roster.filter((r) => r.status === "PRESENT").length;
  const absentCount = roster.length - presentCount;
  const attendancePct =
    roster.length > 0 ? Math.round((presentCount / roster.length) * 100) : 0;

  const filteredRoster = useMemo(() => {
    const query = rosterSearch.trim().toLowerCase();
    return roster.filter((record) => {
      if (rosterStatusFilter !== "ALL" && record.status !== rosterStatusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        String(record.studentId || "").toLowerCase().includes(query) ||
        String(record.name || "").toLowerCase().includes(query)
      );
    });
  }, [roster, rosterSearch, rosterStatusFilter]);

  const rtspReady =
    cameraSource === "webcam" || /^rtsps?:\/\//i.test(rtspUrl.trim());

  const matchingTodaySlots = useMemo(() => {
    const cleanSub = String(sessionConfig.subjectCode || "").trim().toUpperCase();
    const cleanSem = Number(sessionConfig.semester);
    const cleanDiv = String(sessionConfig.division || "ALL").trim().toUpperCase();
    const cleanDept = String(sessionConfig.department || "").trim().toUpperCase();
    return (todayGate.slots || []).filter((slot) => {
      if (!isSlotForToday(slot, gateClock)) return false;
      if (String(slot.subjectCode || "").toUpperCase() !== cleanSub) return false;
      if (Number(slot.semester) !== cleanSem) return false;
      if (cleanDept && String(slot.department || "").toUpperCase() !== cleanDept) return false;
      const slotDiv = String(slot.division || "ALL").toUpperCase();
      return slotDiv === "ALL" || cleanDiv === "ALL" || slotDiv === cleanDiv;
    });
  }, [todayGate.slots, sessionConfig, gateClock]);

  const hasRecordedTodaySession = useMemo(
    () => Boolean((todayGate.slots || []).some((s) => s.sessionRecorded)),
    [todayGate.slots]
  );

  const activeScheduledSlot = useMemo(
    () =>
      matchingTodaySlots.find(
        (slot) => getSlotTimeWindowStatus(slot, gateClock) === "LIVE_NOW"
      ) ||
      matchingTodaySlots.find((slot) => isSlotOpenToday(slot, gateClock)) ||
      null,
    [matchingTodaySlots, gateClock]
  );

  const timeGateAllowed =
    todayGate.loaded && (demoTimeBypass || Boolean(activeScheduledSlot));

  const isAfterSixPm = gateClock.getHours() * 60 + gateClock.getMinutes() >= 18 * 60;

  // Auto-stop webcam & finalize any active scan immediately when the 1-hour slot window ends
  useEffect(() => {
    if (!kioskLocked) {
      autoFinalizingRef.current = false;
      return;
    }
    if (isScanning) {
      setIsScanning(false);
      setExpiredMidSession(true);
    }
    if (session?._id && session.status === "ACTIVE" && !autoFinalizingRef.current) {
      autoFinalizingRef.current = true;
      endSession(session._id)
        .then((res) => {
          if (res?.session) setSession(res.session);
          if (Array.isArray(res?.roster)) setRoster(res.roster);
          void refreshSchedule();
        })
        .catch(() => {});
    }
  }, [kioskLocked, isScanning, session?._id, session?.status, refreshSchedule]);

  const canStart =
    !isScanning &&
    !loadingAction &&
    timeGateAllowed &&
    rtspReady &&
    sessionConfig.subjectCode.trim() &&
    sessionConfig.classroom.trim() &&
    sessionConfig.department.trim() &&
    sessionConfig.semester.trim();

  const burstProgressPct =
    burstStatus.stage === "processing" || burstStatus.stage === "done"
      ? 100
      : Math.round((burstStatus.captured / Math.max(1, burstStatus.total)) * 100);

  const formattedTodayStr = todayFormatted || formatFullDayDate(gateClock);

  if (kioskLocked || (todayGate.loaded && isFacultyRole && !canLaunchKiosk)) {
    return (
      <div className="page-stack">
        <div className="page-header space-between wrap-row">
          <div>
            <h1>Live Classroom Attendance Session</h1>
            <p className="subtitle">
              Timetable-enforced biometric kiosk session guard.
            </p>
          </div>
          <span className="today-date-badge">
            <CalendarDays size={14} />
            {formattedTodayStr}
          </span>
        </div>

        <div className="card kiosk-locked-card">
          <div className="kiosk-locked-icon">
            <Lock size={28} />
          </div>
          <h2>
            {isAfterSixPm || expiredMidSession
              ? "Daily 6:00 PM Attendance Cutoff Reached — Kiosk Locked"
              : "Live Kiosk Unavailable Right Now"}
          </h2>
          <p className="muted-note">
            <strong>{formattedTodayStr}</strong> •{" "}
            {isAfterSixPm || expiredMidSession
              ? "Attendance for today locked at 6:00 PM. Active streams were finalized cleanly. Request HOD approval in Class Records to unlock edits."
              : (todayGate.slots || []).length > 0
                ? `Today's scheduled classes start later (${todayGate.slots
                    .map(
                      (s) =>
                        `${s.subjectCode} starts at ${formatTime12Hour(s.startTime)}`
                    )
                    .join(", ")}). Live Kiosk unlocks once a scheduled lecture begins and stays open until 6:00 PM.`
                : `Not scheduled for ${formattedTodayStr}. Arrange an Extra Lecture or wait for your next scheduled class.`}
          </p>
          <div className="kiosk-locked-actions">
            {hasRecordedTodaySession && (
              <button
                type="button"
                className="btn btn-emerald"
                onClick={() => onNavigate?.("records")}
              >
                <ClipboardList size={15} />
                Edit Today&apos;s Record in Class Records
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate?.("dashboard")}
            >
              Back to Dashboard
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onNavigate?.("timetable")}
            >
              View Weekly Timetable
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-header space-between wrap-row">
        <div>
          <div className="flex-row wrap-row mb-half">
            <span className="today-date-badge">
              <CalendarDays size={13} />
              {formattedTodayStr}
            </span>
          </div>
          <h1>Live Classroom Attendance Session</h1>
          <p className="subtitle">
            Immediate 0ms capture with continuous 250ms non-overlapping polling: marks
            PRESENT in 1 frame at &ge; 0.62 confidence or after 3 frames (&ge; 0.34).
          </p>
        </div>

        <div className="header-actions flex-row">
          {isScanning && cameraSource === "webcam" && session?._id && (
            <button
              type="button"
              className="btn btn-burst"
              onClick={() => runBurstScan(session._id)}
              disabled={burstStatus.active}
            >
              <Zap size={16} />
              {burstStatus.active
                ? "Burst Scanning..."
                : "⚡ 2s Burst Scan (50 Frames)"}
            </button>
          )}
          {session?._id && (
            <a
              href={getSessionExportUrl(session._id)}
              download
              className="btn btn-outline"
            >
              <Download size={16} />
              Download CSV
            </a>
          )}
        </div>
      </div>

      {shortageData.count > 0 && (
        <div className="alert alert-warning space-between">
          <div className="flex-row">
            <AlertTriangle size={18} />
            <span>
              <strong>Low Attendance (&lt;75%) Alert:</strong>{" "}
              {shortageData.count} student{shortageData.count === 1 ? "" : "s"}{" "}
              below 75% across {shortageData.completedSessionsCount} completed
              session{shortageData.completedSessionsCount === 1 ? "" : "s"}.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setActivePanel("shortage")}
          >
            View Shortage List
          </button>
        </div>
      )}

      {emailBanner && (
        <div className="alert alert-success space-between">
          <div className="flex-row">
            <Mail size={18} />
            <span>{emailBanner}</span>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setEmailBanner("")}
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

      {(burstStatus.active || burstStatus.stage === "done") && burstStatus.message && (
        <div className="card burst-progress-card">
          <div className="burst-progress-header">
            <span className="flex-row font-medium">
              <Zap size={16} />
              {burstStatus.message}
            </span>
            <span className="mono">{burstProgressPct}%</span>
          </div>
          <div className="burst-progress-track">
            <div
              className={`burst-progress-fill ${
                burstStatus.stage === "processing" ? "processing" : ""
              }`}
              style={{ width: `${burstProgressPct}%` }}
            />
          </div>
        </div>
      )}

      <form className="card session-setup-card" onSubmit={handleStartSession}>
        <div className="source-switch-row">
          <span className="source-switch-label">Camera Source</span>
          <div className="segmented-control" role="group" aria-label="Camera source">
            <button
              type="button"
              className={`segment-btn ${cameraSource === "webcam" ? "active" : ""}`}
              onClick={() => setCameraSource("webcam")}
              disabled={isScanning}
            >
              <Video size={15} />
              Browser Webcam
            </button>
            <button
              type="button"
              className={`segment-btn ${cameraSource === "rtsp" ? "active" : ""}`}
              onClick={() => setCameraSource("rtsp")}
              disabled={isScanning}
            >
              <Cctv size={15} />
              Classroom RTSP Camera URL
            </button>
          </div>
        </div>

        {cameraSource === "rtsp" && (
          <div className="rtsp-input-row">
            <label className="field">
              <span>Classroom RTSP Stream URL</span>
              <input
                type="url"
                name="rtspUrl"
                placeholder="rtsp://username:password@192.168.1.50:554/stream1"
                value={rtspUrl}
                onChange={(e) => setRtspUrl(e.target.value)}
                disabled={isScanning}
                required
              />
            </label>
          </div>
        )}

        {todayGate.loaded && !isScanning && (
          <div
            className={`time-gate-strip ${
              activeScheduledSlot
                ? "gate-live"
                : demoTimeBypass
                  ? "gate-bypass"
                  : "gate-locked"
            }`}
          >
            {activeScheduledSlot ? (
              <>
                <Radio size={15} />
                {(activeScheduledSlot.isExtra ||
                  activeScheduledSlot.isExtraLecture ||
                  Boolean(activeScheduledSlot.specificDate)) && (
                  <span className="extra-lecture-card-stamp inline-stamp">
                    ★ EXTRA LECTURE • Today Only
                  </span>
                )}
                <span>
                  <strong>
                    Open until 6:00 PM today ({formattedTodayStr}):
                  </strong>{" "}
                  {activeScheduledSlot.subjectCode} (Scheduled{" "}
                  {formatTime12Hour(activeScheduledSlot.startTime)} –{" "}
                  {formatTime12Hour(activeScheduledSlot.endTime)}) in{" "}
                  {activeScheduledSlot.room}
                </span>
              </>
            ) : demoTimeBypass ? (
              <>
                <Clock size={15} />
                <span>
                  <strong>Demo Time-Lock Bypass ON:</strong> Off-schedule scanning is
                  unlocked in Institution Settings.
                </span>
              </>
            ) : (
              <>
                <Lock size={15} />
                {!isAfterSixPm &&
                  matchingTodaySlots.length > 0 &&
                  (matchingTodaySlots[0].isExtra ||
                    matchingTodaySlots[0].isExtraLecture ||
                    Boolean(matchingTodaySlots[0].specificDate)) && (
                    <span className="extra-lecture-card-stamp inline-stamp">
                      ★ EXTRA LECTURE • Today Only
                    </span>
                  )}
                <span>
                  <strong>{formattedTodayStr} • Time-Lock Active:</strong>{" "}
                  {isAfterSixPm
                    ? "Attendance for today locked at 6:00 PM. Request HOD approval in Class Records to edit."
                    : matchingTodaySlots.length > 0
                      ? `${sessionConfig.subjectCode || "This subject"} starts at ${formatTime12Hour(
                          matchingTodaySlots[0].startTime
                        )} on ${formattedTodayStr} (open until 6:00 PM once started).`
                      : `Locked: ${sessionConfig.subjectCode || "This subject"} has no lecture scheduled on ${formattedTodayStr}.`}
                </span>
                {hasRecordedTodaySession && (
                  <button
                    type="button"
                    className="btn btn-outline btn-xs"
                    style={{ marginLeft: "auto" }}
                    onClick={() => onNavigate?.("records")}
                  >
                    <ClipboardList size={12} />
                    Edit Today&apos;s Record in Class Records
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <div className="setup-row">
          <label className="field">
            <span>Subject Code</span>
            <input
              type="text"
              name="subjectCode"
              placeholder="e.g. CS501"
              value={sessionConfig.subjectCode}
              onChange={handleConfigChange}
              disabled={isScanning}
              readOnly={Boolean(activeSubjectCode)}
              required
            />
          </label>

          <label className="field">
            <span>Classroom</span>
            <input
              type="text"
              name="classroom"
              placeholder="e.g. LH-302"
              value={sessionConfig.classroom}
              onChange={handleConfigChange}
              disabled={isScanning}
              required
            />
          </label>

          <label className="field">
            <span>Department</span>
            <input
              type="text"
              name="department"
              placeholder="e.g. CSE"
              value={sessionConfig.department}
              onChange={handleConfigChange}
              disabled={isScanning}
              required
            />
          </label>

          <label className="field">
            <span>Semester</span>
            <input
              type="text"
              name="semester"
              placeholder="e.g. 6"
              value={sessionConfig.semester}
              onChange={handleConfigChange}
              disabled={isScanning}
              readOnly={Boolean(activeSemester)}
              required
            />
          </label>

          <label className="field">
            <span>Division</span>
            <input
              type="text"
              name="division"
              placeholder="e.g. A or ALL"
              value={sessionConfig.division}
              onChange={handleConfigChange}
              disabled={isScanning}
              readOnly={Boolean(activeSubject?.division)}
              required
            />
          </label>

          <div className="setup-action">
            {!isScanning ? (
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!canStart}
              >
                <Play size={16} />
                {loadingAction ? "Starting..." : "Start Scan"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleStopSession}
                disabled={loadingAction}
              >
                <Square size={16} />
                {loadingAction ? "Stopping..." : "Stop Scan"}
              </button>
            )}
          </div>
        </div>

        {session && (
          <div className="session-status-bar">
            <span className={`live-pill ${isScanning ? "active" : ""}`}>
              <Radio size={14} />
              {isScanning
                ? `${
                    cameraSource === "rtsp"
                      ? "FAST RTSP SCAN (250ms)"
                      : "FAST LIVE SCAN (250ms)"
                  } • Frames Scanned: ${framesSent}`
                : `Session ${session.status}`}
            </span>
            <span className="muted-note">
              {session.subjectCode} • {session.classroom} • {session.department} Sem{" "}
              {session.semester}
            </span>
          </div>
        )}
      </form>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-icon kpi-blue">
            <Users size={20} />
          </div>
          <div>
            <span className="kpi-label">Total Faces (Frame)</span>
            <strong className="kpi-value">{totalFaces}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-icon kpi-red">
            <UserX size={20} />
          </div>
          <div>
            <span className="kpi-label">Unknown Faces</span>
            <strong className="kpi-value">{unknownFaces}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-icon kpi-green">
            <UserCheck size={20} />
          </div>
          <div>
            <span className="kpi-label">Present Count</span>
            <strong className="kpi-value">
              {presentCount} / {roster.length}
            </strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-icon kpi-indigo">
            <Percent size={20} />
          </div>
          <div>
            <span className="kpi-label">Attendance %</span>
            <strong className="kpi-value">{attendancePct}%</strong>
          </div>
        </div>
      </div>

      <div className="session-workspace">
        <div className="card">
          <div className="card-header space-between">
            <h2>
              {cameraSource === "rtsp"
                ? "Classroom RTSP Camera Feed"
                : "Classroom Camera Feed"}
            </h2>
            <div className="flex-row">
              <span className="hint-pill">
                {cameraSource === "rtsp" ? "RTSP IP Stream" : "Browser Webcam"}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => cameraRef.current?.enterFullscreen()}
                title="Open Camera Feed in Full-Screen Kiosk Mode"
              >
                <Maximize2 size={14} />
                ⛶ Full Screen
              </button>
            </div>
          </div>
          <CameraFeed
            ref={cameraRef}
            isActive={isScanning}
            mode={cameraSource}
            scanResult={scanResult}
            roster={roster}
            notifications={presentNotifications}
            fps={liveFps}
            onCameraError={setErrorMsg}
            onCameraReady={handleCameraReady}
          />
        </div>

        <div className="card">
          <div className="panel-tabs">
            <button
              type="button"
              className={`panel-tab ${activePanel === "roster" ? "active" : ""}`}
              onClick={() => setActivePanel("roster")}
            >
              Session Roster ({roster.length})
            </button>
            <button
              type="button"
              className={`panel-tab ${activePanel === "shortage" ? "active" : ""}`}
              onClick={() => setActivePanel("shortage")}
            >
              <AlertTriangle size={14} />
              Low Attendance (&lt;75%)
              <span className="count-pill">{shortageData.count}</span>
            </button>
          </div>

          {activePanel === "roster" ? (
            <div className="roster-panel-stack">
              <div className="directory-toolbar roster-filter-bar">
                <div className="directory-search roster-search-box">
                  <Search size={14} />
                  <input
                    type="search"
                    placeholder="Search roll no or name..."
                    aria-label="Filter session roster"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                  />
                </div>
                <div className="filter-pills" role="group" aria-label="Roster status filter">
                  <button
                    type="button"
                    className={`filter-pill ${rosterStatusFilter === "ALL" ? "active" : ""}`}
                    onClick={() => setRosterStatusFilter("ALL")}
                  >
                    All ({roster.length})
                  </button>
                  <button
                    type="button"
                    className={`filter-pill ${rosterStatusFilter === "PRESENT" ? "active" : ""}`}
                    onClick={() => setRosterStatusFilter("PRESENT")}
                  >
                    Present ({presentCount})
                  </button>
                  <button
                    type="button"
                    className={`filter-pill ${rosterStatusFilter === "ABSENT" ? "active" : ""}`}
                    onClick={() => setRosterStatusFilter("ABSENT")}
                  >
                    Absent ({absentCount})
                  </button>
                </div>
              </div>

              <AttendanceTable
                roster={filteredRoster}
                onToggle={handleToggleAttendance}
                togglingId={togglingId}
                onResendEmail={handleResendEmail}
                resendingId={resendingId}
                onDeleteRecord={handleDeleteRecord}
                deletingRecordId={deletingRecordId}
                enrolledStudents={enrolledStudents}
                onGrantAttendance={session?._id ? handleGrantAttendance : undefined}
                granting={granting}
              />
            </div>
          ) : (
            <div className="shortage-panel">
              <div className="shortage-toolbar">
                <span className="muted-note">
                  Across {shortageData.completedSessionsCount} completed session
                  {shortageData.completedSessionsCount === 1 ? "" : "s"}
                </span>
                <div className="table-actions-inline">
                  <button
                    type="button"
                    className="btn btn-warning btn-sm"
                    onClick={handleWarnAllLowAttendance}
                    disabled={
                      warningAll ||
                      loadingShortage ||
                      shortageData.students.length === 0
                    }
                  >
                    {warningAll ? (
                      <RefreshCw size={13} className="spin" />
                    ) : (
                      <Mail size={13} />
                    )}
                    {warningAll ? "Sending Warnings..." : "✉ Warn All (<75%)"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={fetchShortage}
                    disabled={loadingShortage || warningAll}
                  >
                    <RefreshCw
                      size={13}
                      className={loadingShortage ? "spin" : ""}
                    />
                    Refresh
                  </button>
                </div>
              </div>

              {shortageData.students.length === 0 ? (
                <p className="muted-note">
                  No students below 75% attendance across completed sessions.
                </p>
              ) : (
                <div className="table-wrapper">
                  <table className="attendance-table">
                    <thead>
                      <tr>
                        <th>Roll No</th>
                        <th>Name</th>
                        <th>Dept / Sem</th>
                        <th>Attended</th>
                        <th>Attendance %</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shortageData.students.map((student) => {
                        const isSendingWarning =
                          warningStudentId === student.studentId;
                        const isWarningSent = warnedStudentIds.has(
                          student.studentId
                        );
                        const rowDisabled =
                          deletingStudentId === student.studentId ||
                          isSendingWarning ||
                          warningAll;

                        return (
                          <tr key={student.studentId}>
                            <td className="mono">{student.studentId}</td>
                            <td className="font-medium">{student.name}</td>
                            <td>
                              {student.department || "—"} /{" "}
                              {student.semester || "—"}
                            </td>
                            <td className="mono">
                              {student.presentSessions} / {student.totalSessions}
                            </td>
                            <td>
                              <span className="status-badge status-absent">
                                {student.attendancePercentage}%
                              </span>
                            </td>
                            <td className="text-right">
                              <div className="table-actions-inline">
                                <button
                                  type="button"
                                  className={`btn btn-sm ${
                                    isWarningSent ? "btn-sent" : "btn-warning"
                                  }`}
                                  onClick={() =>
                                    handleSendSingleDetentionWarning(student)
                                  }
                                  disabled={rowDisabled}
                                  title="Send <75% detention warning email to student and parent"
                                >
                                  {isSendingWarning ? (
                                    <RefreshCw size={13} className="spin" />
                                  ) : isWarningSent ? (
                                    <CheckCircle2 size={13} />
                                  ) : (
                                    <Mail size={13} />
                                  )}
                                  {isSendingWarning
                                    ? "Sending..."
                                    : isWarningSent
                                      ? "✓ Warning Sent"
                                      : "✉ Detention Warning"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => setEditingStudent(student)}
                                  disabled={
                                    deletingStudentId === student.studentId
                                  }
                                >
                                  <Edit3 size={13} />
                                  Edit Attendance
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() =>
                                    handleDeleteStudentFromShortage(student)
                                  }
                                  disabled={
                                    deletingStudentId === student.studentId
                                  }
                                >
                                  <Trash2 size={13} />
                                  {deletingStudentId === student.studentId
                                    ? "Deleting..."
                                    : "Delete Student"}
                                </button>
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
          )}
        </div>
      </div>

      {editingStudent && (
        <StudentHistoryModal
          student={editingStudent}
          semester={editingStudent.semester || activeSemester}
          division={editingStudent.division || activeDivision}
          subjectCode={editingStudent.subjectCode || activeSubjectCode}
          onClose={() => setEditingStudent(null)}
          onAttendanceChanged={async () => {
            await fetchShortage();
            if (session?._id) {
              try {
                const updatedSession = await getSession(session._id);
                if (Array.isArray(updatedSession.roster)) {
                  setRoster(updatedSession.roster);
                }
              } catch {
                // Keep UI functional if active session refresh fails.
              }
            }
          }}
        />
      )}
    </div>
  );
}
