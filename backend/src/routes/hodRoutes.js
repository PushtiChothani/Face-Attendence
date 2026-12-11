const express = require("express");
const {
  listDepartmentFaculty,
  getLectureCompliance,
  updateFacultyStatus,
  listEditRequests,
  reviewEditRequest,
} = require("../controllers/hodController");

const router = express.Router();

router.get("/faculty", listDepartmentFaculty);
router.get("/lecture-compliance", getLectureCompliance);
router.patch("/faculty/:id/status", updateFacultyStatus);
router.get("/edit-requests", listEditRequests);
router.patch("/edit-requests/:id/review", reviewEditRequest);
router.post("/edit-requests/:id/approve", (req, res, next) => {
  req.defaultAction = "APPROVE";
  return reviewEditRequest(req, res, next);
});
router.post("/edit-requests/:id/reject", (req, res, next) => {
  req.defaultAction = "REJECT";
  return reviewEditRequest(req, res, next);
});

module.exports = router;
