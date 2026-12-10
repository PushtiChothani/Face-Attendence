import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Cctv, CheckCircle2, RefreshCw, Video, VideoOff, X } from "lucide-react";

const LABEL_SMOOTHING_WINDOW_MS = 1500;
const LABEL_SMOOTHING_MIN_IOU = 0.45;
const LOCKED_ROSTER_MIN_SIMILARITY = 0.28;

/**
 * Compute Intersection over Union (IoU) between two [x1, y1, x2, y2] bounding boxes.
 */
function computeIoU(boxA, boxB) {
  if (
    !Array.isArray(boxA) ||
    !Array.isArray(boxB) ||
    boxA.length < 4 ||
    boxB.length < 4
  ) {
    return 0;
  }

  const xA = Math.max(Number(boxA[0]), Number(boxB[0]));
  const yA = Math.max(Number(boxA[1]), Number(boxB[1]));
  const xB = Math.min(Number(boxA[2]), Number(boxB[2]));
  const yB = Math.min(Number(boxA[3]), Number(boxB[3]));

  const interW = Math.max(0, xB - xA);
  const interH = Math.max(0, yB - yA);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA =
    Math.max(0, Number(boxA[2]) - Number(boxA[0])) *
    Math.max(0, Number(boxA[3]) - Number(boxA[1]));
  const areaB =
    Math.max(0, Number(boxB[2]) - Number(boxB[0])) *
    Math.max(0, Number(boxB[3]) - Number(boxB[1]));
  const unionArea = areaA + areaB - interArea;

  return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Format an unknown-face label, including best candidate similarity when available.
 */
function formatUnknownLabel(topCandidateScore) {
  if (typeof topCandidateScore === "number" && Number.isFinite(topCandidateScore)) {
    const pct = Math.max(0, Math.round(topCandidateScore * 100));
    return `Unknown (Best: ${pct}%)`;
  }
  return "Unknown";
}

/**
 * Draw a labeled bounding box onto the overlay canvas.
 */
function drawBox(ctx, bbox, label, color) {
  if (!Array.isArray(bbox) || bbox.length < 4) return;
  const [x1, y1, x2, y2] = bbox;
  const width = Math.max(1, x2 - x1);
  const height = Math.max(1, y2 - y1);

  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(x1, y1, width, height);

  ctx.font = "600 14px Inter, system-ui, sans-serif";
  const textMetrics = ctx.measureText(label);
  const padX = 8;
  const labelHeight = 24;
  const labelWidth = textMetrics.width + padX * 2;
  const labelY = Math.max(0, y1 - labelHeight);

  ctx.fillStyle = color;
  ctx.fillRect(x1, labelY, labelWidth, labelHeight);

  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x1 + padX, labelY + labelHeight / 2);
}

/**
 * Estimate frame sharpness via sampled horizontal + vertical luminance gradient variance.
 */
function computeFrameSharpness(ctx, width, height) {
  const { data } = ctx.getImageData(0, 0, width, height);
  const stride = 2;
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 0; y < height - stride; y += stride) {
    const rowOffset = y * width * 4;
    const nextRowOffset = (y + stride) * width * 4;

    for (let x = 0; x < width - stride; x += stride) {
      const idx = rowOffset + x * 4;
      const rightIdx = idx + stride * 4;
      const downIdx = nextRowOffset + x * 4;

      const luma =
        0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const lumaRight =
        0.299 * data[rightIdx] +
        0.587 * data[rightIdx + 1] +
        0.114 * data[rightIdx + 2];
      const lumaDown =
        0.299 * data[downIdx] +
        0.587 * data[downIdx + 1] +
        0.114 * data[downIdx + 2];

      const grad = Math.abs(lumaRight - luma) + Math.abs(lumaDown - luma);
      sum += grad;
      sumSq += grad * grad;
      count += 1;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera permission denied. Allow camera access in your browser settings and click Retry Camera.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No webcam detected. Connect a camera device and click Retry Camera.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera is in use by another app or tab. Close other video apps and click Retry Camera.";
  }
  return err?.message || "Unable to access classroom camera.";
}

function isVideoFrameReady(video) {
  return Boolean(
    video &&
      video.readyState === 4 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
  );
}

const CameraFeed = forwardRef(function CameraFeed(
  {
    isActive = false,
    mode = "webcam",
    scanResult = null,
    roster = [],
    notifications = [],
    fps = 0,
    onCameraError,
    onCameraReady,
  },
  ref
) {
  const cameraContainerRef = useRef(null);
  const videoRef = useRef(null);
  const rtspImgRef = useRef(null);
  const captureCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const streamRef = useRef(null);
  const recentMatchesRef = useRef(new Map());

  const [cameraReady, setCameraReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mediaAspect, setMediaAspect] = useState(4 / 3);

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === cameraContainerRef.current);
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  useImperativeHandle(ref, () => ({
    async enterFullscreen() {
      const el = cameraContainerRef.current;
      if (!el?.requestFullscreen) return;
      try {
        await el.requestFullscreen();
      } catch {
        // Ignore fullscreen rejection if browser blocks gesture.
      }
    },

    captureFrame() {
      if (mode !== "webcam") return null;
      const video = videoRef.current;
      const canvas = captureCanvasRef.current;
      if (!canvas || !isVideoFrameReady(video)) {
        return null;
      }

      const maxWidth = 480;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const targetWidth = Math.max(1, Math.round(video.videoWidth * scale));
      const targetHeight = Math.max(1, Math.round(video.videoHeight * scale));

      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      return canvas.toDataURL("image/jpeg", 0.75);
    },

    async captureBurst({
      count = 50,
      durationMs = 1800,
      topK = 6,
      maxWidth = 640,
      quality = 0.75,
      onProgress,
    } = {}) {
      if (mode !== "webcam") return [];
      const video = videoRef.current;
      const canvas = captureCanvasRef.current;
      if (!canvas || !isVideoFrameReady(video)) {
        return [];
      }

      const scale = Math.min(1, maxWidth / video.videoWidth);
      const targetWidth = Math.max(1, Math.round(video.videoWidth * scale));
      const targetHeight = Math.max(1, Math.round(video.videoHeight * scale));

      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return [];

      const intervalMs = Math.max(10, Math.floor(durationMs / count));
      const candidates = [];

      for (let i = 0; i < count; i += 1) {
        if (!streamRef.current || !videoRef.current || !isVideoFrameReady(video)) {
          break;
        }

        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
        const sharpness = computeFrameSharpness(ctx, targetWidth, targetHeight);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        candidates.push({ sharpness, dataUrl });

        onProgress?.({
          stage: "capturing",
          captured: i + 1,
          total: count,
        });

        if (i < count - 1) {
          await sleep(intervalMs);
        }
      }

      candidates.sort((a, b) => b.sharpness - a.sharpness);
      return candidates.slice(0, topK).map((item) => item.dataUrl);
    },
  }));

  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      setErrorMsg("");
      if (!navigator.mediaDevices?.getUserMedia) {
        const msg = "Browser camera API (getUserMedia) is unavailable.";
        setErrorMsg(msg);
        onCameraError?.(msg);
        return;
      }

      try {
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              facingMode: "user",
            },
            audio: false,
          });
        } catch (constraintErr) {
          if (
            constraintErr?.name === "OverconstrainedError" ||
            constraintErr?.name === "ConstraintNotSatisfiedError"
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
          } else {
            throw constraintErr;
          }
        }

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});

          const markReady = () => {
            if (!cancelled && isVideoFrameReady(video)) {
              setMediaAspect(video.videoWidth / video.videoHeight);
              setCameraReady(true);
              onCameraReady?.();
            }
          };

          if (isVideoFrameReady(video)) {
            markReady();
          } else {
            video.addEventListener("canplay", markReady, { once: true });
            video.addEventListener("loadeddata", markReady, { once: true });
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = formatCameraError(err);
        setErrorMsg(msg);
        setCameraReady(false);
        onCameraError?.(msg);
      }
    }

    function stopCamera() {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraReady(false);

      const overlay = overlayCanvasRef.current;
      if (overlay) {
        const ctx = overlay.getContext("2d");
        ctx?.clearRect(0, 0, overlay.width, overlay.height);
      }
    }

    if (isActive && mode === "webcam") {
      startCamera();
    } else {
      stopCamera();
    }

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isActive, mode, retryCount, onCameraError, onCameraReady]);

  useEffect(() => {
    if (!isActive) {
      recentMatchesRef.current.clear();
      return;
    }
    if (!scanResult) return;

    const now = Date.now();
    for (const [sid, entry] of recentMatchesRef.current.entries()) {
      if (now - entry.timestamp > LABEL_SMOOTHING_WINDOW_MS) {
        recentMatchesRef.current.delete(sid);
      }
    }

    const matches = Array.isArray(scanResult.matches) ? scanResult.matches : [];
    for (const match of matches) {
      if (
        match &&
        !match.isUnknown &&
        match.studentId &&
        Array.isArray(match.bbox) &&
        match.bbox.length >= 4
      ) {
        recentMatchesRef.current.set(match.studentId, {
          studentId: match.studentId,
          name: match.name,
          confidence: match.confidence,
          bbox: match.bbox,
          timestamp: now,
        });
      }
    }
  }, [isActive, scanResult]);

  function drawOverlayBoxes() {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;

    const sourceEl = mode === "rtsp" ? rtspImgRef.current : videoRef.current;
    const rawWidth =
      mode === "rtsp"
        ? sourceEl?.naturalWidth || 640
        : sourceEl?.videoWidth || 640;
    const rawHeight =
      mode === "rtsp"
        ? sourceEl?.naturalHeight || 480
        : sourceEl?.videoHeight || 480;

    if (rawWidth > 0 && rawHeight > 0) {
      const ratio = rawWidth / rawHeight;
      if (Math.abs(ratio - mediaAspect) > 0.01) {
        setMediaAspect(ratio);
      }
    }

    // Webcam frames are captured at max 480px width, so match overlay coordinates to 480px width.
    const width = mode === "webcam" ? Math.min(480, rawWidth) : rawWidth;
    const height =
      mode === "webcam" && rawWidth > 0
        ? Math.max(1, Math.round(rawHeight * (width / rawWidth)))
        : rawHeight;

    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }

    const ctx = overlay.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!isActive || !scanResult) return;

    const now = Date.now();
    const presentRosterMap = new Map();
    if (Array.isArray(roster)) {
      for (const entry of roster) {
        if (entry?.studentId && entry.status === "PRESENT") {
          presentRosterMap.set(entry.studentId, entry);
        }
      }
    }

    const resolveSmoothedMatch = (bbox, candidateStudentId, candidateName, candidateScore) => {
      let bestRecent = null;
      let bestIoU = 0;
      for (const entry of recentMatchesRef.current.values()) {
        if (now - entry.timestamp > LABEL_SMOOTHING_WINDOW_MS) continue;
        const iou = computeIoU(bbox, entry.bbox);
        if (iou >= LABEL_SMOOTHING_MIN_IOU && iou > bestIoU) {
          bestIoU = iou;
          bestRecent = entry;
        }
      }
      if (bestRecent) {
        return {
          name: bestRecent.name,
          confidence: bestRecent.confidence,
        };
      }

      if (
        candidateStudentId &&
        presentRosterMap.has(candidateStudentId) &&
        typeof candidateScore === "number" &&
        Number.isFinite(candidateScore) &&
        candidateScore >= LOCKED_ROSTER_MIN_SIMILARITY
      ) {
        const locked = presentRosterMap.get(candidateStudentId);
        return {
          name: locked.name || candidateName || candidateStudentId,
          confidence: candidateScore,
        };
      }

      return null;
    };

    const matches = Array.isArray(scanResult.matches) ? scanResult.matches : [];
    for (const match of matches) {
      if (!match) continue;
      if (match.isUnknown || !match.studentId) {
        const score = match.topCandidateScore ?? scanResult.topCandidateScore;
        const smoothed = resolveSmoothedMatch(
          match.bbox,
          match.topCandidateStudentId,
          match.topCandidateName,
          score
        );
        if (smoothed) {
          const pct = ((Number(smoothed.confidence) || 0) * 100).toFixed(1);
          drawBox(ctx, match.bbox, `${smoothed.name} (${pct}%)`, "#22c55e");
        } else {
          drawBox(ctx, match.bbox, formatUnknownLabel(score), "#ef4444");
        }
      } else {
        const pct = ((Number(match.confidence) || 0) * 100).toFixed(1);
        drawBox(ctx, match.bbox, `${match.name} (${pct}%)`, "#22c55e");
      }
    }

    const unknownBoxes = Array.isArray(scanResult.unknownBoxes)
      ? scanResult.unknownBoxes
      : [];
    for (const item of unknownBoxes) {
      const bbox = Array.isArray(item) ? item : item?.bbox;
      if (!Array.isArray(bbox)) continue;

      const score = Array.isArray(item)
        ? scanResult.topCandidateScore
        : item.topCandidateScore ?? scanResult.topCandidateScore;
      const candidateId = Array.isArray(item) ? undefined : item.topCandidateStudentId;
      const candidateName = Array.isArray(item) ? undefined : item.topCandidateName;

      const smoothed = resolveSmoothedMatch(bbox, candidateId, candidateName, score);
      if (smoothed) {
        const pct = ((Number(smoothed.confidence) || 0) * 100).toFixed(1);
        drawBox(ctx, bbox, `${smoothed.name} (${pct}%)`, "#22c55e");
      } else {
        drawBox(ctx, bbox, formatUnknownLabel(score), "#ef4444");
      }
    }

    if ((scanResult.unknownCount || 0) > 0 && unknownBoxes.length === 0) {
      const hasTopScore =
        typeof scanResult.topCandidateScore === "number" &&
        Number.isFinite(scanResult.topCandidateScore);
      const badgeText = hasTopScore
        ? `Unknown: ${scanResult.unknownCount} (Best: ${Math.max(
            0,
            Math.round(scanResult.topCandidateScore * 100)
          )}%)`
        : `Unknown: ${scanResult.unknownCount}`;
      ctx.font = "700 14px Inter, system-ui, sans-serif";
      const textWidth = ctx.measureText(badgeText).width;
      const boxWidth = textWidth + 20;
      const x = Math.max(12, overlay.width - boxWidth - 12);
      const y = 12;

      ctx.fillStyle = "#ef4444";
      ctx.fillRect(x, y, boxWidth, 28);
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, x + 10, y + 14);
    }
  }

  useEffect(() => {
    drawOverlayBoxes();
  });

  async function handleExitFullscreen() {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore fullscreen exit errors.
      }
    }
  }

  const rtspPreviewUrl = mode === "rtsp" ? scanResult?.frameBase64 || "" : "";
  const visibleNotifications = Array.isArray(notifications)
    ? notifications.slice(-3)
    : [];
  const recognizedCount = Array.isArray(scanResult?.matches)
    ? scanResult.matches.filter((m) => m && !m.isUnknown && m.studentId).length
    : 0;

  return (
    <div className="camera-card biometric-frame-wrap">
      <div
        ref={cameraContainerRef}
        className={`camera-stage biometric-stage ${isFullscreen ? "is-fullscreen" : ""} ${
          isActive ? "is-scanning" : ""
        }`}
      >
        {/* Biometric Scanner Reticle & Live Status HUD */}
        <div className="biometric-reticle" aria-hidden="true">
          <span className="reticle-corner tl" />
          <span className="reticle-corner tr" />
          <span className="reticle-corner bl" />
          <span className="reticle-corner br" />
          {isActive && <span className="biometric-scan-beam" />}
        </div>

        <div className="biometric-hud-top">
          <span className={`biometric-fps-pill ${isActive ? "live" : ""}`}>
            <span className="hud-dot" />
            {isActive
              ? `${mode === "rtsp" ? "RTSP" : "CAM"} LIVE • ${
                  fps > 0 ? `${fps.toFixed(1)} FPS` : "4.0 FPS"
                }`
              : "BIOMETRIC STANDBY"}
          </span>
          {isActive && scanResult && (
            <span className="biometric-match-pill mono">
              {recognizedCount} matched • {scanResult.totalFaces ?? 0} faces
            </span>
          )}
        </div>

        <div
          className="camera-media-frame"
          style={{ "--cam-aspect": `${mediaAspect}` }}
        >
          {mode === "webcam" ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="camera-video"
            />
          ) : (
            rtspPreviewUrl && (
              <img
                ref={rtspImgRef}
                src={rtspPreviewUrl}
                alt="Latest RTSP classroom frame"
                className="camera-video"
                onLoad={drawOverlayBoxes}
              />
            )
          )}

          <canvas ref={overlayCanvasRef} className="camera-overlay" />
        </div>

        <canvas ref={captureCanvasRef} style={{ display: "none" }} />

        {isFullscreen && (
          <button
            type="button"
            className="kiosk-exit-btn"
            onClick={handleExitFullscreen}
            title="Exit Full Screen (Esc)"
          >
            <X size={16} />
            ✕ Exit Full Screen
          </button>
        )}

        {visibleNotifications.length > 0 && (
          <div className="present-toast-stack" aria-live="polite">
            {visibleNotifications.map((toast) => (
              <div key={toast.id} className="present-toast-card">
                <div className="present-toast-icon">
                  <CheckCircle2 size={22} />
                </div>
                <div className="present-toast-body">
                  <span className="present-toast-badge">MARKED PRESENT</span>
                  <div className="present-toast-name">{toast.name}</div>
                  <div className="present-toast-meta">
                    <span className="mono">{toast.studentId}</span>
                    <span>•</span>
                    <span className="mono">
                      {((Number(toast.confidence) || 0) * 100).toFixed(1)}% match
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {!isActive && (
          <div className="camera-placeholder">
            {mode === "rtsp" ? <Cctv size={40} /> : <VideoOff size={40} />}
            <p>
              {mode === "rtsp"
                ? "RTSP camera idle — enter camera URL and start session"
                : "Camera idle — start a session to begin fast live scanning"}
            </p>
          </div>
        )}

        {isActive && mode === "webcam" && !cameraReady && !errorMsg && (
          <div className="camera-placeholder">
            <Video size={36} />
            <p>Initializing webcam stream...</p>
          </div>
        )}

        {isActive && mode === "rtsp" && !rtspPreviewUrl && (
          <div className="camera-placeholder">
            <Cctv size={36} />
            <p>Polling RTSP IP camera at 250ms...</p>
          </div>
        )}

        {errorMsg && mode === "webcam" && (
          <div className="camera-placeholder camera-error">
            <VideoOff size={36} />
            <p>{errorMsg}</p>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setErrorMsg("");
                setRetryCount((prev) => prev + 1);
              }}
            >
              <RefreshCw size={14} />
              Retry Camera
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

export default CameraFeed;
