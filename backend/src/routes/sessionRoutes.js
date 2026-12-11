const express = require("express");
const {
  startSession,
  listSessions,
  getSessionById,
  getSessionDetails,
  updateSessionRecord,
  requestSessionEdit,
  endSession,
  deleteSession,
  scanFrame,
  scanRtsp,
  scanBurst,
  exportSessionCsv,
} = require("../controllers/sessionController");

const router = express.Router();

router.get("/", listSessions);
router.post("/start", startSession);
router.get("/:id", getSessionById);
router.patch("/:id", updateSessionRecord);
router.post("/:id/request-edit", requestSessionEdit);
router.get("/:id/details", getSessionDetails);
router.post("/:id/scan-frame", scanFrame);
router.post("/:id/scan-rtsp", scanRtsp);
router.post("/:id/scan-burst", scanBurst);
router.post("/:id/end", endSession);
router.delete("/:id", deleteSession);
router.get("/:id/export", exportSessionCsv);

module.exports = router;
