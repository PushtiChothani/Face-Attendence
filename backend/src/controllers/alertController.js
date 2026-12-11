const {
  dispatchConsolidatedDailyAlerts,
  getAlertSettings,
  updateAlertSettings,
} = require("../services/dailyAlertService");

/**
 * GET /api/analytics/alert-settings
 */
async function getDailyAlertSettings(_req, res, next) {
  try {
    const settings = await getAlertSettings();
    return res.json(settings);
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/analytics/alert-settings
 */
async function updateDailyAlertSettings(req, res, next) {
  try {
    const { dispatchTime, enabled, demoTimeLockBypass } = req.body || {};
    const settings = await updateAlertSettings({
      dispatchTime,
      enabled,
      demoTimeLockBypass,
    });
    return res.json({
      message: "End-of-day parent alert schedule updated.",
      ...settings,
    });
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
}

/**
 * POST /api/analytics/dispatch-daily-alerts
 */
async function triggerDailyConsolidatedAlerts(req, res, next) {
  try {
    const forceOverride = Boolean(req.body?.forceOverride);
    const department = String(req.faculty?.department || "").trim().toUpperCase();
    const summary = await dispatchConsolidatedDailyAlerts({
      forceOverride,
      department,
      triggeredBy: req.faculty?.universityId || "FACULTY",
    });

    const message =
      summary.totalStudentsWithAbsences === 0
        ? `No absent students found in completed sessions for ${summary.dateKey}.`
        : `Consolidated digest for ${summary.dateKey}: sent ${summary.sentCount}, skipped ${summary.skippedAlreadySentCount} (already notified today), failed ${summary.failedCount}.`;

    return res.json({
      message,
      ...summary,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getDailyAlertSettings,
  updateDailyAlertSettings,
  triggerDailyConsolidatedAlerts,
};
