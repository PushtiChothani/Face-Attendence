const express = require("express");
const {
  getStudentAttendanceHistory,
  grantAttendance,
  overrideAttendance,
  resendAbsenteeEmail,
  deleteAttendanceRecord,
} = require("../controllers/attendanceController");

const router = express.Router();

router.get("/student/:studentId", getStudentAttendanceHistory);
router.post("/grant", grantAttendance);
router.patch("/:recordId", overrideAttendance);
router.post("/:recordId/resend-email", resendAbsenteeEmail);
router.delete("/:recordId", deleteAttendanceRecord);

module.exports = router;
