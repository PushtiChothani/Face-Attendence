const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const cors = require("cors");
const express = require("express");
const multer = require("multer");

const connectDB = require("./config/db");
const {
  getAttendanceShortage,
  sendDetentionWarning,
} = require("./controllers/sessionController");
const {
  getDailyAlertSettings,
  updateDailyAlertSettings,
  triggerDailyConsolidatedAlerts,
} = require("./controllers/alertController");
const { startDailyAlertScheduler } = require("./services/dailyAlertService");
const { protectFaculty, requireHod } = require("./middlewares/authMiddleware");
const attendanceRoutes = require("./routes/attendanceRoutes");
const authRoutes = require("./routes/authRoutes");
const hodRoutes = require("./routes/hodRoutes");
const sessionRoutes = require("./routes/sessionRoutes");
const studentRoutes = require("./routes/studentRoutes");
const timetableRoutes = require("./routes/timetableRoutes");

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || "127.0.0.1";
const MONGO_URI =
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/classroom_attendance";

const app = express();

const UPLOADS_ROOT = path.join(__dirname, "../uploads");
const STUDENT_UPLOADS_DIR = path.join(UPLOADS_ROOT, "students");
fs.mkdirSync(STUDENT_UPLOADS_DIR, { recursive: true });

const ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin '${origin}' is not allowed by CORS.`));
      }
    },
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    exposedHeaders: ["Content-Disposition"],
  })
);
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));
app.use("/uploads", express.static(UPLOADS_ROOT));

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "backend",
    port: PORT,
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/students", studentRoutes);
app.use("/api/sessions", protectFaculty, sessionRoutes);
app.use("/api/attendance", protectFaculty, attendanceRoutes);
app.use("/api/hod", protectFaculty, requireHod, hodRoutes);
app.use("/api/timetable", protectFaculty, timetableRoutes);
app.get("/api/analytics/shortage", protectFaculty, getAttendanceShortage);
app.post(
  "/api/analytics/send-detention-warning",
  protectFaculty,
  sendDetentionWarning
);
app.get("/api/analytics/alert-settings", protectFaculty, getDailyAlertSettings);
app.put("/api/analytics/alert-settings", protectFaculty, updateDailyAlertSettings);
app.post(
  "/api/analytics/dispatch-daily-alerts",
  protectFaculty,
  triggerDailyConsolidatedAlerts
);

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: err.message,
      code: err.code,
    });
  }

  if (err.name === "ValidationError" || err.name === "CastError") {
    return res.status(400).json({
      error: err.message,
    });
  }

  const statusCode = err.statusCode || 500;
  return res.status(statusCode).json({
    error: err.message || "Internal server error.",
  });
});

async function startServer() {
  await connectDB(MONGO_URI);
  startDailyAlertScheduler();
  return app.listen(PORT, HOST, () => {
    console.log(`Backend server listening on http://${HOST}:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start backend server:", err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
