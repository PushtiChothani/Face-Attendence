const mongoose = require("mongoose");
const { DAYS_OF_WEEK } = require("./Timetable");

const extraLectureSchema = new mongoose.Schema(
  {
    department: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    specificDate: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    dayOfWeek: {
      type: String,
      required: true,
      enum: DAYS_OF_WEEK,
      uppercase: true,
      trim: true,
    },
    slotIndex: {
      type: Number,
      required: true,
      min: 1,
      max: 7,
    },
    startTime: {
      type: String,
      required: true,
      trim: true,
    },
    endTime: {
      type: String,
      required: true,
      trim: true,
    },
    semester: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
    },
    division: {
      type: String,
      required: true,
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
    facultyId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    facultyName: {
      type: String,
      default: "",
      trim: true,
    },
    room: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

extraLectureSchema.index({ department: 1, specificDate: 1, slotIndex: 1 });
extraLectureSchema.index({ facultyId: 1, specificDate: 1, slotIndex: 1 });

module.exports = mongoose.model("ExtraLecture", extraLectureSchema);
