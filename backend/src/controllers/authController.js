const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Faculty = require("../models/Faculty");
const { getJwtSecret } = require("../middlewares/authMiddleware");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ROLES = new Set(["FACULTY", "HOD"]);

function getHodAccessCode() {
  return (process.env.HOD_ACCESS_CODE || "").trim() || "HOD2026";
}

function sanitizeFaculty(doc) {
  if (!doc) return null;
  return {
    _id: doc._id,
    universityId: doc.universityId,
    fullName: doc.fullName,
    email: doc.email,
    department: doc.department,
    designation: doc.designation,
    phone: doc.phone,
    role: doc.role || "FACULTY",
    isApproved: doc.isApproved !== false,
    subjects: Array.isArray(doc.subjects) ? doc.subjects : [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function signFacultyToken(faculty) {
  return jwt.sign(
    {
      id: faculty._id.toString(),
      universityId: faculty.universityId,
      role: faculty.role || "FACULTY",
    },
    getJwtSecret(),
    { expiresIn: "7d" }
  );
}

/**
 * Normalize and deduplicate a list of subject assignments.
 * @param {Array} rawSubjects
 * @param {string} [fallbackDept=""]
 */
function normalizeSubjects(rawSubjects, fallbackDept = "") {
  if (!Array.isArray(rawSubjects)) return [];
  const seen = new Set();
  const normalized = [];

  for (const item of rawSubjects) {
    if (!item || typeof item !== "object") continue;
    const semester = Number(item.semester);
    const department =
      String(item.department || fallbackDept || "").trim().toUpperCase() || "";
    const division = String(item.division || "ALL").trim().toUpperCase() || "ALL";
    const subjectCode = String(item.subjectCode || "").trim().toUpperCase();
    const subjectName = String(item.subjectName || "").trim();
    const classroom = String(item.classroom || "").trim().toUpperCase();

    if (!Number.isInteger(semester) || semester < 1 || !subjectCode) {
      continue;
    }

    const dedupeKey = `${semester}::${department}::${division}::${subjectCode}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    normalized.push({
      semester,
      department,
      division,
      subjectCode,
      subjectName,
      classroom,
    });
  }

  return normalized.sort((a, b) =>
    a.semester !== b.semester
      ? a.semester - b.semester
      : a.subjectCode !== b.subjectCode
      ? a.subjectCode.localeCompare(b.subjectCode)
      : a.division.localeCompare(b.division)
  );
}

/**
 * POST /api/auth/signup
 * Register a new faculty account with personal profile fields and return a 7-day JWT token.
 */
async function signup(req, res, next) {
  try {
    const {
      universityId,
      fullName,
      email,
      department,
      designation,
      phone,
      subjects,
      password,
      role,
      hodAccessCode,
    } = req.body || {};

    const normalizedRole = role ? String(role).trim().toUpperCase() : "FACULTY";
    if (!VALID_ROLES.has(normalizedRole)) {
      return res.status(400).json({ error: "role must be either 'FACULTY' or 'HOD'." });
    }

    if (normalizedRole === "HOD") {
      const providedCode = String(hodAccessCode || "").trim();
      if (!providedCode || providedCode !== getHodAccessCode()) {
        return res.status(403).json({
          error: "Invalid HOD Authorization Code. Contact your institution administrator.",
        });
      }
    }

    const cleanUniversityId = String(universityId || "").trim().toUpperCase();
    const cleanFullName = String(fullName || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanDepartment = String(department || "").trim().toUpperCase();
    const cleanDesignation = String(designation || "").trim() || "Assistant Professor";
    const cleanPhone = String(phone || "").trim();

    if (!cleanUniversityId || !cleanFullName || !cleanEmail || !cleanDepartment || !password) {
      return res.status(400).json({
        error: "universityId, fullName, email, department, and password are required.",
      });
    }

    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: "Please provide a valid email address." });
    }

    if (String(password).length < 6) {
      return res.status(400).json({
        error: "Password must be at least 6 characters long.",
      });
    }

    const existing = await Faculty.findOne({
      $or: [{ universityId: cleanUniversityId }, { email: cleanEmail }],
    });

    if (existing) {
      return res.status(409).json({
        error:
          existing.universityId === cleanUniversityId
            ? `University ID '${cleanUniversityId}' is already registered.`
            : `Email '${cleanEmail}' is already registered.`,
      });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const faculty = await Faculty.create({
      universityId: cleanUniversityId,
      fullName: cleanFullName,
      email: cleanEmail,
      department: cleanDepartment,
      designation: cleanDesignation,
      phone: cleanPhone,
      role: normalizedRole,
      isApproved: true,
      subjects: normalizeSubjects(subjects, cleanDepartment),
      passwordHash,
    });

    const token = signFacultyToken(faculty);
    return res.status(201).json({
      message: "Faculty account created successfully.",
      token,
      faculty: sanitizeFaculty(faculty),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/signin
 * Authenticate faculty with universityId (or email) + password and return a 7-day JWT token.
 */
async function signin(req, res, next) {
  try {
    const { identifier, universityId, email, password, role } = req.body || {};
    const rawLogin = String(identifier || universityId || email || "").trim();
    const requestedRole = role ? String(role).trim().toUpperCase() : "";

    if (requestedRole && !VALID_ROLES.has(requestedRole)) {
      return res.status(400).json({ error: "role must be either 'FACULTY' or 'HOD'." });
    }

    if (!rawLogin || !password) {
      return res.status(400).json({
        error: "University ID (or email) and password are required.",
      });
    }

    const faculty = await Faculty.findOne({
      $or: [
        { universityId: rawLogin.toUpperCase() },
        { email: rawLogin.toLowerCase() },
      ],
    });

    if (!faculty) {
      return res.status(401).json({ error: "Invalid credentials." });
    }

    const passwordMatches = await bcrypt.compare(String(password), faculty.passwordHash);
    if (!passwordMatches) {
      return res.status(401).json({ error: "Invalid credentials." });
    }

    if (faculty.isApproved === false) {
      return res.status(403).json({
        error: "Your account has been suspended by the Head of Department.",
      });
    }

    const accountRole = (faculty.role || "FACULTY").toUpperCase();
    if (requestedRole === "HOD" && accountRole !== "HOD") {
      return res.status(403).json({
        error: "This account does not have Head of Department (HOD) privileges.",
      });
    }

    const token = signFacultyToken(faculty);
    return res.json({
      message: "Signed in successfully.",
      token,
      faculty: sanitizeFaculty(faculty),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/auth/profile
 * Return the authenticated faculty member's personal profile and assigned subjects.
 */
async function getProfile(req, res) {
  return res.json({
    faculty: sanitizeFaculty(req.faculty),
  });
}

/**
 * PUT /api/auth/profile
 * Update the authenticated faculty member's personal details and subject list.
 */
async function updateProfile(req, res, next) {
  try {
    const faculty = await Faculty.findById(req.faculty._id);
    if (!faculty) {
      return res.status(404).json({ error: "Faculty account not found." });
    }

    const { fullName, email, department, designation, phone, subjects } =
      req.body || {};

    if (fullName !== undefined) {
      const cleanName = String(fullName).trim();
      if (!cleanName) {
        return res.status(400).json({ error: "fullName cannot be empty." });
      }
      faculty.fullName = cleanName;
    }

    if (email !== undefined) {
      const cleanEmail = String(email).trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({ error: "Please provide a valid email address." });
      }
      if (cleanEmail !== faculty.email) {
        const duplicate = await Faculty.findOne({
          email: cleanEmail,
          _id: { $ne: faculty._id },
        });
        if (duplicate) {
          return res.status(409).json({
            error: `Email '${cleanEmail}' is already in use by another account.`,
          });
        }
        faculty.email = cleanEmail;
      }
    }

    if (department !== undefined) {
      const cleanDept = String(department).trim().toUpperCase();
      if (!cleanDept) {
        return res.status(400).json({ error: "department cannot be empty." });
      }
      faculty.department = cleanDept;
    }

    if (designation !== undefined) {
      faculty.designation = String(designation).trim() || "Assistant Professor";
    }

    if (phone !== undefined) {
      faculty.phone = String(phone).trim();
    }

    if (subjects !== undefined) {
      faculty.subjects = normalizeSubjects(subjects, faculty.department);
    }

    await faculty.save();
    return res.json({
      message: "Faculty profile updated successfully.",
      faculty: sanitizeFaculty(faculty),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  signup,
  signin,
  getProfile,
  updateProfile,
  sanitizeFaculty,
};
