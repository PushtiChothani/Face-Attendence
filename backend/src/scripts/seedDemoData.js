const path = require("path");
const dotenv = require("dotenv");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

dotenv.config({ path: path.join(__dirname, "../../.env") });

const connectDB = require("../config/db");
const Faculty = require("../models/Faculty");
const Student = require("../models/Student");
const Session = require("../models/Session");
const Attendance = require("../models/Attendance");
const Timetable = require("../models/Timetable");
const { STANDARD_COLLEGE_SLOTS } = Timetable;

const DEPARTMENT = "CSE";
const DIVISION = "A";
const DEMO_PASSWORD = "Password@123";

const SUBJECTS_BY_SEM = {
  3: [
    { subjectCode: "BTCS301", subjectName: "Data Structures & Algorithms", room: "CSE-301" },
    { subjectCode: "BTCS302", subjectName: "Discrete Mathematics", room: "CSE-302" },
    { subjectCode: "BTCS303", subjectName: "Digital Logic Design", room: "CSE-303" },
    { subjectCode: "BTCS304", subjectName: "Computer Organization", room: "CSE-304" },
    { subjectCode: "BTCS305", subjectName: "Object-Oriented Programming", room: "LAB-A1" },
  ],
  4: [
    { subjectCode: "BTCS401", subjectName: "Operating Systems", room: "CSE-401" },
    { subjectCode: "BTCS402", subjectName: "Database Management Systems", room: "CSE-402" },
    { subjectCode: "BTCS403", subjectName: "Design & Analysis of Algorithms", room: "CSE-403" },
    { subjectCode: "BTCS404", subjectName: "Computer Networks", room: "CSE-404" },
    { subjectCode: "BTCS405", subjectName: "Artificial Intelligence", room: "LAB-B1" },
  ],
  5: [
    { subjectCode: "BTCS501", subjectName: "Theory of Computation", room: "CSE-501" },
    { subjectCode: "BTCS502", subjectName: "Software Engineering", room: "CSE-502" },
    { subjectCode: "BTCS503", subjectName: "Machine Learning", room: "LAB-C1" },
    { subjectCode: "BTCS504", subjectName: "Web Technologies", room: "CSE-503" },
    { subjectCode: "BTCS505", subjectName: "Compiler Design", room: "CSE-504" },
  ],
  6: [
    { subjectCode: "BTCS601", subjectName: "Cloud Computing", room: "CSE-601" },
    { subjectCode: "BTCS602", subjectName: "Distributed Systems", room: "CSE-602" },
    { subjectCode: "BTCS603", subjectName: "Deep Learning", room: "LAB-D1" },
    { subjectCode: "BTCS604", subjectName: "Information Security", room: "CSE-603" },
    { subjectCode: "BTCS605", subjectName: "Big Data Analytics", room: "CSE-604" },
  ],
};

// 10 Faculty members in CSE; each assigned 2 subjects from the 20 above
const DEMO_FACULTY = [
  {
    universityId: "F001",
    fullName: "Dr. Rajeshwar Kulkarni",
    email: "rajeshwar.kulkarni@gsfc.edu.in",
    designation: "Professor & HOD",
    phone: "+91 98250 10001",
    role: "HOD",
    assigned: [
      { sem: 3, code: "BTCS301" },
      { sem: 5, code: "BTCS503" },
    ],
  },
  {
    universityId: "F002",
    fullName: "Dr. Meenakshi Iyer",
    email: "meenakshi.iyer@gsfc.edu.in",
    designation: "Associate Professor",
    phone: "+91 98250 10002",
    role: "FACULTY",
    assigned: [
      { sem: 4, code: "BTCS401" },
      { sem: 6, code: "BTCS601" },
    ],
  },
  {
    universityId: "F003",
    fullName: "Prof. Vikramaditya Joshi",
    email: "vikram.joshi@gsfc.edu.in",
    designation: "Assistant Professor",
    phone: "+91 98250 10003",
    role: "FACULTY",
    assigned: [
      { sem: 3, code: "BTCS302" },
      { sem: 4, code: "BTCS402" },
    ],
  },
  {
    universityId: "F004",
    fullName: "Dr. Ananya Deshmukh",
    email: "ananya.deshmukh@gsfc.edu.in",
    designation: "Associate Professor",
    phone: "+91 98250 10004",
    role: "FACULTY",
    assigned: [
      { sem: 5, code: "BTCS501" },
      { sem: 6, code: "BTCS602" },
    ],
  },
  {
    universityId: "F005",
    fullName: "Prof. Siddharth Nair",
    email: "siddharth.nair@gsfc.edu.in",
    designation: "Assistant Professor",
    phone: "+91 98250 10005",
    role: "FACULTY",
    assigned: [
      { sem: 3, code: "BTCS303" },
      { sem: 6, code: "BTCS603" },
    ],
  },
  {
    universityId: "F006",
    fullName: "Dr. Kavita Malhotra",
    email: "kavita.malhotra@gsfc.edu.in",
    designation: "Professor",
    phone: "+91 98250 10006",
    role: "FACULTY",
    assigned: [
      { sem: 4, code: "BTCS403" },
      { sem: 5, code: "BTCS502" },
    ],
  },
  {
    universityId: "F007",
    fullName: "Prof. Rohan Chatterjee",
    email: "rohan.chatterjee@gsfc.edu.in",
    designation: "Assistant Professor",
    phone: "+91 98250 10007",
    role: "FACULTY",
    assigned: [
      { sem: 3, code: "BTCS304" },
      { sem: 4, code: "BTCS404" },
    ],
  },
  {
    universityId: "F008",
    fullName: "Prof. Sneha Patwardhan",
    email: "sneha.patwardhan@gsfc.edu.in",
    designation: "Assistant Professor",
    phone: "+91 98250 10008",
    role: "FACULTY",
    assigned: [
      { sem: 5, code: "BTCS504" },
      { sem: 6, code: "BTCS604" },
    ],
  },
  {
    universityId: "F009",
    fullName: "Dr. Arvind Subramanian",
    email: "arvind.subramanian@gsfc.edu.in",
    designation: "Associate Professor",
    phone: "+91 98250 10009",
    role: "FACULTY",
    assigned: [
      { sem: 3, code: "BTCS305" },
      { sem: 5, code: "BTCS505" },
    ],
  },
  {
    universityId: "F010",
    fullName: "Prof. Niharika Patel",
    email: "niharika.patel@gsfc.edu.in",
    designation: "Assistant Professor",
    phone: "+91 98250 10010",
    role: "FACULTY",
    assigned: [
      { sem: 4, code: "BTCS405" },
      { sem: 6, code: "BTCS605" },
    ],
  },
];

const STUDENT_FIRST_NAMES = [
  "Aarav", "Vivaan", "Aditya", "Diya", "Ishaan", "Anika", "Kabir", "Rhea", "Arjun", "Meera",
  "Rohan", "Saanvi", "Devansh", "Kiara", "Pranav", "Myra", "Yash", "Tara", "Harsh", "Zoya",
  "Nikhil", "Aditi", "Kunal", "Pooja", "Tanmay", "Nandini", "Gaurav", "Shreya", "Varun", "Simran",
  "Manav", "Aisha", "Tejas", "Khushi", "Samarth", "Ritika", "Dhruv", "Mansi", "Omkar", "Ira",
];

const STUDENT_LAST_NAMES = [
  "Sharma", "Patel", "Verma", "Mehta", "Desai", "Reddy", "Singh", "Kulkarni", "Jain", "Bhatt",
  "Nair", "Gupta", "Shah", "Agarwal", "Rao", "Trivedi", "Kapur", "Saxena", "Chauhan", "Bansal",
];

const SLOT_WINDOWS = {
  1: { startTime: STANDARD_COLLEGE_SLOTS[1].startTime, endTime: STANDARD_COLLEGE_SLOTS[1].endTime },
  2: { startTime: STANDARD_COLLEGE_SLOTS[2].startTime, endTime: STANDARD_COLLEGE_SLOTS[2].endTime },
  3: { startTime: STANDARD_COLLEGE_SLOTS[3].startTime, endTime: STANDARD_COLLEGE_SLOTS[3].endTime },
  4: { startTime: STANDARD_COLLEGE_SLOTS[4].startTime, endTime: STANDARD_COLLEGE_SLOTS[4].endTime },
  5: { startTime: STANDARD_COLLEGE_SLOTS[5].startTime, endTime: STANDARD_COLLEGE_SLOTS[5].endTime },
  6: { startTime: STANDARD_COLLEGE_SLOTS[6].startTime, endTime: STANDARD_COLLEGE_SLOTS[6].endTime },
  7: { startTime: STANDARD_COLLEGE_SLOTS[7].startTime, endTime: STANDARD_COLLEGE_SLOTS[7].endTime },
};

const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

function findSubjectMeta(sem, code) {
  return (SUBJECTS_BY_SEM[sem] || []).find((s) => s.subjectCode === code);
}

function deterministicHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

/**
 * Assign clash-free weekly slots over MON..SAT using the strict 7-period college schedule
 * (09:00–17:00, skipping 12:00–13:00 Lunch Break). Ensures Dr. Pushti (F001), HOD001,
 * and all faculty have clean Friday & weekday slots with zero faculty/batch/room clashes.
 */
function buildClashFreeTimetable(facultyBySubjectKey, extraFacultyDocs = []) {
  const slots = [];
  const usedFaculty = new Set();
  const usedBatch = new Set();
  const usedRoom = new Set();
  const scheduledKeys = new Set();

  function tryPlaceSlot({ dayOfWeek, slotIndex, sem, division, subjectCode, subjectName, facultyId, facultyName, room }) {
    const win = SLOT_WINDOWS[slotIndex];
    if (!win) return false;
    const facKey = `${dayOfWeek}::${slotIndex}::${facultyId}`;
    const batchKey = `${dayOfWeek}::${slotIndex}::${sem}::${division}`;
    const roomKey = `${dayOfWeek}::${slotIndex}::${room}`;

    if (usedFaculty.has(facKey) || usedBatch.has(batchKey) || usedRoom.has(roomKey)) {
      return false;
    }

    const sameSubSameDay = slots.some(
      (s) =>
        s.dayOfWeek === dayOfWeek &&
        s.semester === sem &&
        s.division === division &&
        s.subjectCode === subjectCode
    );
    if (sameSubSameDay) return false;

    usedFaculty.add(facKey);
    usedBatch.add(batchKey);
    usedRoom.add(roomKey);
    scheduledKeys.add(`${facultyId}::${sem}::${division}::${subjectCode}::${dayOfWeek}`);

    slots.push({
      department: DEPARTMENT,
      semester: sem,
      division,
      dayOfWeek,
      slotIndex,
      startTime: win.startTime,
      endTime: win.endTime,
      subjectCode,
      subjectName,
      facultyId,
      facultyName,
      room,
      isPublished: true,
    });
    return true;
  }

  // 1. Guarantee clear Friday & weekday schedule for Dr. Pushti (F001) using her actual subjects
  const f001 = facultyBySubjectKey.get("3::BTCS301");
  const pushtiName = f001?.fullName || "Dr. Pushti";
  const pushtiPinned = [
    { dayOfWeek: "FRI", slotIndex: 2, sem: 3, division: "A", subjectCode: "BTCS301", subjectName: "Data Structures & Algorithms", room: "CSE-301" },
    { dayOfWeek: "FRI", slotIndex: 5, sem: 5, division: "A", subjectCode: "BTCS501", subjectName: "Theory of Computation", room: "CSE-501" },
    { dayOfWeek: "FRI", slotIndex: 6, sem: 5, division: "A", subjectCode: "BTCS503", subjectName: "Machine Learning", room: "LAB-C1" },
    { dayOfWeek: "FRI", slotIndex: 7, sem: 4, division: "B", subjectCode: "BTCS405", subjectName: "Artificial Intelligence", room: "LAB-B2" },
    { dayOfWeek: "MON", slotIndex: 1, sem: 3, division: "A", subjectCode: "BTCS301", subjectName: "Data Structures & Algorithms", room: "CSE-301" },
    { dayOfWeek: "TUE", slotIndex: 4, sem: 4, division: "B", subjectCode: "BTCS405", subjectName: "Artificial Intelligence", room: "LAB-B2" },
    { dayOfWeek: "WED", slotIndex: 3, sem: 5, division: "A", subjectCode: "BTCS503", subjectName: "Machine Learning", room: "LAB-C1" },
    { dayOfWeek: "THU", slotIndex: 2, sem: 5, division: "A", subjectCode: "BTCS502", subjectName: "Software Engineering", room: "CSE-502" },
    { dayOfWeek: "SAT", slotIndex: 1, sem: 6, division: "B", subjectCode: "BTCS601", subjectName: "Cloud Computing", room: "CSE-601" },
  ];
  for (const item of pushtiPinned) {
    tryPlaceSlot({
      ...item,
      facultyId: "F001",
      facultyName: pushtiName,
    });
  }

  // 2. Guarantee Friday + weekday slots for HOD001 or any other extra faculty accounts
  for (const extra of extraFacultyDocs) {
    if (extra.universityId === "F001") continue;
    const extraSubs = Array.isArray(extra.subjects) ? extra.subjects : [];
    for (let sIdx = 0; sIdx < extraSubs.length; sIdx += 1) {
      const sub = extraSubs[sIdx];
      const div = String(sub.division || "A").toUpperCase();
      const room = String(sub.classroom || `CSE-${sub.semester}01`).toUpperCase();
      const candidateDays = sIdx === 0 ? ["FRI", "MON", "WED"] : ["THU", "TUE", "SAT"];
      let count = 0;
      for (const day of candidateDays) {
        if (count >= 2) break;
        for (const slotIdx of [3, 4, 2, 5, 6, 1, 7]) {
          if (
            tryPlaceSlot({
              dayOfWeek: day,
              slotIndex: slotIdx,
              sem: Number(sub.semester) || 7,
              division: div,
              subjectCode: String(sub.subjectCode).toUpperCase(),
              subjectName: sub.subjectName || String(sub.subjectCode).toUpperCase(),
              facultyId: extra.universityId,
              facultyName: extra.fullName,
              room,
            })
          ) {
            count += 1;
            break;
          }
        }
      }
    }
  }

  // 3. Allocate 2 weekly slots across MON..SAT (including Friday coverage) for all 20 core CSE subjects
  const tasks = [];
  for (const sem of [3, 4, 5, 6]) {
    for (const sub of SUBJECTS_BY_SEM[sem]) {
      const fac = facultyBySubjectKey.get(`${sem}::${sub.subjectCode}`);
      tasks.push({ sem, sub, fac, pass: 0 });
      tasks.push({ sem, sub, fac, pass: 1 });
    }
  }

  for (let tIdx = 0; tIdx < tasks.length; tIdx += 1) {
    const { sem, sub, fac, pass } = tasks[tIdx];

    // If this (faculty, sem, division, subject) already has >= 2 slots from pinned placement, skip extra
    const existingCount = slots.filter(
      (s) =>
        s.facultyId === fac.universityId &&
        s.semester === sem &&
        s.division === DIVISION &&
        s.subjectCode === sub.subjectCode
    ).length;
    if (existingCount >= 2) continue;

    let placed = false;
    const dayOrder =
      pass === 0
        ? ["FRI", "MON", "TUE", "WED", "THU", "SAT"]
        : ["WED", "THU", "SAT", "FRI", "MON", "TUE"];

    for (let d = 0; d < dayOrder.length && !placed; d += 1) {
      const dayOfWeek = dayOrder[(d + sem + tIdx) % dayOrder.length];
      for (let slotIndex = 1; slotIndex <= 7 && !placed; slotIndex += 1) {
        placed = tryPlaceSlot({
          dayOfWeek,
          slotIndex,
          sem,
          division: DIVISION,
          subjectCode: sub.subjectCode,
          subjectName: sub.subjectName,
          facultyId: fac.universityId,
          facultyName: fac.fullName,
          room: sub.room,
        });
      }
    }

    if (!placed) {
      throw new Error(`Could not find clash-free slot for ${sub.subjectCode} pass ${pass}`);
    }
  }

  return slots;
}

async function seedDemoData() {
  await connectDB(process.env.MONGO_URI);

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const facultyBySubjectKey = new Map();

  let facultyCreated = 0;
  let facultyPreserved = 0;

  // 1. Seed 10 Faculty members without clobbering existing user passwords/custom names
  for (const spec of DEMO_FACULTY) {
    const subjects = spec.assigned.map((a) => {
      const meta = findSubjectMeta(a.sem, a.code);
      facultyBySubjectKey.set(`${a.sem}::${a.code}`, {
        universityId: spec.universityId,
        fullName: spec.fullName,
      });
      return {
        semester: a.sem,
        department: DEPARTMENT,
        division: DIVISION,
        subjectCode: a.code,
        subjectName: meta.subjectName,
        classroom: meta.room,
      };
    });

    const existing = await Faculty.findOne({ universityId: spec.universityId });
    if (!existing) {
      await Faculty.create({
        universityId: spec.universityId,
        fullName: spec.fullName,
        email: spec.email,
        department: DEPARTMENT,
        designation: spec.designation,
        phone: spec.phone,
        subjects,
        role: spec.role,
        isApproved: true,
        passwordHash,
      });
      facultyCreated += 1;
    } else {
      // Preserve existing user's fullName/email/password/role, merge missing demo subjects
      const existingKeys = new Set(
        (existing.subjects || []).map(
          (s) => `${Number(s.semester)}::${String(s.subjectCode || "").toUpperCase()}`
        )
      );
      let updated = false;
      for (const s of subjects) {
        const key = `${s.semester}::${s.subjectCode}`;
        if (!existingKeys.has(key)) {
          existing.subjects.push(s);
          updated = true;
        }
      }
      if (updated) {
        await existing.save();
      }
      // Use existing name in timetable/session records so names match UI
      for (const a of spec.assigned) {
        facultyBySubjectKey.set(`${a.sem}::${a.code}`, {
          universityId: existing.universityId,
          fullName: existing.fullName,
        });
      }
      facultyPreserved += 1;
    }
  }

  // 2. Seed 40 Students across Sem 3, 4, 5, 6 (10 per sem), preserving any real enrolled embeddings
  const studentsBySem = { 3: [], 4: [], 5: [], 6: [] };
  let studentCreated = 0;
  let studentPreserved = 0;

  let nameCursor = 0;
  for (const sem of [3, 4, 5, 6]) {
    for (let idx = 1; idx <= 10; idx += 1) {
      const studentId = `CSE${sem}${String(idx).padStart(2, "0")}`;
      const first = STUDENT_FIRST_NAMES[nameCursor % STUDENT_FIRST_NAMES.length];
      const last = STUDENT_LAST_NAMES[(nameCursor * 3 + sem) % STUDENT_LAST_NAMES.length];
      const fullName = `${first} ${last}`;
      const slug = `${first.toLowerCase()}.${last.toLowerCase()}${sem}${idx}`;
      nameCursor += 1;

      // Target ~30% students naturally <75% (indices 8, 9, 10) and ~10-15% <65% (index 10 + alternating index 9)
      let targetAttendProbability = 88;
      if (idx <= 5) targetAttendProbability = 90;
      else if (idx <= 7) targetAttendProbability = 80;
      else if (idx === 8) targetAttendProbability = 71; // Low attendance warning (<75%)
      else if (idx === 9) targetAttendProbability = sem % 2 === 0 ? 62 : 69; // Detained risk or warning
      else if (idx === 10) targetAttendProbability = 54; // Detained risk (<65%)

      let studentDoc = await Student.findOne({
        department: DEPARTMENT,
        semester: sem,
        studentId,
      });

      if (!studentDoc) {
        studentDoc = await Student.create({
          studentId,
          name: fullName,
          department: DEPARTMENT,
          semester: sem,
          division: DIVISION,
          studentEmail: `${slug}@student.gsfc.edu.in`,
          parentEmail: `parent.${slug}@gmail.com`,
          parentPhone: `+91 98${sem}90 ${String(10000 + idx * 137).slice(-5)}`,
          faceEnrolled: false,
        });
        studentCreated += 1;
      } else {
        if (!studentDoc.parentPhone) {
          studentDoc.parentPhone = `+91 98${sem}90 ${String(10000 + idx * 137).slice(-5)}`;
          await studentDoc.save();
        }
        studentPreserved += 1;
      }

      studentsBySem[sem].push({
        doc: studentDoc,
        targetPct: targetAttendProbability,
      });
    }
  }

  // 3. Seed clash-free Timetable slots (idempotent per department timetable)
  const extraFacultyDocs = await Faculty.find({
    department: DEPARTMENT,
    universityId: { $nin: DEMO_FACULTY.map((f) => f.universityId) },
  })
    .select("universityId fullName subjects")
    .lean();
  const clashFreeSlots = buildClashFreeTimetable(facultyBySubjectKey, extraFacultyDocs);
  const managedFacultyIds = [
    ...DEMO_FACULTY.map((f) => f.universityId),
    ...extraFacultyDocs.map((f) => f.universityId),
  ];
  await Timetable.deleteMany({
    department: DEPARTMENT,
    facultyId: { $in: managedFacultyIds },
  });
  await Timetable.insertMany(clashFreeSlots);

  // 4. Seed 7 COMPLETED sessions per subject (140 sessions total over past 21 days)
  const now = new Date();
  const baseUtcMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  );

  let sessionsCreated = 0;
  let sessionsSkipped = 0;
  let attendanceCreated = 0;

  for (const sem of [3, 4, 5, 6]) {
    const semSubjects = SUBJECTS_BY_SEM[sem];
    const roster = studentsBySem[sem];

    for (let subIdx = 0; subIdx < semSubjects.length; subIdx += 1) {
      const sub = semSubjects[subIdx];
      const fac = facultyBySubjectKey.get(`${sem}::${sub.subjectCode}`);
      const lecturesCount = 7;

      for (let lec = 1; lec <= lecturesCount; lec += 1) {
        // Spread dates deterministically across past 1..22 days (never today, so EOD digest doesn't fire on demo data)
        const daysAgo = (lec * 3 + subIdx) % 21 + 1;
        const hourUtc = 4 + ((subIdx + sem) % 5); // 09:30..13:30 IST equivalent
        const startedAt = new Date(
          baseUtcMidnight.getTime() - daysAgo * 86400000 + hourUtc * 3600000
        );
        const endedAt = new Date(startedAt.getTime() + 55 * 60000);

        const existingSession = await Session.findOne({
          facultyId: fac.universityId,
          department: DEPARTMENT,
          semester: sem,
          division: DIVISION,
          subjectCode: sub.subjectCode,
          startedAt,
        }).lean();

        if (existingSession) {
          sessionsSkipped += 1;
          continue;
        }

        const createdSession = await Session.create({
          facultyId: fac.universityId,
          subjectCode: sub.subjectCode,
          classroom: sub.room,
          department: DEPARTMENT,
          semester: sem,
          division: DIVISION,
          status: "COMPLETED",
          startedAt,
          endedAt,
        });
        sessionsCreated += 1;

        const attendanceDocs = roster.map(({ doc, targetPct }, sIdx) => {
          // Deterministic attendance distribution hitting exact targetPct buckets cleanly
          const roll =
            deterministicHash(`${doc.studentId}::${sub.subjectCode}::${lec}::${sIdx}`) % 100;
          const isPresent = roll < targetPct;
          const confidence = isPresent ? Number((0.68 + (roll % 25) / 100).toFixed(2)) : 0;

          return {
            facultyId: fac.universityId,
            semester: sem,
            division: DIVISION,
            subjectCode: sub.subjectCode,
            sessionId: createdSession._id,
            studentId: doc.studentId,
            name: doc.name,
            photoUrl: doc.photoUrl || "",
            status: isPresent ? "PRESENT" : "ABSENT",
            framesMatched: isPresent ? 3 + (roll % 4) : 0,
            confidence,
            markedBy: isPresent && roll % 19 === 0 ? "FACULTY_OVERRIDE" : "SYSTEM",
            absentEmailSent: false,
            absentEmailSentAt: null,
          };
        });

        await Attendance.insertMany(attendanceDocs);
        attendanceCreated += attendanceDocs.length;
      }
    }
  }

  console.log("=== Demo Data Seed Complete ===");
  console.log(`Faculty: ${facultyCreated} created, ${facultyPreserved} existing preserved`);
  console.log(`Students: ${studentCreated} created, ${studentPreserved} existing preserved`);
  console.log(`Timetable: ${clashFreeSlots.length} clash-free weekly slots synced`);
  console.log(`Sessions: ${sessionsCreated} created, ${sessionsSkipped} skipped (already seeded)`);
  console.log(`Attendance records inserted: ${attendanceCreated}`);
  console.log(`Demo Faculty login password (new accounts): ${DEMO_PASSWORD}`);

  await mongoose.disconnect();
}

seedDemoData().catch((err) => {
  console.error("Failed to seed demo data:", err);
  process.exit(1);
});
