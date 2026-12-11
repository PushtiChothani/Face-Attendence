const jwt = require("jsonwebtoken");
const Faculty = require("../models/Faculty");

function getJwtSecret() {
  return (
    (process.env.JWT_SECRET || "").trim() ||
    "classroom-attendance-dev-jwt-secret-change-me"
  );
}

/**
 * Verify JWT Bearer token (or ?token= fallback for direct downloads) and attach req.faculty.
 */
async function protectFaculty(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    let token = "";

    if (authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    } else if (req.query?.token && typeof req.query.token === "string") {
      token = req.query.token.trim();
    }

    if (!token) {
      return res.status(401).json({
        error: "Authentication required. Please sign in as faculty.",
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getJwtSecret());
    } catch (_err) {
      return res.status(401).json({
        error: "Session expired or invalid token. Please sign in again.",
      });
    }

    const faculty = await Faculty.findById(decoded.id).select("-passwordHash");
    if (!faculty) {
      return res.status(401).json({
        error: "Faculty account no longer exists. Please sign in again.",
      });
    }

    if (faculty.isApproved === false) {
      return res.status(403).json({
        error: "Your account has been suspended by the Head of Department.",
      });
    }

    req.faculty = faculty;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Restrict route access to authenticated Head of Department (HOD) accounts.
 */
function requireHod(req, res, next) {
  const role = String(req.faculty?.role || "FACULTY").toUpperCase();
  if (role !== "HOD") {
    return res.status(403).json({
      error: "Access denied. Head of Department (HOD) privileges required.",
    });
  }
  return next();
}

module.exports = {
  getJwtSecret,
  protectFaculty,
  requireHod,
};
