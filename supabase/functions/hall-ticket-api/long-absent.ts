// Long absent = not present for 30+ days up to the latest attendance day, and marked absent on 15+ school days
// since. The second rule keeps long holidays and new admissions from counting.
export function longAbsent(lastPresent: string, absentDates: string[], latest: string) {
  const days = new Set(absentDates.filter((d) => d > lastPresent)).size;
  if (days < 15) return null;
  if (lastPresent && Date.parse(latest) - Date.parse(lastPresent) < 30 * 864e5) return null;
  return { lastPresent, days };
}
