const nodemailer = require("nodemailer");

const PLACEHOLDER_USERS = new Set(["", "your-email@gmail.com"]);
const PLACEHOLDER_PASSES = new Set(["", "your-16-char-app-password"]);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Escape HTML special characters in dynamic email template values.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Return true when SMTP credentials appear to be real (non-placeholder) values.
 */
function hasConfiguredSmtpCredentials() {
  const user = (process.env.SMTP_USER || "").trim();
  const pass = (process.env.SMTP_PASS || "").trim();
  return !PLACEHOLDER_USERS.has(user) && !PLACEHOLDER_PASSES.has(pass);
}

/**
 * Create a Gmail Nodemailer transporter using environment credentials.
 */
function createTransporter() {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

/**
 * Build the HTML and plain-text absentee notification email body.
 */
function buildAbsenteeEmail({
  studentName,
  studentId,
  subjectCode,
  classroom,
  formattedDate,
}) {
  const safeName = escapeHtml(studentName);
  const safeId = escapeHtml(studentId);
  const safeSubject = escapeHtml(subjectCode);
  const safeClassroom = escapeHtml(classroom);
  const safeDate = escapeHtml(formattedDate);

  const subject = `[Attendance Alert] Absent in ${subjectCode} (${formattedDate})`;
  const text = [
    `Dear ${studentName} and Parent/Guardian,`,
    "",
    `This is an automated notification that ${studentName} (Roll No: ${studentId}) was marked ABSENT for the following class session:`,
    `- Subject: ${subjectCode}`,
    `- Classroom: ${classroom}`,
    `- Date & Time: ${formattedDate}`,
    "",
    "If you believe this was marked in error, please contact your course instructor.",
    "",
    "Regards,",
    "Smart Classroom Attendance System",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; color: #0f172a;">
      <div style="background: #dc2626; color: #ffffff; padding: 18px 24px;">
        <h2 style="margin: 0; font-size: 18px;">Classroom Absence Notification</h2>
      </div>
      <div style="padding: 24px; background: #ffffff; line-height: 1.6;">
        <p style="margin-top: 0;">Dear <strong>${safeName}</strong> and <strong>Parent / Guardian</strong>,</p>
        <p>This is an automated attendance alert indicating that the student below was marked <strong style="color: #dc2626;">ABSENT</strong> for today's lecture session:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #f8fafc; border-radius: 8px;">
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Student Name</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${safeName}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Roll Number</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${safeId}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Subject Code</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${safeSubject}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Classroom</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${safeClassroom}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; color: #64748b;">Session Date</td>
            <td style="padding: 10px 14px; font-weight: 600;">${safeDate}</td>
          </tr>
        </table>
        <p style="margin-bottom: 0; font-size: 13px; color: #475569;">
          Please contact the faculty member if there are any questions or if a manual attendance review is needed.
        </p>
      </div>
      <div style="background: #f1f5f9; padding: 12px 24px; font-size: 12px; color: #64748b;">
        Automated Multi-Face Classroom Attendance System
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

/**
 * Validate recipient email addresses and SMTP credentials, then send an email via Nodemailer.
 * Throws an Error with `statusCode` when validation, configuration, or SMTP delivery fails.
 */
async function deliverEmailStrict({
  studentName,
  studentId,
  studentEmail,
  parentEmail,
  subject,
  text,
  html,
  logLabel,
  requireValidParentEmail = false,
}) {
  const cleanStudentEmail = String(studentEmail || "").trim().toLowerCase();
  if (!cleanStudentEmail || !EMAIL_REGEX.test(cleanStudentEmail)) {
    const err = new Error(
      `Invalid or missing student email address for ${studentId} (${studentName}).`
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanParentEmail = String(parentEmail || "").trim().toLowerCase();
  let validParentEmail = "";
  if (cleanParentEmail) {
    if (EMAIL_REGEX.test(cleanParentEmail)) {
      validParentEmail = cleanParentEmail;
    } else if (requireValidParentEmail) {
      const err = new Error(
        `Invalid parent email address '${cleanParentEmail}' for ${studentId} (${studentName}).`
      );
      err.statusCode = 400;
      throw err;
    } else {
      console.warn(
        `[EmailService] Ignoring invalid parentEmail '${cleanParentEmail}' for ${studentId}.`
      );
    }
  }

  if (!hasConfiguredSmtpCredentials()) {
    const err = new Error("SMTP credentials not configured in backend/.env");
    err.statusCode = 400;
    throw err;
  }

  const mailOptions = {
    from: `"Smart Attendance System" <${process.env.SMTP_USER.trim()}>`,
    to: cleanStudentEmail,
    ...(validParentEmail ? { cc: validParentEmail } : {}),
    subject,
    text,
    html,
  };

  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail(mailOptions);
    console.log(
      `[EmailService] ${logLabel} sent to ${mailOptions.to} (cc: ${mailOptions.cc || "none"}) | messageId=${info.messageId}`
    );
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    const fullError = err.response || err.message || "SMTP delivery failed.";
    console.error(
      `[EmailService] SMTP failure (${logLabel}) for ${studentId} (${cleanStudentEmail}) [code=${err.code || "UNKNOWN"}]: ${fullError}`
    );
    const wrapped = new Error(fullError);
    wrapped.statusCode = 500;
    throw wrapped;
  }
}

/**
 * Send an absentee email alert to both the student and parent.
 * Strictly requires valid recipient email and real SMTP credentials.
 */
async function sendAbsenteeAlert({
  studentName,
  studentId,
  studentEmail,
  parentEmail,
  subjectCode,
  classroom,
  date,
}) {
  const formattedDate = new Date(date || Date.now()).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const { subject, text, html } = buildAbsenteeEmail({
    studentName,
    studentId,
    subjectCode,
    classroom,
    formattedDate,
  });

  try {
    return await deliverEmailStrict({
      studentName,
      studentId,
      studentEmail,
      parentEmail,
      subject,
      text,
      html,
      logLabel: "Absentee alert",
      requireValidParentEmail: false,
    });
  } catch (err) {
    console.error(`[EmailService] ${err.message}`);
    return {
      sent: false,
      statusCode: err.statusCode || 500,
      reason: err.message,
    };
  }
}

/**
 * Build the HTML and plain-text low attendance & detention warning email body.
 */
function buildDetentionWarningEmail({
  studentName,
  studentId,
  department,
  semester,
  attendedCount,
  totalSessions,
  attendancePercentage,
}) {
  const safeName = escapeHtml(studentName);
  const safeId = escapeHtml(studentId);
  const safeDept = escapeHtml(department || "—");
  const safeSem = escapeHtml(semester || "—");
  const safeAttended = escapeHtml(attendedCount);
  const safeTotal = escapeHtml(totalSessions);
  const safePct = escapeHtml(attendancePercentage);

  const subject = `URGENT: Low Attendance (<75%) & Detention Warning — ${studentName} (${studentId})`;
  const text = [
    `URGENT DETENTION WARNING`,
    `Dear ${studentName} and Parent/Guardian,`,
    "",
    `Your overall classroom attendance has dropped below the mandatory 75% threshold:`,
    `- Student: ${studentName} — ${studentId}`,
    `- Department & Semester: ${department || "—"} — Sem ${semester || "—"}`,
    `- Attendance Summary: ${attendedCount} / ${totalSessions} classes attended (${attendancePercentage}%)`,
    "",
    "DETENTION WARNING: Attendance is below the mandatory 75% requirement. Continued attendance shortage may lead to exam detention.",
    "Please meet your faculty advisor / department coordinator immediately.",
    "",
    "Regards,",
    "Smart Classroom Attendance System",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 620px; margin: 0 auto; border: 2px solid #dc2626; border-radius: 10px; overflow: hidden; color: #0f172a;">
      <div style="background: linear-gradient(135deg, #b91c1c, #d97706); color: #ffffff; padding: 18px 24px;">
        <div style="font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.95;">Urgent Academic Notice</div>
        <h2 style="margin: 4px 0 0; font-size: 20px;">Low Attendance (&lt;75%) &amp; Detention Warning</h2>
      </div>
      <div style="padding: 24px; background: #ffffff; line-height: 1.6;">
        <p style="margin-top: 0;">Dear <strong>${safeName}</strong> and <strong>Parent / Guardian</strong>,</p>
        <div style="background: #fef2f2; border: 1px solid #fecaca; border-left: 5px solid #dc2626; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
          <div style="color: #991b1b; font-weight: 700; font-size: 14px; margin-bottom: 4px;">
            DETENTION WARNING — MANDATORY 75% ATTENDANCE REQUIREMENT
          </div>
          <p style="margin: 0; color: #7f1d1d; font-size: 13.5px;">
            Your cumulative attendance is currently below the mandatory <strong>75%</strong> requirement. Continued attendance shortage may lead to <strong>exam detention</strong> and ineligibility for end-semester examinations.
          </p>
        </div>

        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px;">
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #fde68a; color: #78350f;">Student Name &amp; Roll No</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #fde68a; font-weight: 700;">${safeName} — ${safeId}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; border-bottom: 1px solid #fde68a; color: #78350f;">Department &amp; Semester</td>
            <td style="padding: 10px 14px; border-bottom: 1px solid #fde68a; font-weight: 600;">${safeDept} — Sem ${safeSem}</td>
          </tr>
          <tr>
            <td style="padding: 10px 14px; color: #78350f;">Attendance Summary</td>
            <td style="padding: 10px 14px; font-weight: 700; color: #b91c1c;">
              ${safeAttended} / ${safeTotal} classes attended — <strong>${safePct}%</strong>
            </td>
          </tr>
        </table>

        <p style="margin-bottom: 0; font-size: 13px; color: #475569;">
          Please ensure regular attendance in upcoming classes and contact your department faculty coordinator immediately if you have documented medical or official leave.
        </p>
      </div>
      <div style="background: #fef3c7; padding: 12px 24px; font-size: 12px; color: #92400e;">
        Automated Multi-Face Classroom Attendance System • Detention Alert Service
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

/**
 * Send an urgent low-attendance (<75%) & detention warning email to both student and parent.
 * Validates emails and SMTP configuration strictly, throwing an Error on failure.
 */
async function sendDetentionWarningEmail({
  studentName,
  studentId,
  department,
  semester,
  studentEmail,
  parentEmail,
  attendedCount,
  totalSessions,
  attendancePercentage,
}) {
  const { subject, text, html } = buildDetentionWarningEmail({
    studentName,
    studentId,
    department,
    semester,
    attendedCount,
    totalSessions,
    attendancePercentage,
  });

  return deliverEmailStrict({
    studentName,
    studentId,
    studentEmail,
    parentEmail,
    subject,
    text,
    html,
    logLabel: "Detention warning",
    requireValidParentEmail: true,
  });
}

/**
 * Build the consolidated end-of-day absentee summary email listing all missed lectures for a single day.
 */
function buildConsolidatedDailyAbsenteeEmail({
  studentName,
  studentId,
  department,
  semester,
  dateLabel,
  missedLectures = [],
  attendedCount = 0,
  totalSessions = 0,
  overallAttendancePct = 0,
}) {
  const safeName = escapeHtml(studentName);
  const safeId = escapeHtml(studentId);
  const safeDept = escapeHtml(department || "—");
  const safeSem = escapeHtml(semester || "—");
  const safeDate = escapeHtml(dateLabel);
  const safePct = escapeHtml(overallAttendancePct);
  const safeAttended = escapeHtml(attendedCount);
  const safeTotal = escapeHtml(totalSessions);
  const missedCount = missedLectures.length;

  const subject = `[Daily Attendance Summary] ${studentName} (${studentId}) — ${missedCount} Missed Lecture${missedCount === 1 ? "" : "s"} on ${dateLabel}`;

  const lectureTextLines = missedLectures.map((lec, idx) => {
    const timeStr = lec.timeLabel ? ` at ${lec.timeLabel}` : "";
    const roomStr = lec.classroom ? ` (Room ${lec.classroom})` : "";
    return `${idx + 1}. ${lec.subjectCode}${roomStr}${timeStr}`;
  });

  const text = [
    `Dear ${studentName} and Parent/Guardian,`,
    "",
    `Below is the consolidated end-of-day attendance summary for ${studentName} (Roll No: ${studentId}, ${department || "—"} Sem ${semester || "—"}) for ${dateLabel}:`,
    "",
    `Missed Lectures Today (${missedCount}):`,
    ...lectureTextLines,
    "",
    `Overall Attendance Standing: ${attendedCount} / ${totalSessions} classes attended (${overallAttendancePct}%)`,
    "",
    overallAttendancePct < 75
      ? "NOTE: Overall attendance is currently below the mandatory 75% requirement. Regular attendance is strongly advised."
      : "Please ensure regular attendance in upcoming classes.",
    "",
    "Regards,",
    "Smart Classroom Attendance System",
  ].join("\n");

  const lectureRowsHtml = missedLectures
    .map(
      (lec) => `
      <tr>
        <td style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">${escapeHtml(lec.subjectCode)}</td>
        <td style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(lec.classroom || "—")}</td>
        <td style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(lec.timeLabel || "—")}</td>
        <td style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0; color: #dc2626; font-weight: 700;">ABSENT</td>
      </tr>`
    )
    .join("");

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; color: #0f172a;">
      <div style="background: #0f172a; color: #ffffff; padding: 18px 24px;">
        <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #94a3b8;">End-of-Day Attendance Summary</div>
        <h2 style="margin: 4px 0 0; font-size: 18px;">Daily Absence Digest — ${safeDate}</h2>
      </div>
      <div style="padding: 24px; background: #ffffff; line-height: 1.6;">
        <p style="margin-top: 0;">Dear <strong>${safeName}</strong> and <strong>Parent / Guardian</strong>,</p>
        <p>This is the consolidated end-of-day attendance report for <strong>${safeName}</strong> (<span style="font-family: monospace;">${safeId}</span> • ${safeDept} Sem ${safeSem}). The following lecture${missedCount === 1 ? "" : "s"} were marked <strong style="color: #dc2626;">ABSENT</strong> today:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;">
          <thead>
            <tr style="background: #f1f5f9; text-align: left; font-size: 12px; color: #475569; text-transform: uppercase;">
              <th style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">Subject</th>
              <th style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">Classroom</th>
              <th style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">Time</th>
              <th style="padding: 9px 12px; border-bottom: 1px solid #e2e8f0;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${lectureRowsHtml}
          </tbody>
        </table>
        <div style="padding: 12px 16px; border-radius: 8px; background: ${overallAttendancePct < 75 ? "#fef2f2" : "#f8fafc"}; border: 1px solid ${overallAttendancePct < 75 ? "#fecaca" : "#e2e8f0"}; margin-bottom: 14px;">
          <strong>Overall Attendance Standing:</strong> ${safeAttended} / ${safeTotal} classes attended (<strong style="color: ${overallAttendancePct < 75 ? "#dc2626" : "#16a34a"};">${safePct}%</strong>)
        </div>
        <p style="margin-bottom: 0; font-size: 13px; color: #475569;">
          This consolidated notice is sent at most once per day after college hours. Please contact your department coordinator if any discrepancy requires review.
        </p>
      </div>
      <div style="background: #f1f5f9; padding: 12px 24px; font-size: 12px; color: #64748b;">
        Automated Multi-Face Classroom Attendance System • End-of-Day Digest
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

/**
 * Send one consolidated daily absentee summary email to a student and parent.
 */
async function sendConsolidatedDailyAbsenteeEmail(payload) {
  const { subject, text, html } = buildConsolidatedDailyAbsenteeEmail(payload);
  try {
    return await deliverEmailStrict({
      studentName: payload.studentName,
      studentId: payload.studentId,
      studentEmail: payload.studentEmail,
      parentEmail: payload.parentEmail,
      subject,
      text,
      html,
      logLabel: "Daily consolidated absentee digest",
      requireValidParentEmail: false,
    });
  } catch (err) {
    console.error(`[EmailService] ${err.message}`);
    return {
      sent: false,
      statusCode: err.statusCode || 500,
      reason: err.message,
    };
  }
}

module.exports = {
  sendAbsenteeAlert,
  sendDetentionWarningEmail,
  sendConsolidatedDailyAbsenteeEmail,
};
