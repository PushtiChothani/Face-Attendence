const mongoose = require("mongoose");

const editRequestSchema = new mongoose.Schema(
  {
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      required: true,
      index: true,
    },
    department: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    facultyId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    facultyName: {
      type: String,
      default: "",
      trim: true,
    },
    subjectCode: {
      type: String,
      default: "",
      uppercase: true,
      trim: true,
    },
    semester: {
      type: Number,
      default: null,
    },
    division: {
      type: String,
      default: "ALL",
      uppercase: true,
      trim: true,
    },
    lectureDate: {
      type: String,
      default: "",
      trim: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
      index: true,
    },
    approvedUntil: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: String,
      default: "",
      uppercase: true,
      trim: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

editRequestSchema.index({ department: 1, status: 1, createdAt: -1 });
editRequestSchema.index({ sessionId: 1, facultyId: 1, createdAt: -1 });

module.exports = mongoose.model("EditRequest", editRequestSchema);
