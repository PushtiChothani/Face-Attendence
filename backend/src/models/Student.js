const mongoose = require("mongoose");

const studentSchema = new mongoose.Schema(
  {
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
    department: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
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
    studentEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    parentEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    parentPhone: {
      type: String,
      default: "",
      trim: true,
    },
    photoUrl: {
      type: String,
      default: "",
      trim: true,
    },
    faceEnrolled: {
      type: Boolean,
      default: false,
    },
    embedding: {
      type: [Number],
      default: undefined,
    },
    embeddings: {
      type: [[Number]],
      default: undefined,
    },
    lastAbsentAlertDate: {
      type: String,
      default: "",
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

studentSchema.index({ department: 1, semester: 1, studentId: 1 }, { unique: true });
studentSchema.index({ department: 1, semester: 1, division: 1 });

module.exports = mongoose.model("Student", studentSchema);
