const express = require("express");
const { protectFaculty } = require("../middlewares/authMiddleware");
const upload = require("../middlewares/upload");
const {
  bulkImportStudents,
  enrollStudent,
  listStudents,
  getStudentAnalytics,
  resetStudentFace,
  deleteStudent,
  selfVerifyStudent,
  selfEnrollStudent,
} = require("../controllers/studentController");

const router = express.Router();

// Public student self-enrollment endpoints (no faculty JWT required)
router.post("/self-verify", selfVerifyStudent);
router.post("/self-enroll", upload.array("photos", 5), selfEnrollStudent);

// Protected faculty/admin registry endpoints
router.post("/bulk-import", protectFaculty, bulkImportStudents);
router.post("/enroll", protectFaculty, upload.any(), enrollStudent);
router.get("/", protectFaculty, listStudents);
router.get("/:id/analytics", protectFaculty, getStudentAnalytics);
router.patch("/:studentId/reset-face", protectFaculty, resetStudentFace);
router.delete("/:id", protectFaculty, deleteStudent);

module.exports = router;
