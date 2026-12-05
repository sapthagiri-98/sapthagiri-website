// QA only: build SG annual PDFs / ZIP from the real (local QA) function output and check basic properties.
import fs from "node:fs"; import { createRequire } from "node:module"; import { call, mgmt } from "./lib.mjs";
const req = createRequire("/home/user/sapthagiri-website/Portal/package.json"); globalThis.require = req;
const { PDFDocument } = req("pdf-lib"); await import("/home/user/sapthagiri-website/Portal/sg-annual-pdf.js"); const SG = globalThis.SGPdf;
const out = new URL("./out/files/", import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const res = {};
for (const cls of ["4", "Nursery", "7"]) {
  const r = await call("sg", "sgReportData", [cls, ""], mgmt()); if (!r.ok) { console.log(cls, "ERR", r.error); continue; }
  const d = r.data; const s = d.students[0];
  const pdf = await SG.studentPdf(d, s); const doc = await PDFDocument.load(pdf);
  fs.writeFileSync(out + `sg-student-${cls}.pdf`, pdf);
  const sum = await SG.classSummaryPdf(d); fs.writeFileSync(out + `sg-summary-${cls}.pdf`, sum);
  const z = await SG.classZip(d); fs.writeFileSync(out + `sg-class-${cls}.zip`, Buffer.from(await z.blob.arrayBuffer()));
  res[cls] = { students: d.students.length, pages: doc.getPageCount(), zipCount: z.count };
}
console.log(JSON.stringify(res));
