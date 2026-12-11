import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  AlertCircle,
  Video,
  VideoOff,
  ScanFace,
} from "lucide-react";
import {
  bulkImportStudents,
  deleteStudent,
  enrollStudent,
  listStudents,
  resetStudentFace,
} from "../api/client";
import StudentAvatar from "../components/StudentAvatar";
import StudentProfileModal from "../components/StudentProfileModal";

const ANGLE_HINTS = ["Front Facing", "Slight Left", "Slight Right"];

function splitCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvText(rawText) {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "");
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    return { rows: [], error: "CSV must include a header row and at least 1 student row." };
  }

  const rawHeaders = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const colIndex = (name) => rawHeaders.indexOf(name.toLowerCase());
  const idxStudentId = colIndex("studentid");
  const idxName = colIndex("name");
  const idxDept = colIndex("department");
  const idxSem = colIndex("semester");
  const idxDiv = colIndex("division");
  const idxStudentEmail = colIndex("studentemail");
  const idxParentEmail = colIndex("parentemail");

  if (
    idxStudentId === -1 ||
    idxName === -1 ||
    idxDept === -1 ||
    idxSem === -1 ||
    idxStudentEmail === -1 ||
    idxParentEmail === -1
  ) {
    return {
      rows: [],
      error:
        "Missing required CSV columns. Expected header: studentId,name,department,semester,division,studentEmail,parentEmail",
    };
  }

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    if (cols.every((c) => !c)) continue;
    rows.push({
      studentId: cols[idxStudentId] || "",
      name: cols[idxName] || "",
      department: (cols[idxDept] || "").toUpperCase(),
      semester: cols[idxSem] || "",
      division: idxDiv !== -1 ? (cols[idxDiv] || "ALL").toUpperCase() : "ALL",
      studentEmail: (cols[idxStudentEmail] || "").toLowerCase(),
      parentEmail: (cols[idxParentEmail] || "").toLowerCase(),
    });
  }

  return { rows, error: "" };
}

export default function EnrollStudent({ faculty, activeSubject }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const formSectionRef = useRef(null);

  const activeDepartment = activeSubject?.department || faculty?.department || "";
  const activeSemester = activeSubject?.semester ? String(activeSubject.semester) : "";
  const activeDivision = activeSubject?.division || "ALL";

  const [form, setForm] = useState({
    studentId: "",
    name: "",
    department: activeDepartment,
    semester: activeSemester,
    division: activeDivision,
    studentEmail: "",
    parentEmail: "",
  });

  const [captures, setCaptures] = useState([]);
  const [cameraActive, setCameraActive] = useState(true);
  const [cameraError, setCameraError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [resettingId, setResettingId] = useState(null);
  const [profileStudent, setProfileStudent] = useState(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [students, setStudents] = useState([]);

  // Bulk CSV import state
  const [csvFileName, setCsvFileName] = useState("");
  const [csvRows, setCsvRows] = useState([]);
  const [csvParseError, setCsvParseError] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);

  // Batch directory search & face status filters
  const [searchQuery, setSearchQuery] = useState("");
  const [faceFilter, setFaceFilter] = useState("all"); // "all" | "ready" | "pending"

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      department: activeDepartment || prev.department,
      semester: activeSemester || prev.semester,
      division: activeDivision || prev.division,
    }));
  }, [activeDepartment, activeSemester, activeDivision]);

  async function fetchBatchStudents() {
    if (!activeDepartment || !activeSemester) {
      setStudents([]);
      return;
    }
    try {
      const data = await listStudents({
        department: activeDepartment,
        semester: activeSemester,
        division: activeDivision,
      });
      setStudents(Array.isArray(data.students) ? data.students : []);
    } catch {
      // Non-blocking on initial render if backend is offline.
    }
  }

  useEffect(() => {
    fetchBatchStudents();
  }, [activeDepartment, activeSemester, activeDivision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;

    async function startWebcam() {
      setCameraError("");
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Browser camera API is not available.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
          audio: false,
        });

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
        setCameraError(err?.message || "Failed to open webcam.");
      }
    }

    function stopWebcam() {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    }

    if (cameraActive) {
      startWebcam();
    } else {
      stopWebcam();
    }

    return () => {
      cancelled = true;
      stopWebcam();
    };
  }, [cameraActive]);

  useEffect(() => {
    return () => {
      captures.forEach((c) => URL.revokeObjectURL(c.previewUrl));
    };
  }, [captures]);

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  function handleCapturePhoto() {
    if (captures.length >= 5) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2 || !video.videoWidth) {
      setFeedback({
        type: "error",
        message: "Webcam stream is not ready yet.",
      });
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
        const idx = captures.length;
        const previewUrl = URL.createObjectURL(blob);
        setCaptures((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${idx}`,
            blob,
            previewUrl,
            label: ANGLE_HINTS[idx] || `Angle ${idx + 1}`,
          },
        ]);
        setFeedback(null);
      },
      "image/jpeg",
      0.92
    );
  }

  function handleRemoveCapture(id) {
    setCaptures((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((c) => c.id !== id);
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFeedback(null);

    if (captures.length < 3 || captures.length > 5) {
      setFeedback({
        type: "error",
        message: "Please capture between 3 and 5 face angles before submitting.",
      });
      return;
    }

    const formData = new FormData();
    formData.append("studentId", form.studentId.trim());
    formData.append("name", form.name.trim());
    formData.append("department", form.department.trim().toUpperCase());
    formData.append("semester", String(form.semester).trim());
    formData.append("division", form.division.trim().toUpperCase() || "ALL");
    formData.append("studentEmail", form.studentEmail.trim().toLowerCase());
    formData.append("parentEmail", form.parentEmail.trim().toLowerCase());

    captures.forEach((capture, index) => {
      formData.append("files", capture.blob, `angle_${index + 1}.jpg`);
    });

    setSubmitting(true);
    try {
      const data = await enrollStudent(formData);
      const rawPhotoUrl = data.student?.photoUrl || "";
      setFeedback({
        type: "success",
        message: `${data.student?.name || form.name} (${data.student?.studentId || form.studentId}) face enrolled in ${data.student?.department} Sem ${data.student?.semester} Div ${data.student?.division}.`,
        name: data.student?.name || form.name,
        photoUrl: rawPhotoUrl ? `${rawPhotoUrl}?t=${Date.now()}` : "",
      });
      captures.forEach((c) => URL.revokeObjectURL(c.previewUrl));
      setCaptures([]);
      setForm((prev) => ({
        ...prev,
        studentId: "",
        name: "",
        studentEmail: "",
        parentEmail: "",
      }));
      await fetchBatchStudents();
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err?.response?.data?.error ||
          err?.message ||
          "Failed to enroll student face.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function handleQuickCaptureForStudent(student) {
    setForm({
      studentId: student.studentId || "",
      name: student.name || "",
      department: student.department || activeDepartment,
      semester: String(student.semester || activeSemester),
      division: student.division || activeDivision || "ALL",
      studentEmail: student.studentEmail || "",
      parentEmail: student.parentEmail || "",
    });
    setFeedback({
      type: "success",
      message: `Loaded ${student.name} (${student.studentId}) into the form. Capture 3 face angles and click Enroll Student Face.`,
    });
    formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleDownloadSampleCsv() {
    const dept = activeDepartment || "CSE";
    const sem = activeSemester || "5";
    const div = activeDivision && activeDivision !== "ALL" ? activeDivision : "A";
    const sample = [
      "studentId,name,department,semester,division,studentEmail,parentEmail",
      `24BT04001,Aarav Sharma,${dept},${sem},${div},aarav.sharma@college.edu,parent.sharma@gmail.com`,
      `24BT04002,Diya Patel,${dept},${sem},${div},diya.patel@college.edu,parent.patel@gmail.com`,
    ].join("\r\n");

    const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `sample_${dept}_Sem${sem}_Div${div}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handleCsvFileSelected(e) {
    const file = e.target.files?.[0];
    setCsvParseError("");
    setCsvRows([]);
    setCsvFileName(file ? file.name : "");
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      const { rows, error } = parseCsvText(ev.target?.result || "");
      if (error) {
        setCsvParseError(error);
        setCsvRows([]);
      } else {
        setCsvRows(rows);
      }
    };
    reader.onerror = () => {
      setCsvParseError("Unable to read the selected CSV file.");
    };
    reader.readAsText(file);
  }

  async function handleBulkImportSubmit() {
    if (csvRows.length === 0) return;
    setImportingCsv(true);
    setFeedback(null);
    setCsvParseError("");
    try {
      const data = await bulkImportStudents(csvRows);
      setFeedback({
        type: "success",
        message: `${data.message} (${data.upsertedCount || 0} new, ${data.modifiedCount || 0} updated, ${data.skippedCount || 0} skipped).`,
      });
      setCsvRows([]);
      setCsvFileName("");
      await fetchBatchStudents();
    } catch (err) {
      setCsvParseError(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to bulk import CSV students."
      );
    } finally {
      setImportingCsv(false);
    }
  }

  async function handleDeleteStudent(student) {
    const targetId = student._id || student.studentId;
    if (!targetId) return;

    const confirmed = window.confirm(
      `Remove student ${student.name} (${student.studentId}) from the central registry?`
    );
    if (!confirmed) return;

    setDeletingId(targetId);
    setFeedback(null);
    try {
      await deleteStudent(targetId);
      setStudents((prev) =>
        prev.filter((item) => (item._id || item.studentId) !== targetId)
      );
      setFeedback({
        type: "success",
        message: `Removed ${student.name} (${student.studentId}) from the central registry.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err?.response?.data?.error ||
          err?.message ||
          "Failed to delete student.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleResetFace(student) {
    if (!student?.studentId) return;
    const confirmed = window.confirm(
      `Reset stored face embedding and photo for ${student.name} (${student.studentId}) so they can re-capture?`
    );
    if (!confirmed) return;

    setResettingId(student.studentId);
    setFeedback(null);
    try {
      const data = await resetStudentFace(student.studentId, {
        department: student.department,
        semester: student.semester,
      });
      setStudents((prev) =>
        prev.map((item) =>
          item.studentId === student.studentId &&
          Number(item.semester) === Number(student.semester)
            ? { ...item, faceEnrolled: false, photoUrl: "" }
            : item
        )
      );
      setFeedback({
        type: "success",
        message:
          data.message ||
          `Face data reset for ${student.name} (${student.studentId}).`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err?.response?.data?.error ||
          err?.message ||
          "Failed to reset student face.",
      });
    } finally {
      setResettingId(null);
    }
  }

  async function handleCopySelfEnrollLink() {
    const link = `${window.location.origin}/student-enroll`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setFeedback({
        type: "success",
        message: `Share this Student Self-Enroll link: ${link}`,
      });
    }
  }

  const faceReadyCount = useMemo(
    () => students.filter((s) => Boolean(s.faceEnrolled)).length,
    [students]
  );
  const pendingFaceCount = students.length - faceReadyCount;

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((student) => {
      if (faceFilter === "ready" && !student.faceEnrolled) return false;
      if (faceFilter === "pending" && student.faceEnrolled) return false;
      if (!q) return true;
      return (
        String(student.studentId || "").toLowerCase().includes(q) ||
        String(student.name || "").toLowerCase().includes(q) ||
        String(student.studentEmail || "").toLowerCase().includes(q) ||
        String(student.division || "").toLowerCase().includes(q)
      );
    });
  }, [students, searchQuery, faceFilter]);

  const nextHint = ANGLE_HINTS[captures.length] || "Optional Extra Angle";
  const canSubmit =
    form.studentId.trim() &&
    form.name.trim() &&
    form.department.trim() &&
    String(form.semester).trim() &&
    form.studentEmail.trim() &&
    form.parentEmail.trim() &&
    captures.length >= 3 &&
    captures.length <= 5 &&
    !submitting;

  return (
    <div className="page-stack">
      <div className="page-header space-between">
        <div>
          <h1>Central Student Registry &amp; Face Enrollment</h1>
          <p className="subtitle">
            Import 200+ students once via CSV for{" "}
            <strong>
              {activeDepartment || "Department"} • Sem {activeSemester || "—"} • Div{" "}
              {activeDivision || "ALL"}
            </strong>{" "}
            and capture 3 face angles once so every faculty teaching this batch can scan attendance.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-outline"
          onClick={handleCopySelfEnrollLink}
        >
          {copiedLink ? <CheckCircle2 size={15} /> : <Copy size={15} />}
          {copiedLink ? "✓ Self-Enroll Link Copied!" : "Copy Student Self-Enroll Link"}
        </button>
      </div>

      {feedback && (
        <div
          className={`alert ${
            feedback.type === "success" ? "alert-success" : "alert-error"
          }`}
        >
          {feedback.type === "success" && feedback.photoUrl ? (
            <StudentAvatar
              name={feedback.name || "Enrolled Student"}
              photoUrl={feedback.photoUrl}
              size={36}
            />
          ) : feedback.type === "success" ? (
            <CheckCircle2 size={18} />
          ) : (
            <AlertCircle size={18} />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="card bulk-import-card">
        <div className="card-header space-between">
          <div className="flex-row">
            <FileSpreadsheet size={18} />
            <h2>Bulk Import CSV (200+ Students)</h2>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handleDownloadSampleCsv}
          >
            <Download size={14} />
            Download Sample CSV
          </button>
        </div>

        <p className="muted-note">
          Columns: <code className="mono">studentId,name,department,semester,division,studentEmail,parentEmail</code>.
          Re-importing updates contact info without overwriting already captured face embeddings.
        </p>

        <div className="bulk-upload-controls">
          <label className="csv-file-picker">
            <Upload size={15} />
            <span>{csvFileName || "Choose .csv file..."}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileSelected}
            />
          </label>

          {csvRows.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleBulkImportSubmit}
              disabled={importingCsv}
            >
              <Upload size={15} />
              {importingCsv
                ? `Importing ${csvRows.length} Students...`
                : `Import Batch (${csvRows.length} Students)`}
            </button>
          )}
        </div>

        {csvParseError && (
          <div className="alert alert-error">
            <AlertCircle size={16} />
            <span>{csvParseError}</span>
          </div>
        )}

        {csvRows.length > 0 && (
          <div className="csv-preview-box">
            <div className="csv-preview-meta">
              Previewing first {Math.min(10, csvRows.length)} of{" "}
              <strong>{csvRows.length}</strong> parsed students
            </div>
            <div className="table-wrapper">
              <table className="attendance-table">
                <thead>
                  <tr>
                    <th>Roll No</th>
                    <th>Name</th>
                    <th>Dept • Sem • Div</th>
                    <th>Student Email</th>
                    <th>Parent Email</th>
                  </tr>
                </thead>
                <tbody>
                  {csvRows.slice(0, 10).map((row, idx) => (
                    <tr key={`${row.studentId}-${idx}`}>
                      <td className="mono">{row.studentId}</td>
                      <td>{row.name}</td>
                      <td className="mono">
                        {row.department} • Sem {row.semester} • Div {row.division}
                      </td>
                      <td>{row.studentEmail}</td>
                      <td>{row.parentEmail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="two-col-grid" ref={formSectionRef} id="enroll-form-section">
        <form className="card form-card" onSubmit={handleSubmit}>
          <div className="card-header">
            <UserPlus size={18} />
            <h2>One-Time Face Registration</h2>
          </div>

          <div className="form-grid">
            <label className="field">
              <span>Roll No / Student ID</span>
              <input
                type="text"
                name="studentId"
                placeholder="e.g. 24BT04001"
                value={form.studentId}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Full Name</span>
              <input
                type="text"
                name="name"
                placeholder="e.g. Aarav Sharma"
                value={form.name}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Department</span>
              <input
                type="text"
                name="department"
                placeholder="e.g. CSE"
                value={form.department}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Semester</span>
              <input
                type="number"
                min={1}
                max={12}
                name="semester"
                placeholder="e.g. 5"
                value={form.semester}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Division / Batch</span>
              <input
                type="text"
                name="division"
                placeholder="e.g. A, B, or ALL"
                value={form.division}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Student Email ID</span>
              <input
                type="email"
                name="studentEmail"
                placeholder="e.g. student@college.edu"
                value={form.studentEmail}
                onChange={handleChange}
                required
              />
            </label>

            <label className="field">
              <span>Parent Email ID</span>
              <input
                type="email"
                name="parentEmail"
                placeholder="e.g. parent@gmail.com"
                value={form.parentEmail}
                onChange={handleChange}
                required
              />
            </label>
          </div>

          <div className="captures-section">
            <div className="captures-header">
              <span>Captured Face Angles ({captures.length}/3 minimum, max 5)</span>
            </div>

            {captures.length === 0 ? (
              <p className="muted-note">
                No captures yet. Use the webcam preview to capture at least 3 angles.
              </p>
            ) : (
              <div className="thumbnail-grid">
                {captures.map((cap, idx) => (
                  <div key={cap.id} className="thumb-card">
                    <img src={cap.previewUrl} alt={`Capture ${idx + 1}`} />
                    <div className="thumb-footer">
                      <span>{cap.label}</span>
                      <button
                        type="button"
                        className="icon-btn-danger"
                        onClick={() => handleRemoveCapture(cap.id)}
                        title="Remove capture"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit}>
            <UserPlus size={16} />
            {submitting
              ? "Extracting Embedding & Enrolling..."
              : "Enroll Student Face"}
          </button>
        </form>

        <div className="card">
          <div className="card-header space-between">
            <div className="flex-row">
              <Camera size={18} />
              <h2>Webcam Capture</h2>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setCameraActive((prev) => !prev)}
            >
              {cameraActive ? (
                <>
                  <VideoOff size={14} /> Pause Camera
                </>
              ) : (
                <>
                  <Video size={14} /> Resume Camera
                </>
              )}
            </button>
          </div>

          <div className="enroll-camera-box">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="camera-video"
            />
            <canvas ref={canvasRef} style={{ display: "none" }} />
            {cameraError && (
              <div className="camera-placeholder camera-error">
                <VideoOff size={32} />
                <p>{cameraError}</p>
              </div>
            )}
          </div>

          <div className="capture-controls">
            <span className="hint-pill">Next Suggested Pose: {nextHint}</span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCapturePhoto}
              disabled={!cameraActive || Boolean(cameraError) || captures.length >= 5}
            >
              <Camera size={16} />
              Capture Angle ({captures.length}/5)
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header space-between">
          <div className="flex-row">
            <Users size={18} />
            <h2>
              Batch Directory ({students.length}) — {activeDepartment || "—"} • Sem{" "}
              {activeSemester || "—"} • Div {activeDivision || "ALL"}
            </h2>
          </div>

          <div className="directory-toolbar">
            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill ${faceFilter === "all" ? "active" : ""}`}
                onClick={() => setFaceFilter("all")}
              >
                All ({students.length})
              </button>
              <button
                type="button"
                className={`filter-pill ${faceFilter === "ready" ? "active" : ""}`}
                onClick={() => setFaceFilter("ready")}
              >
                Face Ready ({faceReadyCount})
              </button>
              <button
                type="button"
                className={`filter-pill ${faceFilter === "pending" ? "active" : ""}`}
                onClick={() => setFaceFilter("pending")}
              >
                Pending Face Capture ({pendingFaceCount})
              </button>
            </div>

            <div className="directory-search">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search roll no, name, or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>
        </div>

        {filteredStudents.length === 0 ? (
          <p className="muted-note">
            No students match the selected batch or filter. Import a CSV batch or enroll a student above.
          </p>
        ) : (
          <div className="table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Name</th>
                  <th>Dept • Sem • Div</th>
                  <th>Face Status</th>
                  <th>Student Email</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((student) => {
                  const targetId = student._id || student.studentId;
                  const isDeleting = deletingId === targetId;
                  const isFaceReady = Boolean(student.faceEnrolled);
                  return (
                    <tr
                      key={targetId}
                      className="clickable-row"
                      onClick={() => setProfileStudent(student)}
                      title="Click to inspect 360° student profile & subject breakdown"
                    >
                      <td className="mono">{student.studentId}</td>
                      <td>
                        <div className="name-with-avatar">
                          <StudentAvatar
                            name={student.name}
                            photoUrl={student.photoUrl}
                            size={36}
                          />
                          <span className="font-medium">{student.name}</span>
                        </div>
                      </td>
                      <td className="mono">
                        {student.department} • Sem {student.semester} • Div{" "}
                        {student.division || "ALL"}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            isFaceReady ? "face-status-ready" : "face-status-pending"
                          }`}
                        >
                          {isFaceReady ? "Face Ready" : "Pending Face"}
                        </span>
                      </td>
                      <td>{student.studentEmail || "—"}</td>
                      <td className="text-right">
                        <div className="table-actions-inline">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setProfileStudent(student);
                            }}
                            title="View 360° student profile & subject-wise attendance"
                          >
                            <Eye size={13} />
                            View Profile &amp; Subjects
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${
                              isFaceReady ? "btn-outline" : "btn-primary"
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickCaptureForStudent(student);
                            }}
                            disabled={isDeleting || resettingId === student.studentId}
                          >
                            <ScanFace size={13} />
                            {isFaceReady ? "Re-Capture Face" : "Capture Face"}
                          </button>
                          {isFaceReady && (
                            <button
                              type="button"
                              className="btn btn-warning btn-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResetFace(student);
                              }}
                              disabled={isDeleting || resettingId === student.studentId}
                              title="Reset face status so student can re-enroll"
                            >
                              <RotateCcw size={13} />
                              {resettingId === student.studentId
                                ? "Resetting..."
                                : "Reset Face"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteStudent(student);
                            }}
                            disabled={isDeleting || resettingId === student.studentId}
                          >
                            <Trash2 size={14} />
                            {isDeleting ? "Deleting..." : "Delete"}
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

      {profileStudent && (
        <StudentProfileModal
          studentId={profileStudent.studentId || profileStudent._id}
          department={profileStudent.department}
          semester={profileStudent.semester}
          studentPreview={profileStudent}
          onClose={() => setProfileStudent(null)}
        />
      )}
    </div>
  );
}
