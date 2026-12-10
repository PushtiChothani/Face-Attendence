const mongoose = require("mongoose");

const sessionSchema = new mongoose.Schema(
  {
    facultyId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    subjectCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    classroom: {
      type: String,
      required: true,
      uppercase: true,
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
    status: {
      type: String,
      enum: ["ACTIVE", "COMPLETED"],
      default: "ACTIVE",
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    endedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

sessionSchema.index({
  facultyId: 1,
  department: 1,
  semester: 1,
  division: 1,
  subjectCode: 1,
  startedAt: -1,
});

module.exports = mongoose.model("Session", sessionSchema);
