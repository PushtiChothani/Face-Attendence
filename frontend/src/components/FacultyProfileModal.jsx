import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Plus,
  Save,
  Trash2,
  UserCog,
  X,
} from "lucide-react";
import { updateFacultyProfile } from "../api/client";

function getSubjectKey(sub) {
  return `${sub.semester}::${sub.department || ""}::${sub.division || "ALL"}::${sub.subjectCode}`;
}

/**
 * Modal allowing authenticated faculty to edit personal profile fields and manage subjects,
 * divisions, and classrooms per semester.
 */
export default function FacultyProfileModal({
  faculty,
  isOpen,
  onClose,
  onProfileUpdated,
}) {
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    department: "",
    designation: "",
    phone: "",
  });
  const [subjects, setSubjects] = useState([]);
  const [newSubject, setNewSubject] = useState({
    semester: "5",
    department: "",
    division: "A",
    subjectCode: "",
    subjectName: "",
    classroom: "",
  });

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    if (!isOpen || !faculty) return;
    setForm({
      fullName: faculty.fullName || "",
      email: faculty.email || "",
      department: faculty.department || "",
      designation: faculty.designation || "Assistant Professor",
      phone: faculty.phone || "",
    });
    setSubjects(Array.isArray(faculty.subjects) ? faculty.subjects : []);
    setNewSubject((prev) => ({
      ...prev,
      department: faculty.department || "",
    }));
    setErrorMsg("");
    setSuccessMsg("");
  }, [isOpen, faculty]);

  if (!isOpen || !faculty) return null;

  function handleAddSubject() {
    setErrorMsg("");
    const semester = Number(newSubject.semester);
    const department =
      (newSubject.department || form.department || faculty.department || "")
        .trim()
        .toUpperCase();
    const division = newSubject.division.trim().toUpperCase() || "ALL";
    const subjectCode = newSubject.subjectCode.trim().toUpperCase();
    const subjectName = newSubject.subjectName.trim();
    const classroom = newSubject.classroom.trim().toUpperCase();

    if (!Number.isInteger(semester) || semester < 1 || !subjectCode || !department) {
      setErrorMsg("Enter Department, valid Semester (>= 1), and Subject Code.");
      return;
    }

    const candidate = {
      semester,
      department,
      division,
      subjectCode,
      subjectName,
      classroom,
    };

    const exists = subjects.some(
      (s) => getSubjectKey(s) === getSubjectKey(candidate)
    );
    if (exists) {
      setErrorMsg(
        `${subjectCode} • Sem ${semester} • Div ${division} is already in your list.`
      );
      return;
    }

    setSubjects((prev) =>
      [...prev, candidate].sort((a, b) =>
        a.semester !== b.semester
          ? a.semester - b.semester
          : a.subjectCode !== b.subjectCode
          ? a.subjectCode.localeCompare(b.subjectCode)
          : (a.division || "ALL").localeCompare(b.division || "ALL")
      )
    );
    setNewSubject((prev) => ({
      ...prev,
      subjectCode: "",
      subjectName: "",
      classroom: "",
    }));
  }

  function handleRemoveSubject(targetSub) {
    const key = getSubjectKey(targetSub);
    setSubjects((prev) => prev.filter((s) => getSubjectKey(s) !== key));
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const data = await updateFacultyProfile({
        fullName: form.fullName.trim(),
        email: form.email.trim().toLowerCase(),
        department: form.department.trim().toUpperCase(),
        designation: form.designation.trim() || "Assistant Professor",
        phone: form.phone.trim(),
        subjects,
      });

      if (data.faculty) {
        onProfileUpdated?.(data.faculty);
      }
      onClose?.();
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Failed to update faculty profile."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h2 className="modal-title flex-row">
              <UserCog size={18} />
              My Faculty Profile &amp; Teaching Assignments
            </h2>
            <p className="muted-note">
              University ID: <span className="mono">{faculty.universityId}</span>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onClose}
          >
            <X size={15} />
            Close
          </button>
        </div>

        <form className="modal-body profile-modal-body" onSubmit={handleSave}>
          {errorMsg && (
            <div className="alert alert-error mb-1">
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="alert alert-success mb-1">
              <CheckCircle2 size={16} />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="form-grid">
            <label className="field">
              <span>Full Name</span>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, fullName: e.target.value }))
                }
                required
              />
            </label>

            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, email: e.target.value }))
                }
                required
              />
            </label>

            <label className="field">
              <span>Department</span>
              <input
                type="text"
                value={form.department}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, department: e.target.value }))
                }
                required
              />
            </label>

            <label className="field">
              <span>Designation</span>
              <input
                type="text"
                value={form.designation}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, designation: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>Phone</span>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, phone: e.target.value }))
                }
              />
            </label>
          </div>

          <div className="subjects-manager">
            <div className="subjects-manager-header">
              <BookOpen size={16} />
              <span>Assigned Subject Cards ({subjects.length})</span>
            </div>

            <div className="subject-add-grid">
              <input
                type="text"
                placeholder="Dept (CSE)"
                value={newSubject.department}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    department: e.target.value,
                  }))
                }
              />
              <input
                type="number"
                min={1}
                max={12}
                placeholder="Sem"
                value={newSubject.semester}
                onChange={(e) =>
                  setNewSubject((prev) => ({ ...prev, semester: e.target.value }))
                }
              />
              <input
                type="text"
                placeholder="Div (A / ALL)"
                value={newSubject.division}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    division: e.target.value,
                  }))
                }
              />
              <input
                type="text"
                placeholder="Subject Code (BTCS501)"
                value={newSubject.subjectCode}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    subjectCode: e.target.value,
                  }))
                }
              />
              <input
                type="text"
                placeholder="Room (CR-208)"
                value={newSubject.classroom}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    classroom: e.target.value,
                  }))
                }
              />
              <input
                type="text"
                placeholder="Subject Name (optional)"
                value={newSubject.subjectName}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    subjectName: e.target.value,
                  }))
                }
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleAddSubject}
              >
                <Plus size={14} />
                Add Card
              </button>
            </div>

            {subjects.length === 0 ? (
              <p className="muted-note">
                No subject quick-cards added yet. Add one above, then click Save.
              </p>
            ) : (
              <div className="subject-chip-list">
                {subjects.map((sub) => (
                  <div key={getSubjectKey(sub)} className="subject-chip">
                    <span>
                      <strong className="mono">{sub.subjectCode}</strong> •{" "}
                      {sub.department || form.department} • Sem {sub.semester} • Div{" "}
                      {sub.division || "ALL"}
                      {sub.classroom ? ` • ${sub.classroom}` : ""}
                      {sub.subjectName ? ` (${sub.subjectName})` : ""}
                    </span>
                    <button
                      type="button"
                      className="icon-btn-danger"
                      onClick={() => handleRemoveSubject(sub)}
                      title="Remove subject"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="modal-footer-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={15} />
              {saving ? "Saving Changes..." : "Save Profile & Subjects"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
