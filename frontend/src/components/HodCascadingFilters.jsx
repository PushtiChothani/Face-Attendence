import React, { useMemo } from "react";
import { getCascadingFilterOptions } from "../utils/subjects";

/**
 * 4-Step HOD Cascading Academic Filter Bar:
 * 1. Term Type (All / Odd Semester / Even Semester)
 * 2. Semester (filtered by Odd/Even)
 * 3. Subject (filtered by Semester, sorted alphabetically)
 * 4. Division (filtered by Subject, sorted alphabetically)
 */
export default function HodCascadingFilters({
  subjects = [],
  value = {},
  onChange,
  compact = false,
  children = null,
}) {
  const termType = value.termType || "ALL";
  const semester = value.semester || "";
  const subjectCode = value.subjectCode || "";
  const division = value.division || "";

  const options = useMemo(
    () =>
      getCascadingFilterOptions(subjects, {
        termType,
        semester,
        subjectCode,
      }),
    [subjects, termType, semester, subjectCode]
  );

  function handleTermChange(nextTerm) {
    const nextOpts = getCascadingFilterOptions(subjects, {
      termType: nextTerm,
      semester: "",
      subjectCode: "",
    });
    const keepSem =
      semester && nextOpts.semesters.includes(Number(semester)) ? semester : "";
    onChange?.({
      ...value,
      termType: nextTerm,
      semester: keepSem,
      subjectCode: keepSem ? subjectCode : "",
      division: keepSem ? division : "",
    });
  }

  function handleSemesterChange(nextSem) {
    onChange?.({
      ...value,
      semester: nextSem,
      subjectCode: "",
      division: "",
    });
  }

  function handleSubjectChange(nextCode) {
    onChange?.({
      ...value,
      subjectCode: nextCode,
      division: "",
    });
  }

  function handleDivisionChange(nextDiv) {
    onChange?.({
      ...value,
      division: nextDiv,
    });
  }

  return (
    <div className={compact ? "hod-cascade-compact" : "hod-cascade-grid"}>
      <label className={compact ? "sidebar-cascade-field" : "field"}>
        <span>Term Type</span>
        <select
          aria-label="Filter by Odd or Even Term"
          value={termType}
          onChange={(e) => handleTermChange(e.target.value)}
        >
          <option value="ALL">All Terms</option>
          <option value="ODD">Odd Semester</option>
          <option value="EVEN">Even Semester</option>
        </select>
      </label>

      <label className={compact ? "sidebar-cascade-field" : "field"}>
        <span>Semester</span>
        <select
          aria-label="Filter by Semester"
          value={semester}
          onChange={(e) => handleSemesterChange(e.target.value)}
        >
          <option value="">All Semesters</option>
          {options.semesters.map((sem) => (
            <option key={sem} value={String(sem)}>
              Sem {sem}
            </option>
          ))}
        </select>
      </label>

      <label className={compact ? "sidebar-cascade-field" : "field"}>
        <span>Subject</span>
        <select
          aria-label="Filter by Subject"
          value={subjectCode}
          onChange={(e) => handleSubjectChange(e.target.value)}
        >
          <option value="">All Subjects</option>
          {options.subjects.map((sub) => (
            <option
              key={`${sub.semester}::${sub.subjectCode}`}
              value={sub.subjectCode}
            >
              {sub.subjectCode}
              {sub.subjectName ? ` — ${sub.subjectName}` : ""}
            </option>
          ))}
        </select>
      </label>

      <label className={compact ? "sidebar-cascade-field" : "field"}>
        <span>Division</span>
        <select
          aria-label="Filter by Division"
          value={division}
          onChange={(e) => handleDivisionChange(e.target.value)}
        >
          <option value="">All Divisions</option>
          {options.divisions.map((div) => (
            <option key={div} value={div}>
              Div {div}
            </option>
          ))}
        </select>
      </label>

      {children}
    </div>
  );
}
