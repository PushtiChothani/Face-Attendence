import React, { useState } from "react";
import {
  AlertCircle,
  BookPlus,
  Building2,
  IdCard,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Phone,
  ScanFace,
  ShieldCheck,
  User,
  UserPlus,
} from "lucide-react";
import { setStoredAuth, signinFaculty, signupFaculty } from "../api/client";

export default function FacultyAuth({ onAuthenticated, branding }) {
  const [mode, setMode] = useState("signin"); // "signin" | "signup"
  const [role, setRole] = useState("FACULTY"); // "FACULTY" | "HOD"
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [signInForm, setSignInForm] = useState({
    identifier: "",
    password: "",
  });

  const [signUpForm, setSignUpForm] = useState({
    universityId: "",
    fullName: "",
    email: "",
    department: "",
    designation: "Assistant Professor",
    phone: "",
    password: "",
    hodAccessCode: "",
    initialSemester: "5",
    initialDivision: "A",
    initialClassroom: "",
    initialSubjectCode: "",
    initialSubjectName: "",
  });

  async function handleSignInSubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const data = await signinFaculty({
        identifier: signInForm.identifier.trim(),
        password: signInForm.password,
        role,
      });
      setStoredAuth(data.token, data.faculty);
      onAuthenticated?.(data.faculty);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Sign in failed. Please check your credentials."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignUpSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    const subjects = [];
    if (signUpForm.initialSubjectCode.trim() && signUpForm.initialSemester) {
      subjects.push({
        semester: Number(signUpForm.initialSemester),
        department: signUpForm.department.trim().toUpperCase(),
        division: signUpForm.initialDivision.trim().toUpperCase() || "ALL",
        subjectCode: signUpForm.initialSubjectCode.trim().toUpperCase(),
        subjectName: signUpForm.initialSubjectName.trim(),
        classroom: signUpForm.initialClassroom.trim().toUpperCase(),
      });
    }

    setSubmitting(true);
    try {
      const data = await signupFaculty({
        universityId: signUpForm.universityId.trim().toUpperCase(),
        fullName: signUpForm.fullName.trim(),
        email: signUpForm.email.trim().toLowerCase(),
        department: signUpForm.department.trim().toUpperCase(),
        designation:
          signUpForm.designation.trim() ||
          (role === "HOD" ? "Head of Department" : "Assistant Professor"),
        phone: signUpForm.phone.trim(),
        password: signUpForm.password,
        role,
        ...(role === "HOD"
          ? { hodAccessCode: signUpForm.hodAccessCode.trim() }
          : {}),
        subjects,
      });
      setStoredAuth(data.token, data.faculty);
      onAuthenticated?.(data.faculty);
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error ||
          err?.message ||
          "Sign up failed. Please verify your details."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-icon">
            {branding?.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={branding.institutionName}
                className="sidebar-logo-img"
              />
            ) : (
              <ScanFace size={26} />
            )}
          </div>
          <div>
            <h1>{branding?.institutionName || "CampusPulse AI"}</h1>
            <p className="subtitle">
              {branding?.institutionTagline || "Biometric Attendance ERP"} • Faculty Portal
            </p>
          </div>
        </div>

        <div className="auth-role-switch" role="group" aria-label="Account Role">
          <button
            type="button"
            className={`auth-role-btn ${role === "FACULTY" ? "active" : ""}`}
            onClick={() => {
              setRole("FACULTY");
              setErrorMsg("");
              setSignUpForm((prev) => ({
                ...prev,
                designation:
                  prev.designation === "Head of Department"
                    ? "Assistant Professor"
                    : prev.designation,
              }));
            }}
          >
            <User size={15} />
            <span>Faculty</span>
          </button>
          <button
            type="button"
            className={`auth-role-btn ${role === "HOD" ? "active" : ""}`}
            onClick={() => {
              setRole("HOD");
              setErrorMsg("");
              setSignUpForm((prev) => ({
                ...prev,
                designation:
                  prev.designation === "Assistant Professor" || !prev.designation
                    ? "Head of Department"
                    : prev.designation,
              }));
            }}
          >
            <ShieldCheck size={15} />
            <span>Head of Department (HOD)</span>
          </button>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            className={`auth-tab ${mode === "signin" ? "active" : ""}`}
            onClick={() => {
              setMode("signin");
              setErrorMsg("");
            }}
          >
            <LogIn size={16} />
            Sign In
          </button>
          <button
            type="button"
            className={`auth-tab ${mode === "signup" ? "active" : ""}`}
            onClick={() => {
              setMode("signup");
              setErrorMsg("");
            }}
          >
            <UserPlus size={16} />
            {role === "HOD" ? "HOD Sign Up" : "Faculty Sign Up"}
          </button>
        </div>

        {errorMsg && (
          <div className="alert alert-error mb-1">
            <AlertCircle size={16} />
            <span>{errorMsg}</span>
          </div>
        )}

        {mode === "signin" ? (
          <form className="auth-form" onSubmit={handleSignInSubmit}>
            <label className="field">
              <span>
                <IdCard size={14} /> University ID or Email
              </span>
              <input
                type="text"
                placeholder="e.g. FAC-101 or faculty@university.edu"
                value={signInForm.identifier}
                onChange={(e) =>
                  setSignInForm((prev) => ({
                    ...prev,
                    identifier: e.target.value,
                  }))
                }
                required
              />
            </label>

            <label className="field">
              <span>
                <Lock size={14} /> Password
              </span>
              <input
                type="password"
                placeholder="Enter your password"
                value={signInForm.password}
                onChange={(e) =>
                  setSignInForm((prev) => ({
                    ...prev,
                    password: e.target.value,
                  }))
                }
                required
              />
            </label>

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={submitting}
            >
              <LogIn size={16} />
              {submitting
                ? "Signing In..."
                : role === "HOD"
                  ? "Sign In to HOD Portal"
                  : "Sign In to Workspace"}
            </button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={handleSignUpSubmit}>
            <div className="form-grid">
              <label className="field">
                <span>
                  <IdCard size={14} /> University ID
                </span>
                <input
                  type="text"
                  placeholder="e.g. FAC-2026-01"
                  value={signUpForm.universityId}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      universityId: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>
                  <User size={14} /> Full Name
                </span>
                <input
                  type="text"
                  placeholder="e.g. Dr. Ananya Patel"
                  value={signUpForm.fullName}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      fullName: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>
                  <Mail size={14} /> Email
                </span>
                <input
                  type="email"
                  placeholder="e.g. ananya@university.edu"
                  value={signUpForm.email}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      email: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>
                  <Building2 size={14} /> Department
                </span>
                <input
                  type="text"
                  placeholder="e.g. CSE"
                  value={signUpForm.department}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      department: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>Designation</span>
                <input
                  type="text"
                  placeholder="Assistant Professor"
                  value={signUpForm.designation}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      designation: e.target.value,
                    }))
                  }
                />
              </label>

              <label className="field">
                <span>
                  <Phone size={14} /> Phone
                </span>
                <input
                  type="tel"
                  placeholder="e.g. +91 9876543210"
                  value={signUpForm.phone}
                  onChange={(e) =>
                    setSignUpForm((prev) => ({
                      ...prev,
                      phone: e.target.value,
                    }))
                  }
                />
              </label>
            </div>

            <label className="field">
              <span>
                <Lock size={14} /> Password (min 6 characters)
              </span>
              <input
                type="password"
                minLength={6}
                placeholder="Create a secure password"
                value={signUpForm.password}
                onChange={(e) =>
                  setSignUpForm((prev) => ({
                    ...prev,
                    password: e.target.value,
                  }))
                }
                required
              />
            </label>

            {role === "HOD" && (
              <div className="auth-hod-code-box">
                <label className="field">
                  <span>
                    <KeyRound size={14} /> HOD Authorization Code
                  </span>
                  <input
                    type="password"
                    placeholder="Enter department HOD authorization code"
                    value={signUpForm.hodAccessCode}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        hodAccessCode: e.target.value,
                      }))
                    }
                    required
                  />
                </label>
                <p className="muted-note">
                  Required to register a Head of Department account with department-wide oversight.
                </p>
              </div>
            )}

            <div className="auth-subsection">
              <div className="auth-subsection-title">
                <BookPlus size={14} />
                <span>First Teaching Subject (Optional — can add more anytime)</span>
              </div>
              <div className="form-grid-three">
                <label className="field">
                  <span>Semester</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    placeholder="e.g. 5"
                    value={signUpForm.initialSemester}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        initialSemester: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="field">
                  <span>Division</span>
                  <input
                    type="text"
                    placeholder="e.g. A or ALL"
                    value={signUpForm.initialDivision}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        initialDivision: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="field">
                  <span>Classroom</span>
                  <input
                    type="text"
                    placeholder="e.g. CR-208"
                    value={signUpForm.initialClassroom}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        initialClassroom: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="field">
                  <span>Subject Code</span>
                  <input
                    type="text"
                    placeholder="e.g. BTCS501"
                    value={signUpForm.initialSubjectCode}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        initialSubjectCode: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="field">
                  <span>Subject Name</span>
                  <input
                    type="text"
                    placeholder="e.g. Machine Learning"
                    value={signUpForm.initialSubjectName}
                    onChange={(e) =>
                      setSignUpForm((prev) => ({
                        ...prev,
                        initialSubjectName: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={submitting}
            >
              <UserPlus size={16} />
              {submitting
                ? "Creating Faculty Account..."
                : role === "HOD"
                  ? "Create HOD Account"
                  : "Create Faculty Account"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
