import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  IdCard,
  Mail,
  RefreshCw,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  VideoOff,
} from "lucide-react";
import { selfEnrollStudent, selfVerifyStudent } from "../api/client";
import StudentAvatar from "../components/StudentAvatar";

const GUIDED_ANGLES = [
  {
    key: "front",
    title: "1. Look Straight Ahead",
    instruction: "Center your face inside the oval and look directly into the camera.",
  },
  {
    key: "left",
    title: "2. Turn Slightly Left",
    instruction: "Gently turn your head ~15° to the left while staying inside the oval.",
  },
  {
    key: "right",
    title: "3. Turn Slightly Right",
    instruction: "Gently turn your head ~15° to the right while staying inside the oval.",
  },
];

export default function StudentSelfEnroll() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [step, setStep] = useState(1); // 1 = verify, 2 = capture, 3 = done
  const [identityForm, setIdentityForm] = useState({
    studentId: "",
    studentEmail: "",
  });
  const [verifiedStudent, setVerifiedStudent] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const [captures, setCaptures] = useState([null, null, null]);
  const [activeSlot, setActiveSlot] = useState(0);
  const [cameraError, setCameraError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [enrolledStudent, setEnrolledStudent] = useState(null);

  useEffect(() => {
    if (step !== 2) return undefined;

    let cancelled = false;
    async function startCamera() {
      setCameraError("");
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera API is not supported on this browser or requires HTTPS.");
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
        } catch (err) {
          if (err?.name === "OverconstrainedError") {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: "user" },
              audio: false,
            });
          } else {
            throw err;
          }
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err?.message ||
              "Unable to access camera. Please allow camera permission in your browser."
          );
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [step]);

  useEffect(() => {
    return () => {
      captures.forEach((cap) => {
        if (cap?.previewUrl) URL.revokeObjectURL(cap.previewUrl);
      });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleVerifySubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    setVerifying(true);
    try {
      const data = await selfVerifyStudent({
        studentId: identityForm.studentId.trim(),
        studentEmail: identityForm.studentEmail.trim().toLowerCase(),
      });
      setVerifiedStudent(data);
      setCaptures([null, null, null]);
      setActiveSlot(0);
      setStep(2);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Could not verify your Roll Number and Email."
      );
    } finally {
      setVerifying(false);
    }
  }

  function handleCaptureSlot() {
    setErrorMsg("");
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2 || !video.videoWidth) {
      setErrorMsg("Camera stream is still warming up. Please wait a second.");
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const previewUrl = URL.createObjectURL(blob);
        setCaptures((prev) => {
          const next = [...prev];
          if (next[activeSlot]?.previewUrl) {
            URL.revokeObjectURL(next[activeSlot].previewUrl);
          }
          next[activeSlot] = { blob, previewUrl };

          const nextEmpty = next.findIndex((item) => !item);
          if (nextEmpty !== -1) {
            setActiveSlot(nextEmpty);
          }
          return next;
        });
      },
      "image/jpeg",
      0.92
    );
  }

  function handleRetakeSlot(index) {
    setCaptures((prev) => {
      const next = [...prev];
      if (next[index]?.previewUrl) {
        URL.revokeObjectURL(next[index].previewUrl);
      }
      next[index] = null;
      return next;
    });
    setActiveSlot(index);
  }

  async function handleEnrollSubmit() {
    if (!verifiedStudent || captures.some((c) => !c)) return;
    setErrorMsg("");
    setSubmitting(true);

    try {
      const formData = new FormData();
      formData.append("studentId", verifiedStudent.studentId);
      formData.append("studentEmail", identityForm.studentEmail.trim().toLowerCase());
      captures.forEach((cap, idx) => {
        formData.append("photos", cap.blob, `self_angle_${idx + 1}.jpg`);
      });

      const data = await selfEnrollStudent(formData);
      setEnrolledStudent(data.student || verifiedStudent);
      captures.forEach((cap) => {
        if (cap?.previewUrl) URL.revokeObjectURL(cap.previewUrl);
      });
      setCaptures([null, null, null]);
      setStep(3);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to submit face registration. Please retake clear photos in good lighting."
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetWizard() {
    captures.forEach((cap) => {
      if (cap?.previewUrl) URL.revokeObjectURL(cap.previewUrl);
    });
    setCaptures([null, null, null]);
    setVerifiedStudent(null);
    setEnrolledStudent(null);
    setIdentityForm({ studentId: "", studentEmail: "" });
    setErrorMsg("");
    setStep(1);
  }

  const capturedCount = captures.filter(Boolean).length;
  const allCaptured = capturedCount === 3;
  const currentGuide = GUIDED_ANGLES[activeSlot] || GUIDED_ANGLES[0];

  return (
    <div className="self-enroll-shell">
      <div className="self-enroll-card">
        <div className="self-enroll-header">
          <div className="brand">
            <div className="brand-icon">
              <ScanFace size={24} />
            </div>
            <div>
              <span className="brand-title">Student Face Registration</span>
              <span className="brand-sub">
                Self-Enrollment Portal • Automated Classroom Attendance
              </span>
            </div>
          </div>

          <div className="wizard-steps">
            <span className={`wizard-step ${step === 1 ? "active" : step > 1 ? "done" : ""}`}>
              1. Verify Identity
            </span>
            <span className={`wizard-step ${step === 2 ? "active" : step > 2 ? "done" : ""}`}>
              2. Capture 3 Angles
            </span>
            <span className={`wizard-step ${step === 3 ? "active done" : ""}`}>
              3. Active
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error mb-1">
            <AlertCircle size={17} />
            <span>{errorMsg}</span>
          </div>
        )}

        {step === 1 && (
          <form className="auth-form" onSubmit={handleVerifySubmit}>
            <p className="muted-note">
              Enter your University Roll Number and the Student Email imported by your department to unlock face registration.
            </p>

            <label className="field">
              <span>
                <IdCard size={14} /> Roll Number / Student ID
              </span>
              <input
                type="text"
                placeholder="e.g. 24BT04001"
                value={identityForm.studentId}
                onChange={(e) =>
                  setIdentityForm((prev) => ({ ...prev, studentId: e.target.value }))
                }
                required
              />
            </label>

            <label className="field">
              <span>
                <Mail size={14} /> Registered Student Email
              </span>
              <input
                type="email"
                placeholder="e.g. student@college.edu"
                value={identityForm.studentEmail}
                onChange={(e) =>
                  setIdentityForm((prev) => ({
                    ...prev,
                    studentEmail: e.target.value,
                  }))
                }
                required
              />
            </label>

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={verifying}
            >
              {verifying ? (
                <>
                  <RefreshCw size={16} className="spin" />
                  Verifying Identity...
                </>
              ) : (
                <>
                  Verify &amp; Continue
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
        )}

        {step === 2 && verifiedStudent && (
          <div className="self-capture-stack">
            <div className="verified-student-banner">
              <div>
                <strong>{verifiedStudent.name}</strong> ({verifiedStudent.studentId})
                <div className="muted-note">
                  {verifiedStudent.department} • Sem {verifiedStudent.semester} • Div{" "}
                  {verifiedStudent.division || "ALL"}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setStep(1)}
              >
                <ArrowLeft size={13} />
                Change Student
              </button>
            </div>

            {verifiedStudent.faceEnrolled && (
              <div className="alert alert-warning">
                <ShieldCheck size={17} />
                <span>
                  Your face is already registered. Submitting new photos will replace your stored facial embedding.
                </span>
              </div>
            )}

            <div className="pose-guide-banner">
              <span className="pose-step-badge">{currentGuide.title}</span>
              <p>{currentGuide.instruction}</p>
            </div>

            <div className="self-camera-frame">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="camera-video"
              />
              <canvas ref={canvasRef} style={{ display: "none" }} />

              {!cameraError && (
                <div className="oval-face-guide" aria-hidden="true">
                  <div className="oval-ring" />
                </div>
              )}

              {cameraError && (
                <div className="camera-placeholder camera-error">
                  <VideoOff size={32} />
                  <p>{cameraError}</p>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={handleCaptureSlot}
              disabled={Boolean(cameraError) || submitting}
            >
              <Camera size={16} />
              Capture &ldquo;{currentGuide.title}&rdquo; ({capturedCount}/3)
            </button>

            <div className="angle-slot-grid">
              {GUIDED_ANGLES.map((angle, idx) => {
                const cap = captures[idx];
                const isSelected = activeSlot === idx;
                return (
                  <div
                    key={angle.key}
                    className={`angle-slot-card ${isSelected ? "active" : ""}`}
                    onClick={() => setActiveSlot(idx)}
                  >
                    <div className="angle-slot-label">{angle.title}</div>
                    {cap ? (
                      <>
                        <img
                          src={cap.previewUrl}
                          alt={angle.title}
                          className="angle-slot-thumb"
                        />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm btn-block"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRetakeSlot(idx);
                          }}
                        >
                          <RotateCcw size={12} />
                          Retake
                        </button>
                      </>
                    ) : (
                      <div className="angle-slot-empty">
                        <Camera size={20} />
                        <span>Tap to capture</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleEnrollSubmit}
              disabled={!allCaptured || submitting}
            >
              {submitting ? (
                <>
                  <RefreshCw size={16} className="spin" />
                  Processing Facial Embedding...
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} />
                  Submit Face Registration ({capturedCount}/3 Ready)
                </>
              )}
            </button>
          </div>
        )}

        {step === 3 && enrolledStudent && (
          <div className="self-confirm-box">
            <StudentAvatar
              name={enrolledStudent.name}
              photoUrl={
                enrolledStudent.photoUrl
                  ? `${enrolledStudent.photoUrl}?t=${Date.now()}`
                  : ""
              }
              size={76}
            />
            <div className="confirm-badge">
              <CheckCircle2 size={18} />
              Face Registration Active
            </div>
            <h2>You&apos;re All Set, {enrolledStudent.name}!</h2>
            <p className="muted-note">
              Roll No <strong className="mono">{enrolledStudent.studentId}</strong> is now active across all subjects in{" "}
              <strong>
                {enrolledStudent.department} • Sem {enrolledStudent.semester} • Div{" "}
                {enrolledStudent.division || "ALL"}
              </strong>
              . You do not need to register separately for individual subjects.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              onClick={handleResetWizard}
            >
              Register Another Student
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
