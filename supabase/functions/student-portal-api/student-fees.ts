// Fee figures for the Student portal. The arithmetic is a copy of fees-api (runningStats, buildAccount and their helpers), so a parent
// sees the same amounts as the office. Portal/tests/student-portal.test.ts compares both on many made-up ledgers. No database access here.
const S = (v: any) => (v == null ? "" : String(v)).trim();
const N = (v: any) => { const n = Number(v); return isNaN(n) ? 0 : n; };
const R2 = (n: number) => Math.round(n * 100) / 100;
const yNum = (y: any) => { const m = S(y).match(/(\d{4})/); return m ? +m[1] : 0; };
export const yearShift = (y: string, by: number) => { const n = yNum(y) + by; return `${n}-${String((n + 1) % 100).padStart(2, "0")}`; };

export function feeYears(types: any[], charges: any[], paysIn: any[], allocsIn: any[], currentYear: string) {
  const pays = paysIn.filter((p) => !p.void), live = new Map(pays.map((p) => [p.id, p]));
  const allocs = allocsIn.filter((a) => live.has(a.payment_id));
  const label = (code: string) => code === "OLD_DUE" ? "Old Due" : (types.find((t) => t.code === code)?.name || code);
  const order = (code: string) => types.find((t) => t.code === code)?.sort_order ?? 45;

  const byKey: Record<string, any> = {};
  const line = (year: string, code: string) => (byKey[year + "|" + code] ??= { year, code, assigned: 0, paid: 0 });
  for (const c of charges) line(c.academic_year, c.fee_type_code).assigned += N(c.amount);
  for (const a of allocs) line(a.academic_year, a.fee_type_code).paid += N(a.amount);
  const lines = Object.values(byKey).map((l: any) => ({ ...l, balance: R2(Math.max(0, l.assigned - l.paid)) }));

  // Old Due brought into a year, when the office has not entered it: last year's fees less what was paid within last year
  const broughtIn = (year: string) => {
    const prev = yearShift(year, -1), pl = lines.filter((l) => l.year === prev);
    if (!pl.length) return 0;
    const paid = allocs.filter((a) => live.get(a.payment_id).receipt_year === prev && a.academic_year === prev).reduce((s, a) => s + N(a.amount), 0);
    return R2(Math.max(0, R2(pl.reduce((s, l) => s + l.assigned, 0)) - paid));
  };
  const years = [...new Set([...lines.map((l) => l.year), ...pays.map((p) => p.receipt_year), currentYear])].filter(Boolean).sort((a, b) => yNum(b) - yNum(a));

  return years.map((year) => {
    const yl = lines.filter((l) => l.year === year), od = yl.find((l) => l.code === "OLD_DUE");
    const opening = od ? od.assigned : broughtIn(year);
    const odPaid = allocs.filter((a) => live.get(a.payment_id).receipt_year === year && a.fee_type_code === "OLD_DUE").reduce((s, a) => s + N(a.amount), 0);
    const heads = yl.filter((l) => l.code !== "OLD_DUE").sort((a, b) => order(a.code) - order(b.code))
      .map((l) => ({ code: l.code, label: label(l.code), assigned: R2(l.assigned), paid: R2(l.paid), balance: l.balance }))
      .filter((h) => h.assigned > 0.005 || h.paid > 0.005);
    if (opening > 0.005 || odPaid > 0.005) heads.unshift({ code: "OLD_DUE", label: "Old Due", assigned: R2(opening), paid: R2(odPaid), balance: R2(Math.max(0, opening - odPaid)) });
    const direct = R2(yl.reduce((s, l) => s + l.balance, 0));
    return {
      year, current: year === currentYear, opening: R2(opening), heads,
      charged: R2(R2(yl.reduce((s, l) => s + l.assigned, 0)) + (od ? 0 : opening)),
      collected: R2(pays.filter((p) => p.receipt_year === year).reduce((s, p) => s + N(p.amount), 0)),
      balance: od ? direct : R2(direct + Math.max(0, opening - odPaid)),
      receipts: pays.filter((p) => p.receipt_year === year).sort((a, b) => (S(a.pay_date) < S(b.pay_date) ? 1 : -1)).map((p) => ({
        receiptId: S(p.receipt_id), date: S(p.pay_date).slice(0, 10), mode: S(p.mode), amount: N(p.amount),
        parts: allocs.filter((a) => a.payment_id === p.id).map((a) => ({ label: label(a.fee_type_code), year: a.academic_year, amount: N(a.amount) })),
      })),
    };
  });
}
