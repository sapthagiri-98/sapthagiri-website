/* =========================================================================
   exam-schedule-import-parser.js — Examination Schedule Excel Parser & Reconciler
   Part of Sapthagiri High School ERP Examination Management.

   Parses Excel schedule sheets (.xlsx, .xls) using SheetJS, normalizes
   examination names (CT 1-8, FA 1-4, SA 1-2, Mid Term), verifies dates & weekdays,
   and reconciles parsed entries against existing database examination records
   into New, Changed, and Unchanged categories.
   ========================================================================= */
(function (root, factory) {
  var instance;
  if (typeof module === 'object' && module.exports) {
    // Node / CommonJS
    try {
      instance = factory(require('xlsx'));
    } catch (e) {
      instance = factory(null);
    }
    module.exports = instance;
  } else {
    instance = factory(root && root.XLSX);
  }
  if (root) {
    root.ExamScheduleImportParser = instance;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ExamScheduleImportParser = instance;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (XLSXModule) {
  "use strict";

  var XLSX = XLSXModule || (typeof window !== 'undefined' && window.XLSX ? window.XLSX : (typeof globalThis !== 'undefined' && globalThis.XLSX ? globalThis.XLSX : null));

  // Load SheetJS dynamically in browser if not already available
  function loadSheetJS() {
    return new Promise(function (resolve, reject) {
      if (typeof window !== 'undefined' && window.XLSX) {
        XLSX = window.XLSX;
        resolve(XLSX);
        return;
      }
      if (XLSX) {
        resolve(XLSX);
        return;
      }
      if (typeof document === 'undefined') {
        reject(new Error("SheetJS is not loaded in this environment"));
        return;
      }

      var scriptLocal = document.createElement('script');
      scriptLocal.src = 'xlsx.full.min.js';
      scriptLocal.onload = function () {
        XLSX = window.XLSX;
        resolve(XLSX);
      };
      scriptLocal.onerror = function () {
        var scriptCdn = document.createElement('script');
        scriptCdn.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
        scriptCdn.onload = function () {
          XLSX = window.XLSX;
          resolve(XLSX);
        };
        scriptCdn.onerror = function () {
          reject(new Error('Failed to load SheetJS library'));
        };
        document.head.appendChild(scriptCdn);
      };
      document.head.appendChild(scriptLocal);
    });
  }

  // --- Examination Name Normalization (CT 1-8, FA 1-4, SA 1-2, Mid Term) ---
  function normalizeExamName(raw) {
    if (!raw) return null;
    var s = String(raw).trim()
      .replace(/\s+/g, ' ')
      .replace(/[–—]/g, '-');

    if (!s) return null;

    // Class Tests: 1 to 8
    // Matches: "CT 1", "CT1", "C.T. 1", "C.T.1", "CT-1", "Class Test 1", "Class Test-1"
    var ctMatch = s.match(/^(?:c\.?\s*t\.?|class\s*test)[\s-]*([1-8])\b/i);
    if (ctMatch) {
      return "Class Test " + ctMatch[1];
    }

    // Formative Assessments: 1 to 4
    // Matches: "FA 1", "FA1", "F.A. 1", "F.A.1", "FA-1", "Formative Assessment 1", "Formative Assessment-1"
    var faMatch = s.match(/^(?:f\.?\s*a\.?|formative(?:\s*assessment)?)[\s-]*([1-4])\b/i);
    if (faMatch) {
      return "Formative Assessment " + faMatch[1];
    }

    // Summative Assessments: 1 to 2
    // Matches: "SA 1", "SA1", "S.A. 1", "S.A.1", "SA-1", "Summative Assessment 1", "Summative Assessment-1"
    var saMatch = s.match(/^(?:s\.?\s*a\.?|summative(?:\s*assessment)?)[\s-]*([1-2])\b/i);
    if (saMatch) {
      return "Summative Assessment " + saMatch[1];
    }

    // Mid Term examination (high school, usually classes 6-9). Optional number: "Mid Term", "Midterm Exam", "Mid-Term Examination", "MTE", "Mid Term 2".
    // Canonical: "Mid Term Examination" (+ " N" when a number is given). Free-standing extra words (e.g. "Midterm Surprise Exam") are NOT accepted.
    var mtMatch = s.match(/^(?:mid[\s.\-]*term|m\.?\s*t\.?\s*e?\.?)(?:[\s.\-]*(?:exams?|examinations?|tests?|assessments?))?(?:[\s.\-]*([1-3]))?$/i);
    if (mtMatch) {
      return "Mid Term Examination" + (mtMatch[1] ? " " + mtMatch[1] : "");
    }

    return null; // Not recognized
  }

  // Map canonical or raw exam name back to assessment bucket
  function examNameToBucket(examName) {
    if (!examName) return "";
    var en = String(examName).trim();
    if (/(?:class\s*test|ct)[\s-]*[12]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*1\b/i.test(en)) return "FA-1";
    if (/(?:class\s*test|ct)[\s-]*[34]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*2\b/i.test(en)) return "FA-2";
    if (/(?:summative\s*assessment|sa)[\s-]*1\b/i.test(en)) return "SA-1";
    if (/(?:class\s*test|ct)[\s-]*[56]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*3\b/i.test(en)) return "FA-3";
    if (/(?:class\s*test|ct)[\s-]*[78]\b/i.test(en) || /(?:formative\s*assessment|fa)[\s-]*4\b/i.test(en)) return "FA-4";
    if (/(?:summative\s*assessment|sa)[\s-]*2\b/i.test(en)) return "SA-2";
    if (/^mid[\s.\-]*term/i.test(en)) return "MT";   // Mid Term has its own lock column (no FA/SA marks structure)
    return "";
  }

  // --- Subject Normalization ---
  function normalizeSubject(raw) {
    if (!raw) return "";
    var s = String(raw).trim()
      .replace(/\s+/g, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ''); // Strip emojis

    var lower = s.toLowerCase();

    // Telugu
    if (/^(తెలుగు|telugu|tel)$/i.test(lower)) return "Telugu";

    // Hindi
    if (/^(हिंदी|हिन्दी|hindi|hin)$/i.test(lower)) return "Hindi";

    // English
    if (/^(english|eng)$/i.test(lower)) return "English";

    // Mathematics (canonical DB subject is "Maths")
    if (/^(mathematics|maths|math)$/i.test(lower)) return "Maths";
    if (/^maths[- ]?1$/i.test(lower)) return "Maths-1";
    if (/^maths[- ]?2$/i.test(lower)) return "Maths-2";

    // Science components
    if (/^(physics|phy)$/i.test(lower)) return "Physics";
    if (/^(biology|bio)$/i.test(lower)) return "Biology";
    if (/^(science|gen(?:eral)?[\s.]*science|gen[\s.]*sci)$/i.test(lower)) return "Science";

    // Social (canonical DB subject is "Social")
    if (/^(social[\s-]*studies|social[\s-]*science|social|soc)$/i.test(lower)) return "Social";

    // Nursery to Class 5 subjects (canonical DB spellings: EVS, GK, CS, Colouring, Problem Solving)
    var plain = lower.replace(/\./g, '').replace(/\s+/g, ' ').trim();
    if (/^(evs|e v s|env(?:ironmental)?[\s-]*(?:studies|science|sci))$/.test(plain)) return "EVS";
    if (/^(gk|g k|general[\s-]*knowledge)$/.test(plain)) return "GK";
    if (/^(cs|c s|computers?|computers?[\s-]*(?:science|sci|studies|education))$/.test(plain)) return "CS";
    if (/^(colou?ring|colou?rs?)$/.test(plain)) return "Colouring";
    if (/^(problem[\s-]*solving|ps|p s)$/.test(plain)) return "Problem Solving";

    // Cleaned casing for any other recognized subject
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // --- Nursery to Class 5 ---
  // These classes write only FA 1-4 and SA 1-2 (marks entered directly, no class tests or averaging).
  var PRIMARY_SUBJECTS = ["Telugu", "Hindi", "English", "Maths", "EVS", "GK", "CS", "Colouring", "Problem Solving"];
  function isPrimaryClass(cls) {
    return /^(Nursery|LKG|UKG|Grade [1-5])$/.test(normalizeClass(cls));
  }
  function isPrimaryExam(examName) {
    return /^(Formative Assessment [1-4]|Summative Assessment [12])$/.test(examName || "");
  }
  // One paper written as "GK & CS" is two exams in the portal: both get the date. Only when every part is a known subject.
  function splitPrimarySubjects(raw) {
    var parts = String(raw == null ? "" : raw).split(/\s*(?:&|\+|\/|,|\band\b)\s*/i).filter(Boolean).map(normalizeSubject);
    return parts.length > 1 && parts.every(function (p) { return PRIMARY_SUBJECTS.indexOf(p) !== -1; }) ? parts : null;
  }

  // --- Class / Grade Normalization ---
  function normalizeClass(raw) {
    if (!raw) return "";
    var s = String(raw).trim().replace(/\s+/g, ' ');
    var m = s.match(/(?:grade|class)?[- ]?(\d+)(?:st|nd|rd|th)?/i);
    if (m) {
      return "Grade " + m[1];
    }
    if (/^(nursery|pre[- ]?kg|prekg)$/i.test(s)) return "Nursery";
    if (/^lkg$/i.test(s)) return "LKG";
    if (/^ukg$/i.test(s)) return "UKG";
    return s;
  }

  // Identify class directly from Excel sheet name (e.g. "6", "7", "8", "9", "10")
  function classFromSheetName(sheetName) {
    if (!sheetName) return null;
    var s = String(sheetName).trim();

    // Bare digit "6", "7", "8", "9", "10"
    if (/^([6-9]|10)$/.test(s)) {
      return "Grade " + s;
    }
    // "Grade 6", "Class 6", "Grade-6", "Class-6", "6th", etc.
    var mHigh = s.match(/^(?:grade|class)?[- ]?([6-9]|10)(?:st|nd|rd|th)?$/i);
    if (mHigh) {
      return "Grade " + mHigh[1];
    }

    // Lower grades 1 to 5 if present
    if (/^[1-5]$/.test(s)) return "Grade " + s;
    var mPrim = s.match(/^(?:grade|class)?[- ]?([1-5])(?:st|nd|rd|th)?$/i);
    if (mPrim) return "Grade " + mPrim[1];

    // Pre-primary: "Nursery", "NUR", "L.K.G", "LKG Class", "U K G"
    var bare = s.toLowerCase().replace(/\b(class|grade|std|schedule)\b/g, '').replace(/[\s.\-_]/g, '');
    if (/^(nursery|nur|nurs|prekg)$/.test(bare)) return "Nursery";
    if (bare === "lkg") return "LKG";
    if (bare === "ukg") return "UKG";

    // Other ways of writing the number: "Class - 1", "1st Class", "Std 4", "Class III"
    var num = bare.match(/^(\d{1,2})(?:st|nd|rd|th)?$/);
    if (num && +num[1] >= 1 && +num[1] <= 10) return "Grade " + (+num[1]);
    var roman = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"].indexOf(bare);
    if (roman !== -1) return "Grade " + (roman + 1);

    return null; // Unrecognized
  }

  // Numeric grade number (e.g. "Grade 8" -> 8, "8" -> 8)
  function gradeNumber(raw) {
    var s = String(raw || "").trim();
    var m = s.match(/\b(\d+)\b/);
    return m ? parseInt(m[1], 10) : null;
  }

  // --- Date & Weekday Parsing ---
  var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function parseExcelDate(val) {
    if (val == null || val === "") {
      return { dateStr: "", dayName: "", isValid: false, error: "Missing date" };
    }

    var year, month, day;

    // 1. JS Date instance
    if (val instanceof Date) {
      year = val.getFullYear();
      month = val.getMonth() + 1;
      day = val.getDate();
    }
    // 2. Excel numeric date serial
    else if (typeof val === 'number' || (!isNaN(Number(val)) && !String(val).includes('-') && !String(val).includes('/') && !String(val).includes('.'))) {
      var serial = Number(val);
      if (serial < 1) {
        return { dateStr: "", dayName: "", isValid: false, error: "Invalid date serial" };
      }
      // Excel 1900 date system leap year bug offset
      var utcDays = Math.floor(serial - 25569);
      var utcValue = utcDays * 86400;
      var dateObj = new Date(utcValue * 1000);
      year = dateObj.getUTCFullYear();
      month = dateObj.getUTCMonth() + 1;
      day = dateObj.getUTCDate();
    }
    // 3. String representation
    else {
      var s = String(val).trim().replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1');
      // Two-digit years are day-month-year here ("07.01.27"); the browser would read them as month-day.
      s = s.replace(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/, '$1-$2-20$3');
      var isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
      var dmyMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);

      if (isoMatch) {
        year = parseInt(isoMatch[1], 10);
        month = parseInt(isoMatch[2], 10);
        day = parseInt(isoMatch[3], 10);
      } else if (dmyMatch) {
        day = parseInt(dmyMatch[1], 10);
        month = parseInt(dmyMatch[2], 10);
        year = parseInt(dmyMatch[3], 10);
      } else {
        var parsed = new Date(s);
        if (!isNaN(parsed.getTime())) {
          year = parsed.getFullYear();
          month = parsed.getMonth() + 1;
          day = parsed.getDate();
        } else {
          return { dateStr: s, dayName: "", isValid: false, error: "Unrecognized date format: " + s };
        }
      }
    }

    // Format ISO string YYYY-MM-DD
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var dateStr = year + '-' + pad(month) + '-' + pad(day);

    // Verify calendar validity
    var checkDate = new Date(year, month - 1, day);
    if (checkDate.getFullYear() !== year || checkDate.getMonth() !== (month - 1) || checkDate.getDate() !== day) {
      return { dateStr: dateStr, dayName: "", isValid: false, error: "Invalid calendar date: " + dateStr };
    }

    var dayName = WEEKDAYS[checkDate.getDay()];
    return { dateStr: dateStr, dayName: dayName, isValid: true };
  }

  // Validate that provided weekday string matches the date
  function validateWeekday(dateStr, dayStr) {
    if (!dateStr) return { match: true, expected: "", actual: dayStr || "" };
    var p = parseExcelDate(dateStr);
    if (!p.isValid) return { match: false, expected: "", actual: dayStr || "", error: p.error };

    var expected = p.dayName;
    var actual = String(dayStr || "").trim();
    if (!actual) {
      return { match: true, expected: expected, actual: expected, autoFilled: true };
    }

    var isMatch = expected.toLowerCase().startsWith(actual.toLowerCase().slice(0, 3));
    return {
      match: isMatch,
      expected: expected,
      actual: actual,
      error: !isMatch ? ("Day mismatch: sheet says " + actual + ", but " + dateStr + " is " + expected) : null
    };
  }

  // --- Sheet Header Detection ---
  // Expected headers: Exam Name, Maximum Marks, Date, Day, Subject (and optional Class)
  function scanHeaderRow(sheet, r, decoded) {
    var rowHeaders = {};
    var foundCount = 0;
    for (var c = decoded.s.c; c <= decoded.e.c; c++) {
      var cellAddr = XLSX.utils.encode_cell({ r: r, c: c });
      var cell = sheet[cellAddr];
      if (!cell || cell.v == null) continue;

      var text = String(cell.w || cell.v).trim().toLowerCase();

      // Match Column Types
      if (rowHeaders.exam == null && /^(exam(?:\s*name)?|examination|assessment|test)$/i.test(text)) {
        rowHeaders.exam = c; foundCount++;
      } else if (rowHeaders.marks == null && /^(max(?:imum)?[\s_]*marks?|marks?|m\.?m\.?|max)$/i.test(text)) {
        rowHeaders.marks = c; foundCount++;
      } else if (rowHeaders.date == null && /^(exam[\s_]*date|date)$/i.test(text)) {
        rowHeaders.date = c; foundCount++;
      } else if (rowHeaders.day == null && /^(day|weekday)$/i.test(text)) {
        rowHeaders.day = c; foundCount++;
      } else if (rowHeaders.subject == null && /^(subject|paper|sub)$/i.test(text)) {
        rowHeaders.subject = c; foundCount++;
      } else if (rowHeaders.classCol == null && /^(class|grade|standard)$/i.test(text)) {
        rowHeaders.classCol = c;
      }
    }
    return { rowHeaders: rowHeaders, foundCount: foundCount };
  }

  function columnsFromHeaders(rowHeaders) {
    // A sheet without a marks column must not read another column (e.g. Date) as marks.
    var marksTaken = ["exam", "date", "day", "subject", "classCol"].some(function (k) { return rowHeaders[k] === 1; });
    return {
      exam: rowHeaders.exam != null ? rowHeaders.exam : 0,
      marks: rowHeaders.marks != null ? rowHeaders.marks : (marksTaken ? null : 1),
      date: rowHeaders.date != null ? rowHeaders.date : 2,
      day: rowHeaders.day != null ? rowHeaders.day : 3,
      subject: rowHeaders.subject != null ? rowHeaders.subject : 4,
      classCol: rowHeaders.classCol != null ? rowHeaders.classCol : null
    };
  }

  function detectHeaders(sheet, maxScanRows) {
    if (!sheet) return null;
    var ref = sheet['!ref'] || 'A1:A1';
    var decoded = XLSX.utils.decode_range(ref);
    var scanLimit = Math.min(decoded.e.r, maxScanRows || 10);

    for (var r = decoded.s.r; r <= scanLimit; r++) {
      var sc = scanHeaderRow(sheet, r, decoded);
      // If at least 3 of the 5 primary headers are found, this is the header row
      if (sc.foundCount >= 3) {
        return { headerRow: r, columns: columnsFromHeaders(sc.rowHeaders) };
      }
    }

    // Fallback: Row index 2 (Row 3 in 1-based Excel index) with standard A-E columns
    return {
      headerRow: 2,
      columns: { exam: 0, marks: 1, date: 2, day: 3, subject: 4, classCol: null }
    };
  }

  // --- Parse Sheet Records ---
  function parseScheduleSheet(sheet, options) {
    options = options || {};
    var sheetName = options.sheetName || "";
    var defaultClass = normalizeClass(options.defaultClass || sheetName);

    var headerInfo = detectHeaders(sheet, 10);
    var ref = sheet['!ref'] || 'A1:A1';
    var decoded = XLSX.utils.decode_range(ref);
    var startRow = headerInfo.headerRow + 1;

    var records = [];
    var warnings = [];

    var primary = isPrimaryClass(defaultClass);
    // Cells merged downwards (one exam name or date for several subjects) hold their value only in the top cell.
    var downMerges = (sheet['!merges'] || []).filter(function (m) { return m.s.c === m.e.c && m.e.r > m.s.r; });

    var activeColumns = headerInfo.columns;
    for (var r = startRow; r <= decoded.e.r; r++) {
      // A second header line further down (e.g. a Mid Term block under the class tests): switch to its column layout and skip it.
      var hdr = scanHeaderRow(sheet, r, decoded);
      if (hdr.foundCount >= 3) { activeColumns = columnsFromHeaders(hdr.rowHeaders); continue; }
      var getVal = function (colIdx) {
        if (colIdx == null) return null;
        var top = r;
        downMerges.forEach(function (m) { if (m.s.c === colIdx && r > m.s.r && r <= m.e.r) top = m.s.r; });
        var addr = XLSX.utils.encode_cell({ r: top, c: colIdx });
        var cell = sheet[addr];
        if (!cell) return null;
        return cell.v != null ? cell.v : cell.w;
      };

      var rawExam = getVal(activeColumns.exam);
      var rawMarks = getVal(activeColumns.marks);
      var rawDate = getVal(activeColumns.date);
      var rawDay = getVal(activeColumns.day);
      var rawSubj = getVal(activeColumns.subject);
      var rawClass = activeColumns.classCol != null ? getVal(activeColumns.classCol) : null;

      // Skip empty row
      var blank = function (v) { return v == null || String(v).trim() === ""; };
      if (blank(rawExam) && blank(rawMarks) && blank(rawDate) && blank(rawSubj)) {
        continue;
      }

      var rowNum = r + 1; // 1-based line number for user messages
      var errors = [];

      // 1. Exam Name
      var normExam = normalizeExamName(rawExam);
      if (!normExam) {
        errors.push("Row " + rowNum + ": Unrecognized exam name '" + (rawExam || '') + "'. Supported: " + (primary ? "FA 1-4 and SA 1-2." : "CT 1-8, FA 1-4, SA 1-2, Mid Term."));
      } else if (primary && !isPrimaryExam(normExam)) {
        errors.push("Row " + rowNum + ": " + normExam + " is not used for Nursery to Class 5 (only FA 1-4 and SA 1-2).");
      }

      // 2. Marks
      var marksNum = rawMarks != null && String(rawMarks).trim() !== "" ? Number(String(rawMarks).trim()) : null;
      if (primary) {
        // The portal's own marks are kept for exams already there, so blank marks are fine here.
        if (isNaN(marksNum) || marksNum <= 0) marksNum = null;
      } else if (marksNum == null || isNaN(marksNum) || marksNum <= 0) {
        errors.push("Row " + rowNum + ": Invalid maximum marks '" + (rawMarks || '') + "'. Must be a positive number.");
      }

      // 3. Date & Day
      var parsedDate = parseExcelDate(rawDate);
      var dateStr = "";
      var dayStr = String(rawDay || "").trim();

      if (!parsedDate.isValid) {
        errors.push("Row " + rowNum + ": " + parsedDate.error);
      } else {
        dateStr = parsedDate.dateStr;
        var dayCheck = validateWeekday(dateStr, dayStr);
        var dayWarning = "";
        if (!dayCheck.match) {
          dayWarning = dayCheck.error;
          warnings.push("Row " + rowNum + ": " + dayCheck.error);
        }
        dayStr = dayCheck.expected || dayStr;
      }

      // 4. Subject
      var normSubj = normalizeSubject(rawSubj);
      if (!normSubj) {
        errors.push("Row " + rowNum + ": Missing or unrecognized subject '" + (rawSubj || '') + "'.");
      }

      // 5. Class / Grade
      var normCls = normalizeClass(rawClass) || defaultClass;
      if (!normCls) {
        errors.push("Row " + rowNum + ": Class/Grade not specified in row or sheet name.");
      }

      var record = {
        rowNum: rowNum,
        rawExam: rawExam,
        examName: normExam || String(rawExam || ""),
        bucket: examNameToBucket(normExam),
        marks: marksNum != null ? marksNum : (primary ? "" : String(rawMarks || "")),
        date: dateStr,
        day: dayStr,
        rawSubject: rawSubj,
        subject: normSubj,
        grade: normCls,
        isValid: errors.length === 0,
        errors: errors,
        dayWarning: dayWarning || "",
        warnings: warnings
      };

      var papers = primary ? splitPrimarySubjects(rawSubj) : null;
      if (papers) {
        papers.forEach(function (sub) {
          var one = {};
          Object.keys(record).forEach(function (k) { one[k] = record[k]; });
          one.subject = sub;
          one.marks = ""; // the sheet's marks are for the whole paper
          records.push(one);
        });
      } else {
        records.push(record);
      }
    }

    return {
      sheetName: sheetName,
      headerRow: headerInfo.headerRow + 1,
      records: records,
      warnings: warnings
    };
  }

  // --- Parse Entire Workbook ---
  function parseScheduleWorkbook(workbook, options) {
    if (!workbook || !workbook.Sheets) {
      throw new Error("Invalid Excel workbook object");
    }

    var sheetNames = workbook.SheetNames || [];
    var allRecords = [];
    var allWarnings = [];
    var classSheetsFound = [];
    var unrecognizedSheets = [];
    var emptyClassSheets = [];

    sheetNames.forEach(function (name) {
      var s = String(name).trim();
      var cls = classFromSheetName(s);

      if (!cls) {
        // Check if it's an ignorable default scratch/blank sheet
        var lower = s.toLowerCase();
        var isScratch = /^(sheet\d*|temp|scratch|test|readme|instructions|summary|notes)$/i.test(lower);
        if (!isScratch) {
          unrecognizedSheets.push({
            sheetName: s,
            error: "Sheet '" + s + "' does not match any recognized class (expected: Nursery, LKG, UKG, 1 to 10)."
          });
        }
        return;
      }

      var sheet = workbook.Sheets[name];
      var res = parseScheduleSheet(sheet, { sheetName: s, defaultClass: cls });

      if (res && res.records && res.records.length > 0) {
        // Enforce that every examination record in this sheet belongs to this class
        res.records.forEach(function (rec) {
          rec.grade = cls;
          rec.sheetName = s;
        });
        classSheetsFound.push({
          sheetName: s,
          className: cls,
          count: res.records.length
        });
        allRecords = allRecords.concat(res.records);
        allWarnings = allWarnings.concat(res.warnings || []);
      } else {
        emptyClassSheets.push(s);
      }
    });

    return {
      totalParsed: allRecords.length,
      records: allRecords,
      classSheetsFound: classSheetsFound,
      unrecognizedSheets: unrecognizedSheets,
      emptyClassSheets: emptyClassSheets,
      warnings: allWarnings
    };
  }

  // --- Intelligent 3-Way Reconciliation with Database Schedule ---
  function reconcileSchedule(parsedRecords, existingDbRows) {
    existingDbRows = existingDbRows || [];

    // Index existing DB rows by class | examName | subject
    var dbMap = {};
    var classSubjects = {}; // subjects each class already has exams in
    existingDbRows.forEach(function (row) {
      var cls = normalizeClass(row.gradeLabel || row.grade);
      var en = normalizeExamName(row.examName) || String(row.examName || "").trim();
      var sub = normalizeSubject(row.subject);
      var key = (cls + "|" + en + "|" + sub).toLowerCase();

      // Store by normalized key
      dbMap[key] = row;
      (classSubjects[cls] = classSubjects[cls] || {})[sub.toLowerCase()] = true;
    });

    var newRecords = [];
    var changedRecords = [];
    var unchangedRecords = [];
    var invalidRecords = [];
    var seenPrimary = {};

    parsedRecords.forEach(function (rec) {
      if (!rec.isValid) {
        invalidRecords.push(rec);
        return;
      }

      var cls = normalizeClass(rec.grade);
      var en = normalizeExamName(rec.examName) || rec.examName;
      var sub = normalizeSubject(rec.subject);
      var key = (cls + "|" + en + "|" + sub).toLowerCase();

      var existing = dbMap[key];

      if (isPrimaryClass(cls)) {
        var refuse = function (why) {
          rec.isValid = false;
          rec.errors = (rec.errors || []).concat("Row " + rec.rowNum + ": " + why);
          invalidRecords.push(rec);
        };
        var label = en + " · " + sub;
        // The same exam written twice: harmless with the same date, otherwise nobody can tell which date is right.
        if (seenPrimary[key]) {
          if (seenPrimary[key] !== rec.date) refuse(label + " is already in this sheet with another date (" + seenPrimary[key] + "). The first one is used.");
          else refuse(label + " is repeated with the same date.");
          return;
        }
        seenPrimary[key] = rec.date;

        if (existing) {
          // Exam already in the portal: only its date is set. Marks and syllabus stay exactly as they are.
          var oldDate = String(existing.date || "").trim();
          var out = { rowId: existing.rowId, existing: existing, record: rec, dateOnly: true };
          if (oldDate !== rec.date) {
            out.type = "CHANGED";
            out.diffs = [{ field: "Date", existingValue: oldDate || "Unscheduled", uploadedValue: rec.date }];
            changedRecords.push(out);
          } else {
            out.type = "UNCHANGED";
            unchangedRecords.push(out);
          }
          return;
        }
        if (rec.marks === "" || rec.marks == null) {
          refuse(label + " is not in the portal yet, so it needs maximum marks to be added.");
          return;
        }
        newRecords.push({
          type: "NEW",
          record: rec,
          unsure: !!classSubjects[cls] && !classSubjects[cls][sub.toLowerCase()]
        });
        return;
      }

      if (!existing) {
        // 1. New Examination
        newRecords.push({
          type: "NEW",
          record: rec
        });
      } else {
        // Compare fields: Date and Maximum Marks
        var existingDate = String(existing.date || "").trim();
        var uploadedDate = String(rec.date || "").trim();

        var existingMarks = existing.marks != null && String(existing.marks).trim() !== "" ? Number(existing.marks) : null;
        var uploadedMarks = rec.marks != null && String(rec.marks).trim() !== "" ? Number(rec.marks) : null;

        var diffs = [];

        if (existingDate !== uploadedDate) {
          diffs.push({
            field: "Date",
            existingValue: existingDate || "Unscheduled",
            uploadedValue: uploadedDate || "Unscheduled"
          });
        }

        if (existingMarks !== uploadedMarks && (existingMarks != null || uploadedMarks != null)) {
          diffs.push({
            field: "Maximum Marks",
            existingValue: existingMarks != null ? existingMarks : "-",
            uploadedValue: uploadedMarks != null ? uploadedMarks : "-"
          });
        }

        if (diffs.length > 0) {
          // 2. Existing Examination — Changes Detected
          changedRecords.push({
            type: "CHANGED",
            rowId: existing.rowId,
            existing: existing,
            record: rec,
            diffs: diffs
          });
        } else {
          // 3. Unchanged Examination — Already Exists
          unchangedRecords.push({
            type: "UNCHANGED",
            rowId: existing.rowId,
            existing: existing,
            record: rec
          });
        }
      }
    });

    // Group records by class (e.g. Grade 6, Grade 7, Grade 8, Grade 9, Grade 10)
    var byClass = {};
    var getGradeGroup = function (grade) {
      var g = normalizeClass(grade) || "Unassigned";
      if (!byClass[g]) {
        byClass[g] = {
          className: g,
          newRecords: [],
          changedRecords: [],
          unchangedRecords: [],
          invalidRecords: [],
          total: 0
        };
      }
      return byClass[g];
    };

    newRecords.forEach(function (item) {
      var grp = getGradeGroup(item.record.grade);
      grp.newRecords.push(item);
      grp.total++;
    });

    changedRecords.forEach(function (item) {
      var grp = getGradeGroup(item.record.grade);
      grp.changedRecords.push(item);
      grp.total++;
    });

    unchangedRecords.forEach(function (item) {
      var grp = getGradeGroup(item.record.grade);
      grp.unchangedRecords.push(item);
      grp.total++;
    });

    invalidRecords.forEach(function (rec) {
      var grp = getGradeGroup(rec.grade);
      grp.invalidRecords.push(rec);
      grp.total++;
    });

    return {
      summary: {
        total: parsedRecords.length,
        newCount: newRecords.length,
        changedCount: changedRecords.length,
        unchangedCount: unchangedRecords.length,
        invalidCount: invalidRecords.length
      },
      byClass: byClass,
      newRecords: newRecords,
      changedRecords: changedRecords,
      unchangedRecords: unchangedRecords,
      invalidRecords: invalidRecords
    };
  }

  return {
    loadSheetJS: loadSheetJS,
    normalizeExamName: normalizeExamName,
    examNameToBucket: examNameToBucket,
    normalizeSubject: normalizeSubject,
    normalizeClass: normalizeClass,
    isPrimaryClass: isPrimaryClass,
    classFromSheetName: classFromSheetName,
    gradeNumber: gradeNumber,
    parseExcelDate: parseExcelDate,
    validateWeekday: validateWeekday,
    detectHeaders: detectHeaders,
    parseScheduleSheet: parseScheduleSheet,
    parseScheduleWorkbook: parseScheduleWorkbook,
    reconcileSchedule: reconcileSchedule
  };
});
