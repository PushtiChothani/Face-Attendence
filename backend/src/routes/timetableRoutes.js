const express = require("express");
const {
  listTimetable,
  getTodaySchedule,
  getFreeSlots,
  createExtraLecture,
  deleteExtraLecture,
  publishTimetable,
  createTimetableSlot,
  updateTimetableSlot,
  deleteTimetableSlot,
} = require("../controllers/timetableController");

const router = express.Router();

router.get("/", listTimetable);
router.get("/today", getTodaySchedule);
router.get("/free-slots", getFreeSlots);
router.post("/extra", createExtraLecture);
router.delete("/extra/:id", deleteExtraLecture);
router.post("/publish", publishTimetable);
router.post("/", createTimetableSlot);
router.patch("/:id", updateTimetableSlot);
router.delete("/:id", deleteTimetableSlot);

module.exports = router;
