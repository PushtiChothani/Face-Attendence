const mongoose = require("mongoose");

const DAYS_OF_WEEK = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

const STANDARD_COLLEGE_SLOTS = {
  1: { slotIndex: 1, startTime: "09:00", endTime: "10:00", label: "09:00 AM – 10:00 AM" },
  2: { slotIndex: 2, startTime: "10:00", endTime: "11:00", label: "10:00 AM – 11:00 AM" },
  3: { slotIndex: 3, startTime: "11:00", endTime: "12:00", label: "11:00 AM – 12:00 PM" },
  4: { slotIndex: 4, startTime: "13:00", endTime: "14:00", label: "01:00 PM – 02:00 PM" },
  5: { slotIndex: 5, startTime: "14:00", endTime: "15:00", label: "02:00 PM – 03:00 PM" },
  6: { slotIndex: 6, startTime: "15:00", endTime: "16:00", label: "03:00 PM – 04:00 PM" },
  7: { slotIndex: 7, startTime: "16:00", endTime: "17:00", label: "04:00 PM – 05:00 PM" },
};

const LUNCH_BREAK = {
  startTime: "12:00",
  endTime: "13:00",
  label: "12:00 PM – 01:00 PM (Lunch Break)",
};

const timetableSchema = new mongoose.Schema(
  {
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
      max: 12,
    },
    division: {
      type: String,
      required: true,
      default: "ALL",
      uppercase: true,
      trim: true,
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
    isPublished: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

timetableSchema.index({ department: 1, dayOfWeek: 1, slotIndex: 1 });
timetableSchema.index({ department: 1, semester: 1, division: 1, dayOfWeek: 1 });
timetableSchema.index({ facultyId: 1, dayOfWeek: 1, slotIndex: 1 });

module.exports = mongoose.model("Timetable", timetableSchema);
module.exports.DAYS_OF_WEEK = DAYS_OF_WEEK;
module.exports.STANDARD_COLLEGE_SLOTS = STANDARD_COLLEGE_SLOTS;
module.exports.LUNCH_BREAK = LUNCH_BREAK;
