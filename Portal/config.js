   /* =========================================================================
   config.js — Portal Configuration
   ========================================================================= */
window.PORTAL_CONFIG = {
  // Feature Flags
  FEATURES: {
    TIMETABLE_EXCEL_IMPORT: true, // Enable Excel import wizard (replaces TSV paste)
  },
  GEMINI_API_KEY:
    (typeof atob === "function" ? atob("QVEuQWI4Uk42S19uWFowemJrV1JqUFRvVU16NTVaM1BBb2hlSDlqZmlhYl9TUEkyNndJU0E=") : ""),
  APPS_SCRIPT_URL:
    "https://script.google.com/macros/s/AKfycbwIU_XLq08agLFRFlEXBQN3g1nKIU16ieaEUdk2cG2LNBNn72KLl2o-L05OgETlGNji/exec",
  WEBSITE_URL: "../index.html",
  ADMIN_USER_NAME: "Admin",
  PRINCIPAL_WHATSAPP: "919246932393",
  PERF: true,
  WHATSAPP_APP_ID: "2972537683097915",
  WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: "167093995066179",
  SUPABASE_WA_ONBOARD_BASE: "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/whatsapp-onboarding",
  CLASS_TTL_MS: 30 * 60 * 1000,
  MONTH_TTL_MS: 90 * 1000,

  SCHOOL: {
    name: "Sapthagiri High School E/M",
    city: "Karimnagar",
    phone: "9381118421",
    whatsapp: "919381118421",
    email: "sapthagiri.98@gmail.com",
    address: "Karimnagar"
  },

  SUPABASE_FN_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/student-api",

  SUPABASE_ANON:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRlbm1kb25rYm1jbXFmeGx1bnB5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxODAzMzYsImV4cCI6MjEwMTc1NjMzNn0.afDstbxNeOzkCCdx5GqUdedJAsQYSgZajYQlDoaIDWk",

  SUPABASE_FNS: [
    "validateLogin",
    "getUsers",
    "smBootstrap",
    "smSearchStudents",
    "smGetStudent",
    "smCheckStudentId",
    "smAdmitStudent",
    "smUpdateStudent",
    "smUpdateEnrollment",
    "smDeleteStudent",
    "smPromoteStudents",
    "smPromoteClass",
    "smLeaveStudent",
    "smRejoinStudent",
    "smBulkChangeClass",
    "smAddCustomField",
    "smGetRollNumbers",
    "smSaveRollNumbers",
    "smExportStudents",
    "smImportStudents",
    "smChangeStudentId"
  ],

  SUPABASE_ATT_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/attendance-api",

  SUPABASE_ATT_FNS: [
    "getClasses",
    "getHolidaysForDate",
    "getClassAttendanceSummary",
    "loadStudents",
    "saveAttendance",
    "getMonthlyAttendanceMatrix",
    "saveMonthlyAttendanceMatrix",
    "attMonthlyReport",
    "attAbsentees",
    "addHolidayEntry",
    "getAllHolidays",
    "deleteHolidayRow"
  ],

  SUPABASE_HW_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/homework-api",

  SUPABASE_HW_FNS: [
    "getHomeworkHolidayStatus",
    "getManagementOverview",
    "getAssignmentsByDate",
    "getExistingHomework",
    "enhanceHomeworkText",
    "saveHomework",
    "deleteHomework",
    "globalMarkTeacherLeave"
  ],

  SUPABASE_TT_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/timetable-api",

  SUPABASE_TT_FNS: [
    "ttBootstrap",
    "ttGetGrid",
    "ttSaveGrid",
    "ttCopyDay",
    "ttClearDay",
    "ttBulkUpsert",
    "ttBulkUpsertDryRun",
    "ttGetTeacherSchedule",
    "ttParseSyllabusContents"
  ],

  SUPABASE_USERS_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/users-api",

  SUPABASE_USERS_FNS: [
    "userModuleKeys",
    "usersList",
    "userGet",
    "userCreate",
    "userUpdate",
    "userSetPermissions",
    "userResetPassword",
    "userDeactivate",
    "userReactivate",
    "syncTeacherPhones",
    "getCanonicalTeachers",
    "getUnlinkedTeacherNames",
    "linkTeacherName",
    "unlinkTeacherName"
  ],

  SUPABASE_SA_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/staff-attendance-api",

  SUPABASE_SA_FNS: [
    "getTimesheetData",
    "getManagementMonthlyBulkPayload",
     "clearAttendanceAdjustments",
     "saveAttendanceAdjustment",
    "getTeacherAvailableSalarySlips"
  ],

  /* =========================================================================
     PAYROLL / SALARY MANAGEMENT
     ========================================================================= */

  SUPABASE_PAYROLL_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/payroll-api",

  SUPABASE_PAYROLL_FNS: [
    "payrollStaffList",
    "payrollBootstrap",
    "payrollSaveAssignment",
    "payrollAdjustLeave",
    "payrollSaveRow",
    "payrollMarkPaid",
    "payrollMySalary"
  ],

  SUPABASE_SYL_BASE:
    "https://denmdonkbmcmqfxlunpy.functions.supabase.co/syllabus-api",

  SUPABASE_SYL_FNS: [
    "getTeacherClassSubjects",
    "getSyllabusAndPlansCatalog",
    "saveSpokenChecklist",
    "getSpokenLessonIndex",
    "uploadSpokenAsset",
    "publishSpokenLessons",
    "extractTasksFromDrivePDF",
    "saveTaskProgress",
    "regenerateTeluguForTask",
    "getManagementLessonTasks",
    "getSessionDetailedExplanation",
    "getSyllabusEditorData",
     "saveSyllabusLesson",
     "deleteSyllabusLesson",
     "reorderSyllabusLessons",
    "getManagementTimelineAuditReport",
    "triggerSpokenEnglishSync",
    "getSpokenEnglishSyncStatus",
    "syncSpokenEnglishCatalog"
  ],

  SUPABASE_EXAM_BASE:
    "https://denmdonkbmcmqfxlunpy.functions.supabase.co/exams-api",

  SUPABASE_EXAM_FNS: [
    "getAdminExamSummaryStats",
    "getAdminExamCalendarPayload",
    "getAdminExamsForDate",
    "examGetScheduleFilters",
    "examGetScheduleTable",
    "examBulkSaveSchedule",
    "getExamNamePresets",
    "getAdminSubjectsForGrade",
    "getSyllabusMasterLessons",
    "createAdminExam",
    "updateAdminExam",
    "deleteAdminExam",
    "getAdminExamById",
    "marksGetTeacherExamOptions",
    "marksGetGrid",
    "marksSaveBulk",
    "marksSetLock",
    "marksGetHighSchoolClasses",
    "marksGetAdminExamOptions",
    "marksGetClassGrid",
    "getHolisticBuckets",
    "getHolisticAssignments",
    "getHolisticStudents",
    "saveHolisticMarks",
    "getHolisticLockState",
    "holisticSetLock",
    "runHolisticAutoAttendance",
    "saveHolisticResponsibilityMatrix",
    "saveHolisticHealthData",
    "getTeacherUpcomingExamsSummary",
    "getTeacherExamCalendarPayload",
    "getTeacherAssignedExamsForSyllabus",
    "teacherAddExamSyllabus",
    "progressGetClasses",
    "progressGetBucketList",
    "locksGetMatrix",
    "locksSetBucket",
    "progressGetClassData"
  ],

  SUPABASE_FEE_BASE:
    "https://denmdonkbmcmqfxlunpy.functions.supabase.co/fees-api",

  SUPABASE_FEE_FNS: [
    "feeVerifyPassword",
    "feeAssignStudentOldDue",
    "feeBootstrap",
    "feeGetClasses",
    "feeGetStudents",
    "feeSearchStudents",
    "feeGetStudentFinance",
    "feeGetAccount",
    "feePreviewPayment",
    "feeRecordPayment",
    "feeGetReceipt",
    "feeVoidPayment",
    "feeEditPayment",
    "feeGetStatement",
    "feeGetFeeSheet",
    "feeSaveFeeSheet",
    "feeGetStudentCharges",
    "feeSetStudentCharges",
    "feeSyncStudents",
    "feeDailyCollection",
    "feeCollectionByRange",
    "feeCollectionByType",
    "feeCollectionByClass",
    "feeYearWiseCollection",
    "feeOutstanding",
    "feeReceiptRegister",
    "feeLongPending",
    "feeTotals",
    "feeMigrationReport",
    "feeGetSchoolTotals",
    "feeAddFeeType",
    "feeSetCurrentYear",
    "feeSetMigrationYear",
    "feeSetPassword",
    "feeChangeStudentId",
    "feeGetFullAuditStatement",
    "feeAssignCarryForwardOldDue",
    "feeDuesCallList",
    "feeVoidAllocation"
  ],

  SUPABASE_DASH_BASE:
    "https://denmdonkbmcmqfxlunpy.functions.supabase.co/dashboard-api",

  SUPABASE_DASH_FNS: [
    "getManagementDashboard"
  ],

  SUPABASE_FU_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/followup-api",

  SUPABASE_FU_FNS: [
    "fuWhoAmI", "fuListAssignments", "fuAssignIncharge", "fuRemoveIncharge", "fuInchargeHistory",
    "fuMyClass", "fuLogContact", "fuContactHistory",
    "fuAdminClass", "fuAdminOverview", "fuGetPolicy", "fuSavePolicy",
    "fuSetHold", "fuClearHold", "fuSetOverride", "fuClearOverride",
    "fuProposeRestriction", "fuDecideRestriction", "fuAdminActivity"
  ],

  /* Management Intelligence + Weekly Verification (additive; deploy mi-api before use) */
  SUPABASE_MI_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/mi-api",

  SUPABASE_MI_FNS: [
    "miWhoAmI", "miGetSettings", "miSaveSettings", "miDashboard", "miMyVerifications", "miSubmitVerification",
    "miActions", "miActionHistory", "miSaveAction", "miSetActionStatus", "miListReports", "miSnapshots", "miRunWeek"
  ],

  /* Student Growth Passport (additive; deploy student-growth-api before use) */
  SUPABASE_SG_BASE:
    "https://denmdonkbmcmqfxlunpy.supabase.co/functions/v1/student-growth-api",

  SUPABASE_SG_FNS: [
    "sgWhoAmI", "sgSeedLibrary", "sgGetConfig", "sgSaveConfig", "sgListCompetencies", "sgSetCompetencyActive",
    "sgListAssignments", "sgSetAssignment", "sgSetSingleAssessor", "sgEndAssignment", "sgGenerateTasks",
    "sgMyWork", "sgClassTasks", "sgSaveAssessments", "sgStudentPassport", "sgOverview", "sgSupportList",
    "sgReportData", "sgSaveRemark", "sgLogReports"
  ]
};

/* LOCAL DEV ONLY: on localhost, the not-yet-deployed MI / Student Growth functions use the in-memory dev API
   (run `npx vite-node ../scripts/dev-api.ts` from Portal/). Has no effect on any deployed host. */
(function () {
  var h = location.hostname;
  if (h === "localhost" || h === "127.0.0.1") {
    window.PORTAL_CONFIG.SUPABASE_MI_BASE = "http://localhost:8787/mi-api";
    window.PORTAL_CONFIG.SUPABASE_SG_BASE = "http://localhost:8787/student-growth-api";
  }
})();
