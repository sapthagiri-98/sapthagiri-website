// =============================================================================
// sg-library.ts — starter Competency Library for the Student Growth Passport.
//
// IMPORTANT: this is a SCHOOL-CONFIGURABLE STARTER SET written for this project. It is NOT
// claimed to reproduce any official SCERT / NCERT framework (no such source material was
// available to verify against). It is seeded into app.sg_competencies / sg_competency_grades
// and can be edited or deactivated from the database. Grade differences come from the
// per-band task text (`x`), so the same skill is assessed differently in Nursery and Class 10.
// =============================================================================

export const CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"] as const;
export const AREAS = [
  { code: "TEL", name: "Telugu reading and writing", sort_order: 1 },
  { code: "ENG", name: "English reading and writing", sort_order: 2 },
  { code: "HIN", name: "Hindi reading and writing", sort_order: 3 },
  { code: "MAT", name: "Mathematics and numeracy", sort_order: 4 },
  { code: "SPK", name: "Spoken English", sort_order: 5 },
] as const;
export const LEVELS = ["L1", "L2", "L3", "L4"] as const;
export const LEVEL_NAMES: Record<string, string> = { L1: "Not Yet Acquired", L2: "Learning", L3: "Competent", L4: "Mastered" };
export const LEVEL_RULES: Record<string, string> = {
  L1: "The student cannot demonstrate the skill independently, even with appropriate assistance.",
  L2: "The student demonstrates part of the skill or needs assistance.",
  L3: "The student independently demonstrates the expected skill in familiar situations.",
  L4: "The student independently applies the skill in unfamiliar or more challenging situations.",
};
export const ROTATION_GROUPS = 3;

/** normalise the many spellings found in production data ('Class 7', 'NURSERY', ' 7 ') */
export function normClass(v: any): string {
  const s = String(v ?? "").trim().replace(/^class\s*/i, "");
  if (/^nursery$/i.test(s)) return "Nursery";
  if (/^lkg$/i.test(s)) return "LKG";
  if (/^ukg$/i.test(s)) return "UKG";
  return /^\d+$/.test(s) && (CLASSES as readonly string[]).includes(String(Number(s))) ? String(Number(s)) : s;
}
export const classIndex = (c: string) => (CLASSES as readonly string[]).indexOf(normClass(c));

export type Band = 0 | 1 | 2 | 3 | 4;   // 0 Nursery-UKG, 1 Class 1-2, 2 Class 3-5, 3 Class 6-8, 4 Class 9-10
export function bandOf(cls: string): Band {
  const i = classIndex(cls);
  if (i < 0) throw new Error("Unknown class " + cls);
  return (i <= 2 ? 0 : i <= 4 ? 1 : i <= 7 ? 2 : i <= 10 ? 3 : 4) as Band;
}

interface Row {
  code: string; area: string; name: string; from: string; to: string; core?: boolean;
  inf: string; s: string;                     // verb forms: "read" / "reads"
  objective: string; activity: string;        // {x} is replaced with the band task
  x: [string, string, string, string, string];
}
const R = (r: Row) => r;

const TEL_X_LETTER: Row["x"] = ["Telugu vowels and common consonants shown randomly", "all Telugu vowels, consonants and common vattulu", "all Telugu letters including conjuncts", "-", "-"];
const ROWS: Row[] = [
  // ---------------- TELUGU ----------------
  R({ code: "TEL-LETTER", area: "TEL", name: "Letter recognition", from: "Nursery", to: "2", inf: "name", s: "names", objective: "Recognise Telugu letters and their sounds.", activity: "Show letter cards in random order; ask the child to name or sound each.", x: TEL_X_LETTER }),
  R({ code: "TEL-COPY", area: "TEL", name: "Letter formation and copy writing", from: "Nursery", to: "2", inf: "write", s: "writes", core: false, objective: "Form Telugu letters with correct shape and direction.", activity: "Ask the child to copy then write letters/words dictated from a card.", x: ["5 simple letters, copied from a card", "10 letters/words with correct shape, copied then dictated", "-", "-", "-"] }),
  R({ code: "TEL-WORD", area: "TEL", name: "Word recognition", from: "LKG", to: "4", inf: "read", s: "reads", objective: "Read common Telugu words accurately.", activity: "Show a list of words of increasing difficulty; ask the child to read each aloud.", x: ["5 two-letter picture words", "10 common words (up to 4 aksharas)", "10 words with conjuncts and longer forms", "-", "-"] }),
  R({ code: "TEL-SENT-READ", area: "TEL", name: "Sentence reading", from: "UKG", to: "5", inf: "read", s: "reads", objective: "Read simple Telugu sentences fluently.", activity: "Give 3 sentences of suitable length; listen to the child read aloud.", x: ["3 sentences of 3-4 words", "3 simple sentences of 5-6 words", "3 longer sentences with some complex words", "-", "-"] }),
  R({ code: "TEL-PARA-READ", area: "TEL", name: "Paragraph reading", from: "1", to: "10", inf: "read", s: "reads", objective: "Read a connected Telugu passage with fluency and expression.", activity: "Give a short unseen passage; note accuracy, pace and expression while the child reads aloud.", x: ["-", "a 4-5 line passage", "an 8-10 line passage", "a 12-15 line passage", "an unseen 20-line passage of textbook level"] }),
  R({ code: "TEL-COMP", area: "TEL", name: "Reading comprehension", from: "2", to: "10", inf: "answer", s: "answers", objective: "Understand what has been read in Telugu.", activity: "After reading a passage, ask 3-5 questions (recall, meaning, why/how).", x: ["-", "2 recall questions on a short passage", "3-4 recall and meaning questions", "4-5 questions including inference", "5 questions including inference, vocabulary and opinion"] }),
  R({ code: "TEL-SENT-FORM", area: "TEL", name: "Sentence formation", from: "1", to: "10", inf: "form", s: "forms", objective: "Form correct Telugu sentences from words or pictures.", activity: "Give a picture or 3 words; ask the child to say then write a sentence.", x: ["-", "a simple sentence from a picture or given word", "3 sentences using given words correctly", "3 sentences with correct grammar and punctuation", "a set of sentences using given structures accurately"] }),
  R({ code: "TEL-WRITE", area: "TEL", name: "Independent writing", from: "2", to: "10", inf: "write", s: "writes", objective: "Write original Telugu text independently.", activity: "Give a topic or picture; ask the child to write without help for 10-15 minutes.", x: ["-", "3-4 connected sentences on a familiar topic", "a 6-8 line paragraph on a familiar topic", "a 10-12 line composition with a beginning and end", "a well-organised short essay or letter on a given topic"] }),
  // ---------------- ENGLISH ----------------
  R({ code: "ENG-LETTER", area: "ENG", name: "Letter and sound recognition", from: "Nursery", to: "2", inf: "recognise", s: "recognises", objective: "Recognise English letters and their sounds.", activity: "Show letters in random order; ask for the name and the sound of each.", x: ["10 capital letters and their sounds", "all 26 letters (capital and small) and sounds", "all letters and common blends/digraphs (sh, ch, th)", "-", "-"] }),
  R({ code: "ENG-COPY", area: "ENG", name: "Letter formation and copy writing", from: "Nursery", to: "2", inf: "write", s: "writes", core: false, objective: "Form English letters correctly on lines.", activity: "Ask the child to copy and then write dictated letters/words on ruled paper.", x: ["5 capital letters, copied", "letters and 5 simple words, copied then dictated", "8 dictated words with correct letter size and spacing", "-", "-"] }),
  R({ code: "ENG-WORD", area: "ENG", name: "Common word recognition", from: "LKG", to: "4", inf: "read", s: "reads", objective: "Read common (sight) words and simple phonic words.", activity: "Show a word list; the child reads each word without sounding out where possible.", x: ["5 three-letter phonic words (cat, sun)", "10 sight words and 10 phonic words", "15 grade-level words including blends and longer forms", "-", "-"] }),
  R({ code: "ENG-SENT-READ", area: "ENG", name: "Simple sentence reading", from: "UKG", to: "5", inf: "read", s: "reads", objective: "Read simple English sentences with understanding.", activity: "Give 3 sentences; the child reads aloud and says what each means.", x: ["2 sentences of 3-4 words", "3 simple sentences of 5-6 words", "3 longer sentences with some new words", "-", "-"] }),
  R({ code: "ENG-PARA-READ", area: "ENG", name: "Paragraph reading", from: "1", to: "10", inf: "read", s: "reads", objective: "Read connected English text fluently.", activity: "Give an unseen passage; note accuracy, pace and expression.", x: ["-", "a 4-5 line passage", "an 8-10 line passage", "a 12-15 line passage", "an unseen 20-line passage of textbook level"] }),
  R({ code: "ENG-COMP", area: "ENG", name: "Reading comprehension", from: "2", to: "10", inf: "answer", s: "answers", objective: "Understand and respond to what has been read.", activity: "After reading, ask 3-5 questions (recall, meaning, inference).", x: ["-", "2 recall questions on a short passage", "3-4 recall and meaning questions", "4-5 questions including inference", "5 questions including inference, vocabulary and author's purpose"] }),
  R({ code: "ENG-SENT-FORM", area: "ENG", name: "Sentence formation", from: "1", to: "10", inf: "form", s: "forms", objective: "Form grammatically correct English sentences.", activity: "Give a picture or 3 words; ask for a spoken then written sentence.", x: ["-", "a simple sentence from a picture or word", "3 sentences using given words with correct tense", "3-4 sentences using varied structures and punctuation", "a set of sentences using given structures (conditionals, voice, reported speech as per grade)"] }),
  R({ code: "ENG-WRITE", area: "ENG", name: "Independent writing", from: "2", to: "10", inf: "write", s: "writes", objective: "Write original English text independently.", activity: "Give a topic or picture; ask the child to write without help.", x: ["-", "3-4 connected sentences", "a 6-8 line paragraph", "a 10-12 line composition (paragraph, letter or story)", "a well-organised essay, letter or report on a given topic"] }),
  // ---------------- HINDI ----------------
  R({ code: "HIN-SCRIPT", area: "HIN", name: "Script and letter recognition", from: "UKG", to: "3", inf: "recognise", s: "recognises", objective: "Recognise Devanagari letters and matras.", activity: "Show swar/vyanjan cards (and matras for higher classes) in random order.", x: ["10 swar and common vyanjan", "all swar, vyanjan and basic matras", "all letters, matras and simple conjuncts", "-", "-"] }),
  R({ code: "HIN-WORD", area: "HIN", name: "Word recognition", from: "1", to: "5", inf: "read", s: "reads", objective: "Read common Hindi words.", activity: "Show a word list; the child reads each word aloud.", x: ["-", "10 two/three-letter words", "15 words with matras and conjuncts", "-", "-"] }),
  R({ code: "HIN-SENT-READ", area: "HIN", name: "Sentence reading", from: "1", to: "6", inf: "read", s: "reads", objective: "Read simple Hindi sentences.", activity: "Give 3 sentences; listen to the child read.", x: ["-", "3 sentences of 3-4 words", "3 longer sentences", "3 sentences with complex words", "-"] }),
  R({ code: "HIN-PARA-READ", area: "HIN", name: "Paragraph reading", from: "3", to: "10", inf: "read", s: "reads", objective: "Read a connected Hindi passage fluently.", activity: "Give an unseen passage; note accuracy, pace and expression.", x: ["-", "-", "a 6-8 line passage", "a 10-12 line passage", "an unseen 15-line passage of textbook level"] }),
  R({ code: "HIN-COMP", area: "HIN", name: "Comprehension", from: "3", to: "10", inf: "answer", s: "answers", objective: "Understand a Hindi passage.", activity: "After reading, ask 3-5 questions.", x: ["-", "-", "3 recall questions", "4 questions including meaning of words", "5 questions including inference"] }),
  R({ code: "HIN-WRITE", area: "HIN", name: "Basic writing", from: "2", to: "10", inf: "write", s: "writes", objective: "Write Hindi words, sentences and short texts correctly.", activity: "Dictate words/sentences, then ask for a short original piece.", x: ["-", "5 dictated words with correct matras", "3 dictated sentences and a 2-sentence description", "a 6-8 line paragraph on a familiar topic", "a letter or short composition with correct grammar"] }),
  // ---------------- MATHEMATICS ----------------
  R({ code: "MAT-NUMREC", area: "MAT", name: "Number recognition", from: "Nursery", to: "2", inf: "recognise", s: "recognises", objective: "Recognise and read numbers.", activity: "Show number cards in random order; ask the child to read each.", x: ["numbers 1-20", "numbers up to 100", "numbers up to 999", "-", "-"] }),
  R({ code: "MAT-COUNT", area: "MAT", name: "Counting", from: "Nursery", to: "3", inf: "count", s: "counts", objective: "Count objects and in sequence, forwards and backwards.", activity: "Ask the child to count real objects, then count in sequence and skip-count.", x: ["up to 20 objects, one-to-one", "forwards and backwards to 100, skip-counting by 2, 5, 10", "skip-counting by 2-10 and sequences up to 1000", "-", "-"] }),
  R({ code: "MAT-PLACE", area: "MAT", name: "Place value", from: "1", to: "6", inf: "use", s: "uses", objective: "Understand ones, tens, hundreds and beyond.", activity: "Ask for the value of each digit and to build numbers with place-value cards.", x: ["-", "tens and ones in 2-digit numbers", "digits in numbers up to 99,999 and expanded form", "digits in numbers up to crores, comparing and ordering", "-"] }),
  R({ code: "MAT-ADD", area: "MAT", name: "Addition", from: "UKG", to: "5", inf: "add", s: "adds", objective: "Add numbers accurately.", activity: "Give 5 addition problems of increasing difficulty to solve unaided.", x: ["single-digit sums up to 10 with objects", "2-digit sums with and without carrying", "3 and 4-digit sums with carrying", "-", "-"] }),
  R({ code: "MAT-SUB", area: "MAT", name: "Subtraction", from: "1", to: "5", inf: "subtract", s: "subtracts", objective: "Subtract numbers accurately.", activity: "Give 5 subtraction problems of increasing difficulty to solve unaided.", x: ["-", "2-digit differences with and without borrowing", "3 and 4-digit differences with borrowing", "-", "-"] }),
  R({ code: "MAT-MUL", area: "MAT", name: "Multiplication", from: "2", to: "8", inf: "multiply", s: "multiplies", objective: "Recall tables and multiply accurately.", activity: "Ask for tables orally, then 5 written multiplication problems.", x: ["-", "tables of 2, 3, 4, 5 and 10", "tables up to 10 and 2-digit by 1-digit products", "multi-digit products and tables up to 20", "-"] }),
  R({ code: "MAT-DIV", area: "MAT", name: "Division", from: "3", to: "8", inf: "divide", s: "divides", objective: "Divide numbers accurately.", activity: "Give 5 division problems of increasing difficulty to solve unaided.", x: ["-", "-", "division by 1-digit numbers, with and without remainder", "division by 2-digit numbers and checking by multiplication", "-"] }),
  R({ code: "MAT-FRAC", area: "MAT", name: "Fractions", from: "3", to: "8", inf: "work with", s: "works with", objective: "Understand and operate on fractions.", activity: "Show diagrams and problems on fractions at the grade level.", x: ["-", "-", "halves, quarters and equivalent fractions with diagrams", "operations on like and unlike fractions and decimals", "-"] }),
  R({ code: "MAT-ALG", area: "MAT", name: "Algebraic thinking", from: "6", to: "10", inf: "solve", s: "solves", objective: "Use letters and equations to represent and solve problems.", activity: "Give 5 problems at grade level.", x: ["-", "-", "-", "simple linear equations and patterns in one variable", "linear equations, polynomials and word problems as per grade"] }),
  R({ code: "MAT-APPL", area: "MAT", name: "Basic arithmetic applications", from: "2", to: "10", inf: "solve", s: "solves", objective: "Apply arithmetic to everyday problems (money, time, measurement).", activity: "Give 3 word problems; observe how the child chooses the operation.", x: ["-", "one-step word problems with money or objects", "two-step word problems with money, time and measurement", "multi-step problems incl. percentage, ratio and unit rate", "multi-step problems incl. interest, profit/loss and data interpretation"] }),
  R({ code: "MAT-REASON", area: "MAT", name: "Mathematical reasoning", from: "4", to: "10", inf: "explain", s: "explains", objective: "Reason and justify a method or answer.", activity: "Ask the child to solve a non-routine problem and explain why the method works.", x: ["-", "-", "patterns and puzzles at grade level with a reason for the answer", "non-routine problems with a justified method", "non-routine problems with a clear step-by-step justification"] }),
  // ---------------- SPOKEN ENGLISH ----------------
  R({ code: "SPK-GREET", area: "SPK", name: "Greetings", from: "Nursery", to: "5", core: false, inf: "use", s: "uses", objective: "Greet and respond appropriately in English.", activity: "Role-play meeting a teacher, a friend and a visitor.", x: ["Good morning/Thank you/Bye in the right situation", "greetings and polite words (please, sorry, excuse me)", "polite greetings and farewells with a short follow-up question", "-", "-"] }),
  R({ code: "SPK-INTRO", area: "SPK", name: "Self-introduction", from: "Nursery", to: "10", inf: "give", s: "gives", objective: "Introduce oneself in English.", activity: "Ask the child to introduce themselves to the assessor as to a new person.", x: ["name and age", "name, age, class and family", "name, family, hobbies and favourite things (4-5 sentences)", "a clear 6-8 sentence introduction with interests and goals", "a confident, structured introduction suitable for an interview"] }),
  R({ code: "SPK-ANSWER", area: "SPK", name: "Answering basic questions", from: "LKG", to: "10", inf: "answer", s: "answers", objective: "Respond to questions in English.", activity: "Ask 5 questions of increasing difficulty (what, who, where, why).", x: ["3 simple questions with a word or phrase", "5 questions (what/who/where) in a short sentence", "5 questions including why/how in full sentences", "5 questions with reasons and examples", "5 questions including opinion with justification"] }),
  R({ code: "SPK-ASK", area: "SPK", name: "Asking questions", from: "UKG", to: "10", inf: "ask", s: "asks", objective: "Ask correctly formed questions in English.", activity: "Ask the child to ask the assessor questions about a picture or topic.", x: ["a simple question using 'what' or 'who'", "2-3 questions (what, where, who)", "3-4 questions with correct word order (why, how, when)", "4-5 questions including follow-up and clarifying questions", "questions that probe, clarify and challenge a statement politely"] }),
  R({ code: "SPK-DESCRIBE", area: "SPK", name: "Describing objects", from: "LKG", to: "10", inf: "describe", s: "describes", objective: "Describe objects, people and pictures.", activity: "Show an object or picture; ask the child to describe it for 30-60 seconds.", x: ["colour and name of an object", "colour, shape, size and use (2-3 sentences)", "an object or picture in 4-5 sentences with details", "a person, place or event in 6-8 sentences", "a detailed description with comparison and opinion"] }),
  R({ code: "SPK-SENTENCE", area: "SPK", name: "Speaking in complete sentences", from: "1", to: "10", inf: "speak", s: "speaks", objective: "Speak in complete, correct sentences.", activity: "Hold a short exchange and note whether answers are complete sentences with correct grammar.", x: ["-", "3-word sentences with a subject and verb", "complete sentences with correct tense", "varied, grammatically correct sentences", "complex sentences with accurate grammar and linking words"] }),
  R({ code: "SPK-CONVERSE", area: "SPK", name: "Everyday conversation", from: "2", to: "10", inf: "hold", s: "holds", objective: "Take part in everyday English conversation.", activity: "Hold a 1-2 minute conversation on a familiar topic (home, school, food).", x: ["-", "a 3-4 turn conversation with prompts", "a 5-6 turn conversation on a familiar topic", "a 2-minute conversation with natural turn-taking", "a 3-minute conversation on a general topic with ease and accuracy"] }),
  R({ code: "SPK-PRESENT", area: "SPK", name: "Short presentations", from: "3", to: "10", inf: "give", s: "gives", objective: "Speak for a short time on a topic.", activity: "Give a topic a day before; ask for a short talk.", x: ["-", "-", "a 1-minute talk with 5-6 sentences", "a 2-minute talk with a beginning, middle and end", "a 3-minute organised presentation with eye contact and voice control"] }),
  R({ code: "SPK-FLUENCY", area: "SPK", name: "Fluency and comprehension", from: "4", to: "10", inf: "follow", s: "follows", objective: "Understand spoken English and speak with fluency.", activity: "Give a short spoken passage or instructions and then hold a discussion.", x: ["-", "-", "2-step spoken instructions and a short spoken passage", "a 1-minute spoken passage and follow-up questions with few pauses", "natural-speed speech and discussion with minimal hesitation"] }),
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function levelTexts(row: Row, x: string): [string, string, string, string] {
  return [
    `Cannot ${row.inf} ${x} independently, even with help.`,
    `${cap(row.s)} part of ${x} correctly, or needs help, prompting or has several errors.`,
    `Independently ${row.s} ${x} correctly in familiar situations.`,
    `Independently ${row.s} ${x} correctly in unfamiliar or more challenging situations, and self-corrects.`,
  ];
}

export interface Competency {
  code: string; area_code: string; name: string; objective: string; instructions: string; criteria: string;
  activity: string; is_core: boolean; sort_order: number;
}
export interface GradeRow { competency_code: string; class_code: string; l1: string; l2: string; l3: string; l4: string; activity: string; rotation_slot: number; }

export function buildLibrary(groups = ROTATION_GROUPS) {
  const competencies: Competency[] = [];
  const grades: GradeRow[] = [];
  const idxByArea: Record<string, number> = {};
  ROWS.forEach((r, i) => {
    const n = (idxByArea[r.area] = (idxByArea[r.area] ?? -1) + 1);
    competencies.push({
      code: r.code, area_code: r.area, name: r.name, objective: r.objective,
      instructions: "Assess one student at a time, individually and without help first. If the student cannot respond, give one prompt and record L2 if the prompt works, L1 if it does not. Do not coach before assessing.",
      criteria: "Record the level whose description fits what the student did independently on the day. Use the grade-specific description shown for the student's class.",
      activity: r.activity, is_core: r.core !== false, sort_order: i + 1,
    });
    for (let ci = classIndex(r.from); ci <= classIndex(r.to); ci++) {
      const cls = CLASSES[ci], x = r.x[bandOf(cls)];
      if (!x || x === "-") continue;
      const [l1, l2, l3, l4] = levelTexts(r, x);
      grades.push({ competency_code: r.code, class_code: cls, l1, l2, l3, l4, activity: `${r.activity} Task for this class: ${x}.`, rotation_slot: n % groups });
    }
  });
  return { areas: AREAS.map((a) => ({ ...a })), competencies, grades };
}
