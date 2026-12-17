// Which staff a "Students + Staff" holiday applies to.
//   Nursery–5 listed  -> Primary campus holiday
//   6–10 listed       -> High School campus holiday
//   ALL / nothing     -> every campus
// A teacher's campus comes from the timetable (the classes they teach). Staff who are not in the
// timetable have no campus and follow every staff holiday, as before. Pure functions, no I/O.

export type Campus = "Primary" | "High";
const norm = (s: any) => String(s == null ? "" : s).trim().toLowerCase().replace(/\s+/g, " ");

export function classCampus(cls: string): Campus | null {
  const c = norm(cls);
  if (!c) return null;
  if (c === "nursery" || c === "lkg" || c === "ukg" || c === "pp1" || c === "pp2" || c.indexOf("nursery") === 0) return "Primary";
  const m = c.match(/(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (n >= 1 && n <= 5) return "Primary";
  if (n >= 6 && n <= 10) return "High";
  return null;
}

/** Campuses a holiday covers. "ALL", empty or unrecognisable lists mean the whole school. */
export function holidayCampuses(classes: string): Set<Campus> {
  const raw = String(classes == null ? "" : classes).trim();
  const both = new Set<Campus>(["Primary", "High"]);
  if (!raw || raw.toUpperCase() === "ALL") return both;
  const out = new Set<Campus>();
  raw.split(/[,;|]/).forEach((x) => { const c = classCampus(x); if (c) out.add(c); });
  return out.size ? out : both;
}

/** name (normalised) -> campuses of the classes that teacher is timetabled for. */
export function staffCampusMap(timetable: { class?: any; teacher_name?: any }[]): Map<string, Set<Campus>> {
  const m = new Map<string, Set<Campus>>();
  (timetable || []).forEach((r) => {
    const t = norm(r.teacher_name), c = classCampus(String(r.class == null ? "" : r.class));
    if (!t || !c) return;
    if (!m.has(t)) m.set(t, new Set());
    m.get(t)!.add(c);
  });
  return m;
}
export const campusesOfStaff = (m: Map<string, Set<Campus>>, name: string): Set<Campus> | null => m.get(norm(name)) || null;

/** The holiday applies when it covers every campus the teacher works at. No known campus -> applies. */
export function holidayAppliesToStaff(covers: Set<Campus>, staff: Set<Campus> | null | undefined): boolean {
  if (!staff || !staff.size) return true;
  for (const c of staff) if (!covers.has(c)) return false;
  return true;
}
