const mongoose = require("mongoose");

const alertSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: "default",
    },
    dispatchTime: {
      type: String,
      default: "17:30",
      trim: true,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    lastAutoDispatchDate: {
      type: String,
      default: "",
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("AlertSettings", alertSettingsSchema);
