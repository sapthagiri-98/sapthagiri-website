// FLN Audit — pure rules: what each class is expected to do, the paper for a class, and how answers become findings.
import { LETTERS, READ, WRITE, SPEAK, Lang, QA } from "./fln-bank.ts";

export const CLASSES = ["NURSERY", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
export const canon = (c: unknown) => String(c ?? "").toUpperCase().replace(/GRADE|CLASS/g, "").replace(/[-\s]/g, "").replace(/\.0$/, "");
export const label = (c: string) => c === "NURSERY" ? "Nursery" : /^\d/.test(c) ? "Class " + c : c;
export const LANGS: Lang[] = ["en", "te", "hi"];
export const SUBJECT: Record<string, string> = { en: "English", te: "Telugu", hi: "Hindi", ma: "Maths" };
export const STEP = ["Not yet reading letters", "Letters", "Words", "Sentences", "Short paragraph", "Story (Class 4–5)", "Passage (Class 6–7)", "Passage (Class 8–9)"];

// The reading step a child of each class should manage in the middle of the year. Follows the school's own lesson plan:
// Telugu starts in LKG, Hindi in UKG, and Hindi runs one step behind in most classes. 0 = subject not taught.
export const EXPECTED: Record<Lang, number[]> = {
  //   N  L  U  1  2  3  4  5  6  7  8  9
  en: [1, 1, 2, 3, 3, 4, 5, 5, 6, 6, 7, 7],
  te: [0, 1, 1, 2, 3, 4, 5, 5, 6, 6, 7, 7],
  hi: [0, 0, 1, 1, 2, 3, 4, 5, 5, 6, 6, 7],
};
export const expected = (cls: string, l: Lang) => EXPECTED[l][CLASSES.indexOf(cls)] || 0;
const speakBand = (cls: string) => (["NURSERY", "LKG"].includes(cls) ? "a" : ["UKG", "1", "2"].includes(cls) ? "b" : ["3", "4", "5"].includes(cls) ? "c" : ["6", "7"].includes(cls) ? "d" : "e");
export const VERSIONS = 3;

// ---- repeatable random numbers: the same class, version and round always give the same paper
function rng(seed: string) {
  let h = 2166136261; for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type R = { n: (a: number, b: number) => number; pick: <T>(a: T[]) => T; some: <T>(a: T[], k: number) => T[] };
function rand(seed: string): R {
  const r = rng(seed), n = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  return { n, pick: (a) => a[n(0, a.length - 1)], some: (a, k) => { const c = a.slice(); for (let i = c.length - 1; i > 0; i--) { const j = n(0, i); [c[i], c[j]] = [c[j], c[i]]; } return c.slice(0, k); } };
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const frac = (p: number, q: number) => { const g = gcd(p, q); p /= g; q /= g; return q === 1 ? String(p) : p > q ? `${p}/${q} (or ${Math.floor(p / q)} ${p % q}/${q})` : `${p}/${q}`; };
const dec = (x: number) => String(Math.round(x * 1000) / 1000);
const neg = (n: number) => (n < 0 ? "−" + -n : String(n));

export type Sum = { skill: string; q: string; show: string; a: string };
const NUM = "Numbers", ADD = "Add and subtract", MUL = "Multiply and divide", FR = "Fractions and decimals", CL = "Class-level topics", WP = "Word problems";
export const SKILLS = [NUM, ADD, MUL, FR, WP, CL];
const s = (skill: string, show: string | number, a: string | number, q = "Find the answer."): Sum => ({ skill, q, show: String(show), a: String(a) });
const objects = (r: R, n: number) => Array(n).fill(r.pick(["🍎", "⭐", "⚽", "🌼", "🐟"])).join(" ");
const carry = (r: R) => { const a = r.n(2, 5) * 10 + r.n(6, 9), b = r.n(1, 3) * 10 + r.n(5, 9); return [a, b]; };

// Five quick oral questions, from the basics up to the class. The child sees them on the screen.
const ORAL: Record<string, (r: R) => Sum[]> = {
  NURSERY: (r) => { const c = r.some([3, 4, 5], 2), k = r.some([1, 2, 3, 4, 5, 6], 2), big = r.pick([["🐘", "🐜", "elephant"], ["🚌", "🚲", "bus"], ["🌳", "🌼", "tree"]]);
    return [s(NUM, objects(r, c[0]), c[0], "Count these. How many?"), s(NUM, k[0], k[0], "Which number is this?"), s(NUM, `${big[0]}  ${big[1]}`, "The " + big[2], "Which one is big?"), s(NUM, k[1], k[1], "Which number is this?"), s(NUM, objects(r, c[1]), c[1], "Count these. How many?")]; },
  LKG: (r) => { const a = r.n(11, 19), b = r.n(21, 39), c = r.n(5, 9), d = r.n(3, 18), [x, y] = r.some([8, 12, 15, 21, 27, 30], 2);
    return [s(NUM, objects(r, c), c, "Count these. How many?"), s(NUM, a, a, "Which number is this?"), s(NUM, b, b, "Which number is this?"), s(NUM, `${d}, __`, d + 1, "What comes next?"), s(NUM, `${x}   ${y}`, Math.max(x, y), "Which number is bigger?")]; },
  UKG: (r) => { const a = r.n(41, 99), b = r.n(101, 199), c = r.n(20, 88), d = r.n(3, 6), e = r.n(2, 4), t = r.n(1, 5) * 10;
    return [s(NUM, a, a, "Read this number."), s(NUM, b, b, "Read this number."), s(NUM, `${c}, __, ${c + 2}`, c + 1, "Which number comes in between?"), s(ADD, `${d} + ${e}`, d + e, "Add. Fingers are allowed."), s(NUM, `${t}, ${t + 10}, ${t + 20}, __`, t + 30, "Count by tens. What comes next?")]; },
  "1": (r) => { const a = r.n(5, 9), b = r.n(3, 6), c = r.n(11, 17), d = r.n(3, 6), p = r.n(2, 8) * 10 + r.n(1, 9), n = r.pick([39, 49, 59, 69, 79, 99]), [x, y] = r.pick([[56, 65], [38, 83], [47, 74], [29, 92]]);
    return [s(NUM, `${n}, __`, n + 1, "What comes next?"), s(NUM, `${x}   ${y}`, y, "Which number is bigger?"), s(ADD, `${a} + ${b}`, a + b), s(ADD, `${c} − ${d}`, c - d), s(NUM, p, Math.floor(p / 10) + " tens", "How many tens are there in this number?")]; },
  "2": (r) => { const a = r.n(6, 9), b = r.n(5, 9), c = r.n(13, 18), d = r.n(5, 9), t = r.pick([2, 5, 10]), m = r.n(3, 9), p = r.n(2, 9) * 100 + r.n(1, 9) * 10 + r.n(1, 9), h = r.n(2, 7) * 10;
    return [s(ADD, `${a} + ${b}`, a + b), s(ADD, `${c} − ${d}`, c - d), s(MUL, `${t} × ${m}`, t * m), s(NUM, p, Math.floor(p / 100) + " hundreds", "How many hundreds are there in this number?"), s(ADD, `${h} + 20`, h + 20)]; },
  "3": (r) => { const a = r.n(2, 5) * 10 + 5, b = r.n(2, 4) * 10, m = r.n(3, 6), n = r.n(4, 9), d = r.n(2, 5), q = r.n(3, 9), h = r.n(6, 15) * 2, x = r.n(41, 69), y = r.n(6, 9);
    return [s(ADD, `${a} + ${b}`, a + b), s(ADD, `${x} − ${y}`, x - y), s(MUL, `${m} × ${n}`, m * n), s(MUL, `${d * q} ÷ ${d}`, q), s(FR, `Half of ${h}`, h / 2)]; },
  "4": (r) => { const [a, b] = carry(r), m = r.n(6, 9), n = r.n(6, 9), d = r.n(4, 8), q = r.n(5, 9), f = r.n(3, 9) * 4, p = r.n(2, 9) * 1000 + r.n(1, 9) * 100 + r.n(1, 9) * 10 + r.n(1, 9);
    return [s(ADD, `${a} + ${b}`, a + b), s(MUL, `${m} × ${n}`, m * n), s(MUL, `${d * q} ÷ ${d}`, q), s(NUM, p.toLocaleString("en-IN"), Math.floor(p / 100) % 10 * 100, `What is the place value of ${Math.floor(p / 100) % 10} — the digit in the hundreds place?`), s(FR, `1/4 of ${f}`, f / 4)]; },
  "5": (r) => { const [a, b] = carry(r), m = r.n(7, 12), n = r.n(6, 9), d = r.n(6, 9), q = r.n(6, 9), f = r.n(3, 9), c = r.n(2, 9);
    return [s(ADD, `${a + b} − ${b}`, a), s(MUL, `${m} × ${n}`, m * n), s(MUL, `${d * q} ÷ ${d}`, q), s(FR, `2/3 of ${f * 3}`, f * 2), s(CL, `${c} m = __ cm`, c * 100, "Fill in the blank.")]; },
  "6": (r) => { const [a, b] = carry(r), m = r.n(7, 9), n = r.n(6, 9), f = r.n(3, 9), x = r.n(3, 7), y = r.n(8, 12), g = r.n(2, 5), [p, q] = r.pick([[2, 3], [3, 4], [3, 5], [4, 5]]);
    return [s(ADD, `${a} + ${b}`, a + b), s(MUL, `${m} × ${n}`, m * n), s(FR, `3/4 of ${f * 4}`, f * 3), s(CL, `−${x} + ${y}`, neg(y - x)), s(CL, `${p * g} : ${q * g}`, `${p} : ${q}`, "Write this ratio in its simplest form.")]; },
  "7": (r) => { const m = r.n(11, 15), n = r.n(4, 8), f = r.n(3, 9), a = r.n(3, 8), b = r.n(2, 6), x = r.n(4, 12), c = r.n(3, 9), p = r.n(2, 9) * 20;
    return [s(MUL, `${m} × ${n}`, m * n), s(FR, `3/5 of ${f * 5}`, f * 3), s(CL, `−${a} − ${b}`, neg(-a - b)), s(CL, `x + ${c} = ${x + c}`, "x = " + x, "Find x."), s(CL, `25% of ${p}`, p / 4)]; },
  "8": (r) => { const m = r.n(12, 18), n = r.n(5, 8), a = r.n(3, 9), b = r.n(3, 9), p = r.n(12, 48) * 10, k = r.pick([7, 8, 9, 11, 12]), e = r.n(4, 6), x = r.n(3, 9);
    return [s(MUL, `${m} × ${n}`, m * n), s(CL, `(−${a}) × (−${b})`, a * b), s(FR, `10% of ${p}`, p / 10), s(CL, `√${k * k}`, k), s(CL, r.pick([0, 1]) ? `2${"⁴⁵⁶"[e - 4]}` : `3x = ${3 * x}`, "", "Find the value.")].map((o, i) => i === 4 ? { ...o, a: o.show[0] === "2" ? String(2 ** e) : "x = " + x } : o); },
  "9": (r) => { const m = r.n(12, 19), n = r.n(6, 9), a = r.n(6, 12), b = r.n(2, 5), p = r.n(2, 9) * 40, i = r.n(3, 6), j = r.n(2, 5), k = r.pick([12, 13, 14, 15]), sup = "⁰¹²³⁴⁵⁶⁷⁸⁹";
    return [s(MUL, `${m} × ${n}`, m * n), s(CL, `−${a} + ${b}`, neg(b - a)), s(FR, `15% of ${p}`, dec(p * 0.15)), s(CL, `x${sup[i]} × x${sup[j]}`, `x to the power ${i + j}`, "Simplify."), s(CL, `√${k * k}`, k)]; },
};

// Five questions done on paper by the whole class together.
const PAPER: Record<string, (r: R) => Sum[]> = {
  NURSERY: (r) => r.some([1, 2, 3, 4, 5, 6], 5).map((n) => s(NUM, n, n, "Write the number")),
  LKG: (r) => [r.n(5, 9), r.n(10, 15), r.n(16, 20), r.n(21, 29), r.n(30, 39)].map((n) => s(NUM, n, n, "Write the number")),
  UKG: (r) => { const a = r.n(41, 99), b = r.n(101, 150), c = r.n(2, 5), d = r.n(2, 4), e = r.n(4, 6), f = r.n(1, 3), n = r.n(20, 80); return [s(NUM, a, a, "Write the number"), s(NUM, b, b, "Write the number"), s(NUM, `${n}, __`, n + 1, "What comes next?"), s(ADD, `${c} + ${d}`, c + d, "Add"), s(ADD, `${e} + ${f}`, e + f, "Add")]; },
  "1": (r) => { const a = r.n(1, 4) * 10 + r.n(1, 5), b = r.n(1, 4) * 10 + r.n(1, 4), c = r.n(5, 9) * 10 + r.n(5, 9), d = r.n(1, 4) * 10 + r.n(1, 4), n = r.n(51, 99), e = r.n(6, 9), f = r.n(4, 7), g = r.n(3, 6), h = r.n(2, 4);
    return [s(NUM, n, n, "Write the number"), s(ADD, `${e} + ${f}`, e + f, "Add"), s(ADD, `${a} + ${b}`, a + b, "Add"), s(ADD, `${c} − ${d}`, c - d, "Subtract"), s(WP, `Ravi has ${g} pencils. His sister gives him ${h} more. How many pencils does he have now?`, g + h, "Word problem")]; },
  "2": (r) => { const [a, b] = carry(r), c = r.n(5, 8) * 10 + r.n(1, 4), d = r.n(1, 3) * 10 + r.n(5, 9), n = r.n(2, 9) * 100 + r.n(1, 9), m = r.n(3, 5), k = r.n(3, 6), x = r.n(3, 5), y = r.pick([2, 5, 10]);
    return [s(NUM, n, n, "Write the number"), s(ADD, `${a} + ${b}`, a + b, "Add"), s(ADD, `${c} − ${d}`, c - d, "Subtract"), s(MUL, `${m} × ${k}`, m * k, "Multiply"), s(WP, `One chocolate costs ₹${y}. What is the cost of ${x} chocolates?`, "₹" + x * y, "Word problem")]; },
  "3": (r) => { const a = r.n(2, 5) * 100 + r.n(45, 89), b = r.n(1, 3) * 100 + r.n(25, 79), c = r.n(6, 9) * 100 + r.n(10, 40), d = r.n(2, 4) * 100 + r.n(50, 89), m = r.n(13, 27), k = r.n(3, 6), q = r.n(12, 24), z = r.n(2, 4), x = r.n(4, 6), y = r.n(6, 9);
    return [s(ADD, `${a} + ${b}`, a + b, "Add"), s(ADD, `${c} − ${d}`, c - d, "Subtract"), s(MUL, `${m} × ${k}`, m * k, "Multiply"), s(MUL, `${q * z} ÷ ${z}`, q, "Divide"), s(WP, `There are ${x} benches. ${y} children sit on each bench. How many children are there?`, x * y, "Word problem")]; },
  "4": (r) => { const a = r.n(2345, 5678), b = r.n(1234, 3987), c = r.n(6000, 8999), d = r.n(2345, 4999), m = r.n(23, 48), k = r.n(12, 26), q = r.n(103, 158), z = r.n(4, 6), p = r.n(35, 85), n = r.n(2, 4), t = Math.ceil((p * n + 10) / 100) * 100;
    return [s(ADD, `${a} + ${b}`, a + b, "Add"), s(ADD, `${c} − ${d}`, c - d, "Subtract"), s(MUL, `${m} × ${k}`, m * k, "Multiply"), s(MUL, `${q * z} ÷ ${z}`, q, "Divide"), s(WP, `A book costs ₹${p}. You buy ${n} books and give ₹${t}. How much do you get back?`, "₹" + (t - p * n), "Word problem")]; },
  "5": (r) => { const a = r.n(23456, 56789), b = r.n(12345, 38765), m = r.n(123, 287), k = r.n(14, 36), q = r.n(45, 98), z = r.pick([12, 14, 15, 16]), f = r.pick([7, 8, 9]), g = r.n(1, 3), h = r.n(2, 3), l = r.n(12, 25), w = r.n(6, 10);
    return [s(ADD, `${a} + ${b}`, a + b, "Add"), s(MUL, `${m} × ${k}`, m * k, "Multiply"), s(MUL, `${q * z} ÷ ${z}`, q, "Divide"), s(FR, `${g}/${f} + ${h}/${f}`, frac(g + h, f), "Add"), s(WP, `A garden is ${l} m long and ${w} m wide. Find its area.`, l * w + " square metres", "Word problem")]; },
  "6": (r) => { const m = r.n(123, 287), k = r.n(23, 46), q = r.n(103, 178), z = r.n(6, 9), [p, t] = r.pick([[2, 4], [2, 3], [3, 4], [2, 5]]), x = r.n(23, 58) / 10, y = r.n(125, 385) / 100, n = r.n(4, 8), c = r.n(12, 25), g = n + r.n(1, 4);
    return [s(MUL, `${m} × ${k}`, m * k, "Multiply"), s(MUL, `${q * z} ÷ ${z}`, q, "Divide"), s(FR, `1/${p} + 1/${t}`, frac(p + t, p * t), "Add"), s(FR, `${dec(x)} + ${dec(y)}`, dec(x + y), "Add"), s(WP, `${n} pens cost ₹${n * c}. What is the cost of ${g} pens?`, "₹" + c * g, "Word problem")]; },
  "7": (r) => { const q = r.n(45, 98), z = r.pick([15, 18, 24]), [p, t] = r.pick([[3, 6], [3, 4], [4, 6], [5, 10]]), x = r.n(12, 38) / 10, y = r.n(3, 8), c = r.n(3, 9), a = r.n(3, 5), b = r.n(2, 9), h = r.n(2, 4), v = r.n(4, 6) * 10, H = r.n(5, 7);
    return [s(MUL, `${q * z} ÷ ${z}`, q, "Divide"), s(FR, `2/${p} + 1/${t}`, frac(2 * t + p, p * t), "Add"), s(FR, `${dec(x)} × ${y}`, dec(x * y), "Multiply"), s(CL, `${a}x − ${b} = ${a * c - b}`, "x = " + c, "Find x"), s(WP, `A bus travels ${v * h} km in ${h} hours. At the same speed, how far will it go in ${H} hours?`, v * H + " km", "Word problem")]; },
  "8": (r) => { const [p, t] = r.pick([[2, 3], [3, 4], [2, 5], [3, 5]]), a = r.n(3, 6), b = r.n(3, 9), c = r.n(3, 8), l = r.n(12, 25), w = r.n(8, 15), pr = r.n(2, 9) * 200, d = r.pick([10, 20, 25]), m = r.n(2, 5), n = r.n(2, 5), x = r.n(12, 38) / 10, y = r.n(12, 29) / 10;
    return [s(FR, `${p - 1}/${p} − 1/${t}`, frac((p - 1) * t - p, p * t), "Subtract"), s(FR, `${dec(x)} × ${dec(y)}`, dec(x * y), "Multiply"), s(CL, `${a}x + ${b} = ${a * c + b}`, "x = " + c, "Find x"), s(CL, `${m}a(a + ${n})`, `${m}a² + ${m * n}a`, "Multiply"), s(WP, `A bag costs ₹${pr}. The shop gives ${d}% discount. What do you pay?`, "₹" + pr * (100 - d) / 100, "Word problem")]; },
  "9": (r) => { const [p, t] = r.pick([[4, 6], [3, 5], [4, 5], [6, 8]]), a = r.n(4, 7), b = r.n(5, 9), c = r.n(4, 9), [u, v] = r.some([1, 2, 3, 4, 5, 6], 2).sort(), [x, y, z] = r.pick([[6, 8, 10], [5, 12, 13], [9, 12, 15], [8, 15, 17]]), base = r.n(6, 12), g = [0, 2, 4, 1, 3].map((k) => base + k * r.pick([2]));
    return [s(FR, `${p - 1}/${p} + ${t - 1}/${t}`, frac((p - 1) * t + (t - 1) * p, p * t), "Add"), s(CL, `${a}x + ${b} = ${a * c + b}`, "x = " + c, "Find x"), s(CL, `x² + ${u + v}x + ${u * v}`, `(x + ${u})(x + ${v})`, "Factorise"), s(CL, `A right triangle has sides ${x} cm and ${y} cm next to the right angle. Find the longest side.`, z + " cm", "Geometry"), s(WP, `The marks of five students are ${g.join(", ")}. Find the average.`, g.reduce((m, n) => m + n, 0) / 5, "Word problem")]; },
};

export const oralSums = (cls: string, v: number, round: number) => ORAL[cls](rand(`o|${cls}|${v}|${round}`));
export const paperSums = (cls: string, round: number) => PAPER[cls](rand(`p|${cls}|${round}`));

const lettersFor = (l: Lang, cls: string) => LETTERS[`${l}:${cls}`] || LETTERS[l];
export type Read = { level: number; text: string; words: string[]; limit: number; qa: QA[] };
export function readItem(l: Lang, cls: string, level: number, v: number, round: number): Read {
  if (level === 1) { const words = rand(`l|${l}|${cls}|${v}|${round}`).some(lettersFor(l, cls), 8); return { level, text: words.join(" "), words, limit: 2, qa: [] }; }
  const it = READ[l][level][(v + round) % VERSIONS], words = it.text.split(" ");
  return { level, text: it.text, words, limit: level === 2 ? 1 : level === 3 ? 2 : Math.floor(words.length / 10) + 1, qa: it.qa };
}
export function dictation(l: Lang, cls: string, round: number): string[] {
  const e = expected(cls, l);
  return e === 1 ? rand(`w|${l}|${cls}|${round}`).some(lettersFor(l, cls), 5) : WRITE[l][e][round % 2];
}
export const langsOf = (cls: string) => LANGS.filter((l) => expected(cls, l) > 0);
export const speaking = (cls: string, v: number, round: number) => SPEAK[speakBand(cls)][(v + round) % VERSIONS];

/** Everything needed to run the audit in one class. */
export function paper(cls: string, round: number) {
  const langs = langsOf(cls);
  return {
    langs, expected: Object.fromEntries(langs.map((l) => [l, expected(cls, l)])),
    versions: Array.from({ length: VERSIONS }, (_, v) => ({
      read: Object.fromEntries(langs.map((l) => [l, Array.from({ length: expected(cls, l) }, (_, i) => readItem(l, cls, i + 1, v, round))])),
      speak: speaking(cls, v, round), maths: oralSums(cls, v, round),
    })),
    write: [...langs.map((l) => ({ sub: l as string, items: dictation(l, cls, round).map((t) => ({ show: t, q: "", a: "" })) })), { sub: "ma", items: paperSums(cls, round) }],
    minutes: { together: ["NURSERY", "LKG"].includes(cls) ? 8 : 12, each: cls === "NURSERY" ? 2 : ["LKG", "UKG", "1"].includes(cls) ? 3 : 4 },
  };
}

// ---------------------------------------------------------------- answers -> findings
export type Tone = "ok" | "mid" | "low";
export const TONE: Record<Tone, string> = { ok: "On track", mid: "Needs practice", low: "Needs help" };
type Try = { level: number; missed: number[]; mode: "ok" | "slow" | "no"; ans: boolean[] };
const isBool = (a: any, n: number) => Array.isArray(a) && a.length === n && a.every((x) => typeof x === "boolean");

/** Checks one child's oral answers against the real paper and turns them into a stored result. Throws on anything malformed. */
export function markOral(cls: string, round: number, input: any) {
  const v = input?.v, bad = () => new Error("The answers were incomplete. Please audit this student again.");
  if (!Number.isInteger(v) || v < 0 || v >= VERSIONS) throw bad();
  const read: Record<string, any> = {};
  for (const l of langsOf(cls)) {
    const e = expected(cls, l), tries = input.read?.[l] as Try[];
    if (!Array.isArray(tries) || !tries.length || tries.length > 7) throw bad();
    let level = 0, best: any = null; const seen = new Set<number>(), out: any[] = [];
    for (const t of tries) {
      if (!Number.isInteger(t?.level) || t.level < 1 || t.level > e || seen.has(t.level) || !["ok", "slow", "no"].includes(t.mode)) throw bad();
      seen.add(t.level);
      const it = readItem(l, cls, t.level, v, round), missed = [...new Set((Array.isArray(t.missed) ? t.missed : []).filter((i) => Number.isInteger(i) && i >= 0 && i < it.words.length))];
      const pass = t.mode !== "no" && missed.length <= it.limit;
      if (pass && !isBool(t.ans, it.qa.length)) throw bad();
      const row = { level: t.level, pass, slow: t.mode === "slow", missed: missed.map((i) => it.words[i].replace(/[.,?!।]/g, "")), of: it.words.length, asked: pass ? it.qa.map((q, i) => ({ q: q[0], ok: t.ans[i] })) : [] };
      out.push(row); if (pass && t.level > level) { level = t.level; best = row; }
    }
    read[l] = { expected: e, level, slow: !!best?.slow && level >= 3, missed: [...new Set(out.flatMap((o) => o.missed))].slice(0, 12), right: best ? best.asked.filter((a: any) => a.ok).length : 0, asked: best ? best.asked.length : 0, wrong: best ? best.asked.filter((a: any) => !a.ok).map((a: any) => a.q) : [] };
  }
  const sp = input.speak, sums = oralSums(cls, v, round);
  if (!Array.isArray(sp) || sp.length !== 2 || !sp.every((x: any) => [0, 1, 2].includes(x)) || !isBool(input.maths, sums.length)) throw bad();
  return { v, read, speak: sp[0] + sp[1], maths: sums.map((q, i) => ({ skill: q.skill, q: q.show, a: q.a, ok: input.maths[i] })), secs: Math.max(0, Math.min(3600, Math.round(Number(input.secs) || 0))) };
}
export function markPaper(cls: string, round: number, sub: string, ok: any) {
  if (sub !== "ma" && !langsOf(cls).includes(sub as Lang)) throw new Error("This subject is not taught in this class.");
  if (!isBool(ok, 5)) throw new Error("Please mark all five answers.");
  const items = sub === "ma" ? paperSums(cls, round).map((q) => ({ skill: q.skill, q: q.show, a: q.a })) : dictation(sub as Lang, cls, round).map((t) => ({ skill: "", q: t, a: "" }));
  return items.map((it, i) => ({ ...it, ok: ok[i] }));
}

export type Cell = { key: string; sub: string; part: string; tone: Tone | ""; text: string };
const five = (n: number): Tone => (n >= 4 ? "ok" : n >= 2 ? "mid" : "low");
/** The parts checked in a class, in report order. */
export function parts(cls: string) {
  const o: { key: string; sub: string; part: string }[] = [];
  for (const l of langsOf(cls)) {
    o.push({ key: l + ".read", sub: SUBJECT[l], part: "Reading" });
    if (expected(cls, l) > 1) o.push({ key: l + ".und", sub: SUBJECT[l], part: "Understanding" });
    if (l === "en") o.push({ key: "en.speak", sub: "English", part: "Speaking" });
    o.push({ key: l + ".write", sub: SUBJECT[l], part: "Writing" });
  }
  return [...o, { key: "ma.oral", sub: "Maths", part: "Quick answers" }, { key: "ma.write", sub: "Maths", part: "On paper" }];
}
export function findings(cls: string, oral: any, papers: Record<string, any[]>): Cell[] {
  return parts(cls).map((p) => {
    const [l, k] = p.key.split("."); let tone: Tone | "" = "", text = "Not checked yet";
    const rd = oral?.read?.[l], w = papers[l], n = w ? w.filter((x) => x.ok).length : 0;
    if (k === "read" && rd) { tone = rd.level >= rd.expected ? (rd.slow ? "mid" : "ok") : rd.level === rd.expected - 1 && rd.level > 0 ? "mid" : "low"; text = (rd.level ? "Reads: " : "") + STEP[rd.level] + (rd.slow ? ", but slowly" : ""); }
    if (k === "und" && rd) { if (!rd.asked) { text = "Not asked: reading comes first"; } else { tone = rd.right === rd.asked ? (rd.level >= rd.expected ? "ok" : "mid") : rd.right ? "mid" : "low"; text = `${rd.right} of ${rd.asked} answers right` + (rd.level < rd.expected ? " (on an easier text)" : ""); } }
    if (k === "speak" && oral) { const need = ["NURSERY", "LKG"].includes(cls) ? 2 : 3; tone = oral.speak >= need ? "ok" : oral.speak ? "mid" : "low"; text = ["Did not answer", "Needed help to answer", "Answers in words", "Answers mostly in sentences", "Answers in full sentences"][oral.speak]; }
    if (k === "oral" && oral) { const c = oral.maths.filter((x: any) => x.ok).length; tone = five(c); text = `${c} of 5 right`; }
    if (k === "write" && w) { tone = five(n); text = `${n} of 5 right`; }
    return { ...p, tone, text };
  });
}
/** Maths skills this child got wrong, oral and paper together. */
export function mathsSkills(oral: any, papers: Record<string, any[]>) {
  const all = [...(oral?.maths || []), ...(papers.ma || [])] as any[];
  return SKILLS.map((k) => { const x = all.filter((q) => q.skill === k); return { skill: k, asked: x.length, right: x.filter((q) => q.ok).length, wrong: x.filter((q) => !q.ok).map((q) => ({ q: q.q, a: q.a })) }; }).filter((x) => x.asked);
}

const NEXT_READ = ["", "Letters: 10 minutes a day with letter cards, starting with the letters missed.", "Words: read ten simple words aloud every day, then use them in talk.", "Sentences: read two or three short sentences aloud every day.", "Short paragraphs: read one aloud every day and tell it back in own words.", "Stories: read one short story every two days and answer who, where and why.", "Class 6–7 passages: read one aloud every day, noting new words.", "Class 8–9 passages: read one every day and explain it in two sentences."];
export function advice(cls: string, oral: any, papers: Record<string, any[]>): string[] {
  const out: string[] = [];
  for (const c of findings(cls, oral, papers)) {
    if (!c.tone || c.tone === "ok") continue; const [l, k] = c.key.split("."), rd = oral?.read?.[l];
    if (k === "read") out.push(`${c.sub}: ` + (rd.level >= rd.expected ? "Reads correctly but slowly. Read the same page aloud three times to build speed." : NEXT_READ[rd.level + 1]));
    if (k === "und" && rd.asked) out.push(`${c.sub}: After reading, ask who, what, where and why. The child should answer in own words.`);
    if (k === "speak") out.push("English: Ask two simple questions in English every day and expect a full sentence.");
    if (k === "write") { const w = papers[l].filter((x) => !x.ok).map((x) => x.q).slice(0, 3).join(" · "); if (l !== "ma") out.push(`${c.sub}: Short dictation every day. Start with what was missed: ${w}`); }
  }
  const weak = mathsSkills(oral, papers).filter((m) => m.right < m.asked).map((m) => m.skill.toLowerCase());
  if (weak.length && findings(cls, oral, papers).some((c) => c.sub === "Maths" && c.tone && c.tone !== "ok")) out.push(`Maths: Practise ${weak.join(", ")}: five sums a day.`);
  return out;
}
