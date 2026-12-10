const mongoose = require("mongoose");

const attendanceSchema = new mongoose.Schema(
  {
    facultyId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    semester: {
      type: Number,
      required: true,
      min: 1,
    },
    division: {
      type: String,
      default: "ALL",
      uppercase: true,
      trim: true,
    },
    subjectCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      required: true,
      index: true,
    },
    studentId: {
      type: String,
      required: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    photoUrl: {
      type: String,
      default: "",
      trim: true,
    },
    status: {
      type: String,
      enum: ["PRESENT", "ABSENT"],
      default: "ABSENT",
    },
    framesMatched: {
      type: Number,
      default: 0,
      min: 0,
    },
    confidence: {
      type: Number,
      default: 0,
      min: 0,
    },
    markedBy: {
      type: String,
      enum: ["SYSTEM", "FACULTY_OVERRIDE"],
      default: "SYSTEM",
    },
    absentEmailSent: {
      type: Boolean,
      default: false,
    },
    absentEmailSentAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

attendanceSchema.index({ sessionId: 1, studentId: 1 }, { unique: true });
attendanceSchema.index({
  facultyId: 1,
  semester: 1,
  division: 1,
  subjectCode: 1,
  studentId: 1,
});

module.exports = mongoose.model("Attendance", attendanceSchema);
