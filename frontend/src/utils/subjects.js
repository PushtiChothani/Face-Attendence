/**
 * Deterministic ascending sort by:
 * 1) Semester (numeric ascending)
 * 2) Subject Code (alphabetical)
 * 3) Division (alphabetical)
 */
export function sortSubjects(list = []) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const semA = Number(a?.semester) || 0;
    const semB = Number(b?.semester) || 0;
    if (semA !== semB) return semA - semB;

    const codeA = String(a?.subjectCode || "").trim().toUpperCase();
    const codeB = String(b?.subjectCode || "").trim().toUpperCase();
    const codeCmp = codeA.localeCompare(codeB);
    if (codeCmp !== 0) return codeCmp;

    const divA = String(a?.division || "ALL").trim().toUpperCase();
    const divB = String(b?.division || "ALL").trim().toUpperCase();
    return divA.localeCompare(divB);
  });
}

/**
 * Clean workspace label without room/classroom code:
 * `Sem {semester} • {subjectCode} • Div {division}`
 */
export function formatWorkspaceOptionLabel(item) {
  const sem = item?.semester ? `Sem ${item.semester}` : "Sem —";
  const code = String(item?.subjectCode || "").trim().toUpperCase() || "—";
  const div = String(item?.division || "ALL").trim().toUpperCase() || "ALL";
  return `${sem} • ${code} • Div ${div}`;
}

export function matchesTermType(semester, termType = "ALL") {
  const sem = Number(semester);
  const mode = String(termType || "ALL").toUpperCase();
  if (mode === "ODD") return Number.isInteger(sem) && sem % 2 === 1;
  if (mode === "EVEN") return Number.isInteger(sem) && sem % 2 === 0;
  return true;
}

/**
 * Derive cascading HOD filter options in strict academic hierarchy:
 * Term Type (ODD/EVEN/ALL) -> Semester -> Subject -> Division.
 */
export function getCascadingFilterOptions(
  rawItems = [],
  { termType = "ALL", semester = "", subjectCode = "" } = {}
) {
  const sorted = sortSubjects(rawItems);
  const byTerm = sorted.filter((item) => matchesTermType(item.semester, termType));

  const semesters = Array.from(
    new Set(
      byTerm
        .map((item) => Number(item.semester))
        .filter((sem) => Number.isInteger(sem) && sem > 0)
    )
  ).sort((a, b) => a - b);

  const selectedSem = semester ? Number(semester) : null;
  const bySem = selectedSem
    ? byTerm.filter((item) => Number(item.semester) === selectedSem)
    : byTerm;

  const subjectMap = new Map();
  for (const item of bySem) {
    const code = String(item.subjectCode || "").trim().toUpperCase();
    if (!code) continue;
    const key = `${Number(item.semester) || 0}::${code}`;
    if (!subjectMap.has(key)) {
      subjectMap.set(key, {
        semester: Number(item.semester) || 0,
        subjectCode: code,
        subjectName: String(item.subjectName || "").trim(),
      });
    } else if (!subjectMap.get(key).subjectName && item.subjectName) {
      subjectMap.get(key).subjectName = String(item.subjectName).trim();
    }
  }
  const subjects = sortSubjects(Array.from(subjectMap.values()));

  const selectedCode = String(subjectCode || "").trim().toUpperCase();
  const bySubject = selectedCode
    ? bySem.filter(
        (item) => String(item.subjectCode || "").trim().toUpperCase() === selectedCode
      )
    : bySem;

  const divisions = Array.from(
    new Set(
      bySubject
        .map((item) => String(item.division || "ALL").trim().toUpperCase())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  return {
    semesters,
    subjects,
    divisions,
    filteredItems: bySubject,
  };
}
