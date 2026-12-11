const mongoose = require("mongoose");

const facultySubjectSchema = new mongoose.Schema(
  {
    semester: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
    },
    department: {
      type: String,
      default: "",
      uppercase: true,
      trim: true,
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
    subjectName: {
      type: String,
      default: "",
      trim: true,
    },
    classroom: {
      type: String,
      default: "",
      uppercase: true,
      trim: true,
    },
  },
  { _id: false }
);

const facultySchema = new mongoose.Schema(
  {
    universityId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    department: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    designation: {
      type: String,
      default: "Assistant Professor",
      trim: true,
    },
    phone: {
      type: String,
      default: "",
      trim: true,
    },
    subjects: {
      type: [facultySubjectSchema],
      default: [],
    },
    role: {
      type: String,
      enum: ["FACULTY", "HOD"],
      default: "FACULTY",
    },
    isApproved: {
      type: Boolean,
      default: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Faculty", facultySchema);
