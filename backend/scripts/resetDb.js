const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const mongoose = require("mongoose");
const connectDB = require("../src/config/db");
const Attendance = require("../src/models/Attendance");
const Faculty = require("../src/models/Faculty");
const Session = require("../src/models/Session");
const Student = require("../src/models/Student");

const MONGO_URI =
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/classroom_attendance";
const STUDENT_UPLOADS_DIR = path.resolve(__dirname, "../uploads/students");

async function resetDatabaseAndUploads() {
  await connectDB(MONGO_URI);

  const [attendanceRes, sessionRes, studentRes, facultyRes] = await Promise.all([
    Attendance.deleteMany({}),
    Session.deleteMany({}),
    Student.deleteMany({}),
    Faculty.deleteMany({}),
  ]);

  // Drop stale indexes from previous schemas, then sync updated compound indexes cleanly.
  await Student.collection.dropIndex("studentId_1").catch(() => {});
  await Student.collection
    .dropIndex("facultyId_1_semester_1_subjectCode_1_studentId_1")
    .catch(() => {});
  await Promise.all([
    Faculty.syncIndexes(),
    Student.syncIndexes(),
    Session.syncIndexes(),
    Attendance.syncIndexes(),
  ]);

  let deletedUploadFiles = 0;
  if (fs.existsSync(STUDENT_UPLOADS_DIR)) {
    const entries = await fs.promises.readdir(STUDENT_UPLOADS_DIR, {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const targetPath = path.join(STUDENT_UPLOADS_DIR, entry.name);
      if (entry.isFile()) {
        await fs.promises.unlink(targetPath);
        deletedUploadFiles += 1;
      } else if (entry.isDirectory()) {
        await fs.promises.rm(targetPath, { recursive: true, force: true });
      }
    }
  } else {
    await fs.promises.mkdir(STUDENT_UPLOADS_DIR, { recursive: true });
  }

  console.log("Database & upload cleanup completed:");
  console.log(`- Deleted Attendance documents: ${attendanceRes.deletedCount || 0}`);
  console.log(`- Deleted Session documents:    ${sessionRes.deletedCount || 0}`);
  console.log(`- Deleted Student documents:    ${studentRes.deletedCount || 0}`);
  console.log(`- Deleted Faculty documents:    ${facultyRes.deletedCount || 0}`);
  console.log(`- Deleted student upload files: ${deletedUploadFiles}`);

  await mongoose.disconnect();
}

resetDatabaseAndUploads()
  .then(() => {
    process.exit(0);
  })
  .catch(async (err) => {
    console.error("Database reset failed:", err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
