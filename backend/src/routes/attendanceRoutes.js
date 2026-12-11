const express = require("express");
const {
  getDetentionList,
  getStudentAttendanceHistory,
  grantAttendance,
  overrideAttendance,
  resendAbsenteeEmail,
  deleteAttendanceRecord,
} = require("../controllers/attendanceController");

const router = express.Router();

router.get("/detention", getDetentionList);
router.get("/low-attendance", getDetentionList);
router.get("/student/:studentId", getStudentAttendanceHistory);
router.post("/grant", grantAttendance);
router.post("/mark", grantAttendance);
router.patch("/:recordId", overrideAttendance);
router.put("/:recordId", overrideAttendance);
router.post("/:recordId/resend-email", resendAbsenteeEmail);
router.delete("/:recordId", deleteAttendanceRecord);

module.exports = router;
