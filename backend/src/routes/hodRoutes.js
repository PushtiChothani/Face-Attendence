const express = require("express");
const {
  listDepartmentFaculty,
  getLectureCompliance,
  updateFacultyStatus,
} = require("../controllers/hodController");

const router = express.Router();

router.get("/faculty", listDepartmentFaculty);
router.get("/lecture-compliance", getLectureCompliance);
router.patch("/faculty/:id/status", updateFacultyStatus);

module.exports = router;
