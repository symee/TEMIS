/* A-2: canonical HTML escape helpers (shared). Page scripts may keep
   local aliases (esc / esc_) that should match this behavior. */
function escHtml(text) {
  if (text == null) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function escAttr(text) {
  if (text == null) return "";
  return escHtml(text).replace(/`/g, "&#96;");
}
if (typeof window !== "undefined") {
  window.escHtml = window.escHtml || escHtml;
  window.escAttr = window.escAttr || escAttr;
}

/* =================================================================
   TEMIS — Shared client kernel (temis-shared.js)
   See CHANGELOG.md §2 ADR-1 and §3 for why this file exists.

   Included by both index.html and template-designer.html so the
   designer reads/writes the exact same on-device database as the
   main app — same-origin IndexedDB is already shared, so this is
   all that's needed, no iframe/postMessage plumbing.

   This file intentionally owns ONLY the bare minimum both pages
   need to agree on: the storage engine, a read-only session view,
   template-scoped DB access, and audit logging for template
   actions. It does NOT own the sync queue, full permission model,
   or seed data — those stay in index.html, which remains the
   single source of truth for the overall DB shape. (Integration
   Step 1 folded the older index-2.html fork into index.html; Step 5
   updated this file's own doc comments to match — see
   INTEGRATION-CHANGELOG.md.)
   ================================================================= */
"use strict";

/* ---------------- Storage — authoritative shared bindings ----------------
   index.html and template-designer.html load this classic script before
   their own application scripts. These are the only authoritative storage
   bindings. `var` is intentional: should a host accidentally request this
   classic shared script twice, a second load does not become a parse-time
   blocker. index.html must only reference these existing bindings. */
var TEMIS_DB_KEY = window.TEMIS_DB_KEY || "temis.db";
var TEMIS_IDB_NAME = window.TEMIS_IDB_NAME || "temis-offline-store";
var TEMIS_IDB_VERSION = window.TEMIS_IDB_VERSION || 1;

function openTemisIDB(){
  if (!window.indexedDB) return Promise.resolve(null);
  return new Promise((resolve)=>{
    const req = indexedDB.open(TEMIS_IDB_NAME, TEMIS_IDB_VERSION);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv"); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
async function idbPut(key, value){
  const db = await openTemisIDB(); if (!db) return false;
  return new Promise(resolve=>{ const tx=db.transaction("kv","readwrite"); tx.objectStore("kv").put(value,key); tx.oncomplete=()=>resolve(true); tx.onerror=()=>resolve(false); });
}
async function idbGet(key){
  const db = await openTemisIDB(); if (!db) return null;
  return new Promise(resolve=>{ const tx=db.transaction("kv","readonly"); const req=tx.objectStore("kv").get(key); req.onsuccess=()=>resolve(req.result||null); req.onerror=()=>resolve(null); });
}

/* ---------------- Session (read-only here) ----------------
   The designer never logs anyone in — it only ever runs after TEMIS
   has already established a session in this browser, so it just
   reads what TEMIS wrote. SESSION_IDLE_MS must track index-2.html's
   own idle window or a "still logged in" check here could disagree
   with the main app. */
function getStoredSession(){
  try { return JSON.parse(sessionStorage.getItem("temis.session") || localStorage.getItem("temis.session") || "null"); }
  catch(e){ return null; }
}
// FIX (2026-07-25, verification pass): index-2.html's own SESSION_IDLE_MS
// (line ~1967) is 15*60*1000, not 30. This file had drifted to 30 minutes,
// which is exactly the disagreement the comment above warns about — the
// designer could report a session as still-alive for 15 minutes after
// index-2.html had already logged it out. Corrected to match verbatim.
var SESSION_IDLE_MS = window.SESSION_IDLE_MS || (15*60*1000);
function sessionExpired(s){ return !s || (Date.now() - (s.lastActive||0)) > SESSION_IDLE_MS; }

/* ---------------- Shared DB access (templates-scoped) ----------------
   Read-modify-write scoped to DB.templates / DB.templateVersions /
   DB.audit only — every other key in the DB blob is round-tripped
   untouched, so this can never clobber student/school/etc. data even
   though it's touching the same blob index-2.html owns.

   NOT safe against two tabs writing at once (see CHANGELOG ADR-4) —
   TEMIS's designer hand-off is a full-page navigation, not a second
   open tab, so this is an accepted tradeoff, not an oversight. */
async function loadSharedDB(){
  // template-designer.html must never be the first page to touch this
  // origin's storage — it returns null (not a seeded DB) if TEMIS
  // hasn't run here yet, and callers must handle that explicitly.
  return await idbGet(TEMIS_DB_KEY);
}
async function saveTemplatesToSharedDB(templates, templateVersions){
  const DB = await loadSharedDB();
  if (!DB) return false;
  if (templates) DB.templates = templates;
  if (templateVersions) DB.templateVersions = templateVersions;
  await idbPut(TEMIS_DB_KEY, DB);
  return true;
}
function auditStamp(){
  const d = new Date();
  const pad = n => String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
/* Mirrors index-2.html's own audit() shape exactly ({at, actor, action,
   detail}, unshifted onto DB.audit, capped at 200) so entries written
   here show up in the existing Audit page with zero changes there. */
async function sharedAudit(session, action, detail){
  const DB = await loadSharedDB();
  if (!DB) return false;
  DB.audit = DB.audit || [];
  const actor = session ? session.user + " (" + session.role + ")" : "system";
  DB.audit.unshift({ at: auditStamp(), actor, action, detail });
  DB.audit = DB.audit.slice(0, 200);
  await idbPut(TEMIS_DB_KEY, DB);
  return true;
}

/* ---------------- Template permission gate (CHANGELOG §5) ----------------
   DIRECTOR: always allowed.
   PRINCIPAL: allowed only if the school grants template design access
     (server template_access=ENABLED, mirrored as principalTemplateAccess
     / templateAccess on the client). Default DISABLED.
   ADMIN / SUPER_ADMIN: emergency override — always allowed; designer
     actions under this path should still audit TEMPLATE_*_ADMIN_OVERRIDE. */
function schoolGrantsPrincipalTemplateAccess(school){
  if (!school) return false;
  if (school.templateAccess === "ENABLED" || school.template_access === "ENABLED") return true;
  if (school.principalTemplateAccess === true || school.principalTemplateAccess === "ENABLED") return true;
  return false;
}
function canEditTemplates(session, school){
  if (!session) return false;
  if (session.role === "DIRECTOR") return true;
  if (session.role === "PRINCIPAL") return schoolGrantsPrincipalTemplateAccess(school);
  if (session.role === "ADMIN" || session.role === "SUPER_ADMIN") return true;
  return false;
}

/* Gwani / Sheikh — DISPLAY LABELS ONLY, never a role value. Gwani is the
   head of an Almajiri school; Sheikh is the head of an Islamiyya school.
   These are alternate human-facing titles for the existing DIRECTOR/
   PRINCIPAL roles, keyed off schools.ownership -- there is no GWANI or
   SHEIKH entry in the `role` ENUM and none should ever be added. Must
   NEVER be used in place of the real role value in a permission check
   (canEditTemplates() above and CAN_MANAGE_TEMPLATES server-side both
   stay keyed on the literal "DIRECTOR"/"PRINCIPAL") -- only in text
   shown to a human. */
function headTitle(role, ownership) {
  if (role === "DIRECTOR" || role === "PRINCIPAL") {
    if (ownership === "ALMAJIRI") return "Gwani";
    if (ownership === "ISLAMIYYA") return "Sheikh";
  }
  if (role === "DIRECTOR") return "Director";
  if (role === "PRINCIPAL") return "Principal";
  return role;
}

/* =================================================================
   Phase 1 — Schema-only proof (CHANGELOG §7)
   buildRenderData() + renderFromSchema() live here (not in
   template-designer.html, which doesn't exist yet) because §6.4 says
   they must eventually be called from index-2.html's own renderers too.
   Putting them in the shared kernel now means Phase 5's seam is a
   two-line lookup, not a second copy of this logic.
   No index-2.html changes were needed for this: nothing here is called
   by index-2.html yet (that's still Phase 5), so ADR-1's "zero risk to
   the main app" holds — this is purely additive.
   ================================================================= */

/* CR80 (idCard) is authored at a fixed 336x212 px box in index-2.html
   (see .idcard / .idcard-wrap CSS, and the @media print rule that pins
   the same box to 85.6mm x 54mm). 336/85.6 === 212/54 === 3.9252, so
   that's the one true px-per-mm scale for this doc type; schemas stay
   in mm per the §4 contract, this is just the CR80 conversion constant. */
const SCHEMA_PX_PER_MM_CR80 = 336 / 85.6;

/* Dot-path resolver for the binding vocabulary in §4, e.g. "student.first". */
function resolveBinding(data, path){
  if (!path) return undefined;
  return path.split(".").reduce((o,k)=> (o==null ? undefined : o[k]), data);
}

/* Turns a raw {student, school} pair into the flat, doc-agnostic render-data
   object every binding path in §4 is written against. Kept separate from
   any one docType's renderer so the same call works for reportCard,
   certificate, etc. once they're migrated (Phase 6) -- only the fields a
   given template actually binds to need to be populated by the caller. */
function buildRenderData(student, school, extra){
  student = student || {};
  school = school || {};
  extra = extra || {};
  return {
    student: {
      first: student.first || "", last: student.last || "",
      fullName: [student.first, student.last].filter(Boolean).join(" "),
      usi: (function(u){ return (u && /^TM\d{4}[A-Z]{3}$/.test(u)) ? u.slice(0,2)+"-"+u.slice(2,6)+"-"+u.slice(6,9) : (u||""); })(student.usi), grade: student.grade || "",
      sex: student.sex || "", dob: student.dob || "",
      photo: student.photo || null
    },
    school: {
      name: school.name || "School Name",
      motto: school.motto || "", address: school.address || "",
      logo: school.logo || null, // ministryLogo removed 2026-08-13 -- see buildStaffIdCardRenderData()'s matching removal below for the full reasoning
      // Both already exist as real, uploadable school-record fields
      // (registration/settings — see index.html's regBrandingField()/
      // grabBranding() calls for "stamp" and "headSignature") but had no
      // schema binding to reach them, so a custom (non-locked-default)
      // template could show a school's logo but never its head-teacher
      // signature or official seal/stamp. §4's `image` element type needs
      // nothing new to render these -- it already does a generic
      // resolveBinding() lookup and drops whatever URL/data-URL it finds
      // into an <img> -- so exposing the two fields here is the whole fix;
      // template-designer.html's BINDINGS list is the other half.
      headSignature: school.headSignature || null,
      stamp: school.stamp || null
    },
    issued: { date: extra.issuedDate || "", validThru: extra.validThru || "" },
    qr: { verifyUrl: extra.verifyUrl || "" }
  };
}

/* Report Card (Phase 6) render-data builder. Reuses buildRenderData()
   for the student/school/qr fields every doc type shares rather than
   duplicating them -- only reportCard-specific data gets a new `rc.*`
   namespace plus a top-level `subjects` array for the §4.1 table
   element to bind to. The caller (reportCardHTML() in index-2.html)
   computes `subjects` from the exact same
   assignedSubjectsForStudent()/gradeOfSchool() calls its own hardcoded
   path uses -- this function just carries that data through, it never
   recomputes scores itself, so the schema and hardcoded paths can't
   silently disagree (see the Phase 6 Build Log entry). `rc.period` is
   a convenience concatenation of year+termLabel for templates that want
   one bindable "2026/2027 · Term Label 2" field instead of two.

   Student Assessment module (2026-08-13): `psychomotor` is a second
   top-level array, same §4.1 table-element mechanism as `subjects` --
   renderTableElement() is fully generic on `el.binding`/row shape, so
   this needed no changes there, only a second array here. Row shape is
   {area, rating} to match a table element's `table.columns[].key`
   convention (see GLOBAL_STARTER_TEMPLATES' reportCard entry below,
   which places one). `formMasterComment`/`leadershipComment`/
   `promotionDecision` are plain rc.* scalars like position/average --
   simple text bindings, selectable from the BINDINGS dropdown (see
   template-designer.html), unlike the table which isn't. Same
   never-recompute-here discipline as `subjects`: the caller
   (reportCardHTML() in index.html, via getReportCardAssessmentBundle())
   already gates this to APPROVED/LOCKED assessments only and resolves
   indicator/rating/decision labels itself -- this function only carries
   whatever it's given through unchanged. */
function buildReportCardRenderData(student, school, extra){
  extra = extra || {};
  const data = buildRenderData(student, school, { verifyUrl: extra.verifyUrl });
  data.rc = {
    position: extra.position || "",
    average: extra.average || "",
    classAverage: extra.classAverage || "",
    termLabel: extra.termLabel || "",
    year: extra.year || "",
    period: [extra.year, extra.termLabel].filter(Boolean).join(" \u00b7 "),
    status: extra.status || "",
    certHash: extra.certHash || "",
    formMasterComment: extra.formMasterComment || "",
    leadershipComment: extra.leadershipComment || "",
    promotionDecision: extra.promotionDecision || ""
  };
  data.subjects = Array.isArray(extra.subjects) ? extra.subjects : [];
  data.psychomotor = Array.isArray(extra.psychomotor) ? extra.psychomotor : [];
  return data;
}

/* Transcript (Phase 6, part 2) render-data builder. Same "reuse
   buildRenderData(), add a doc-specific namespace" shape as
   buildReportCardRenderData() -- `tr.*` holds the one transcript-
   specific scalar (`certHash`) and `rows` is the table binding.

   Scope decision (logged in full in the Phase 6 Build Log): the
   hardcoded transcriptHTML() renders one header + one subject table
   *per school/grade/term* -- a variable number of repeating blocks the
   §4 schema has no construct for (a template's `elements[]` is a fixed
   list, not a per-group repeater). Rather than extend the schema format
   for this one doc type, a locked transcript template gets a single
   flattened table: one row per (term, subject) pair, with the
   term/grade/school context folded into each row instead of a separate
   sub-header per block. This is a real, logged simplification versus
   the hardcoded grouped view, not a bug -- see the Build Log for why
   extending §4 wasn't taken on here. */
function buildTranscriptRenderData(student, school, extra){
  extra = extra || {};
  const data = buildRenderData(student, school, { verifyUrl: extra.verifyUrl });
  data.tr = { certHash: extra.certHash || "" };
  data.rows = Array.isArray(extra.rows) ? extra.rows : [];
  return data;
}

/* Certificate (Phase 6, part 3) render-data builder. Same "reuse
   buildRenderData(), add a doc-specific namespace" shape as
   buildReportCardRenderData()/buildTranscriptRenderData() -- `cert.*`
   holds the two certificate-specific scalars the hardcoded
   certificateHTML() computes (`stage`, `certNo`) that don't fit any
   existing namespace. `issued.date` (already in buildRenderData) covers
   "Given this <date>"; `qr.verifyUrl` (already in buildRenderData)
   covers the QR/verify line -- neither is duplicated here.

   Scope decision (logged in full in the Phase 6 Build Log): the
   hardcoded certificate's gold seal graphic and HEAD/ES signature
   images have no schema element to bind to yet -- §4's `image` element
   type exists, but buildRenderData() doesn't expose
   school.headSignature/school.esSignature, and the seal is a pure
   decorative gradient, not data. This matches the precedent
   reportCard/transcript already set: a locked schema template renders
   without the hardcoded path's signature blocks, since renderFromSchema()
   is never followed by a signaturePairHTML() call the way the fallback
   markup is. A school designing a certificate today gets a real,
   working, custom-branded certificate; it just can't yet reproduce the
   seal or wire in signature images. Not built preemptively -- same
   "extend when a real doc type needs it" rule Phase 4.5 used for table. */
function buildCertificateRenderData(student, school, extra){
  extra = extra || {};
  const data = buildRenderData(student, school, { issuedDate: extra.issuedDate, verifyUrl: extra.verifyUrl });
  data.cert = { stage: extra.stage || "", certNo: extra.certNo || "" };
  return data;
}

/* Staff ID Card render-data builder. A teacher/staff record (DB.teachers)
   is a different shape from a student record -- no usi/grade, but has
   code/qualification/employment/trcn/appointed -- so this is a sibling
   of buildRenderData() with its own `staff.*` namespace, not a reuse of
   it the way buildReportCardRenderData() reuses buildRenderData() for
   the student/school/qr fields. school/issued/qr stay the same shape as
   buildRenderData() so a staffIdCard schema's school.name/qr.verifyUrl/
   issued.date bindings behave identically to every other doc type's. */
function buildStaffIdCardRenderData(staff, school, extra){
  staff = staff || {};
  school = school || {};
  extra = extra || {};
  return {
    staff: {
      first: staff.first || "", last: staff.last || "",
      fullName: [staff.first, staff.last].filter(Boolean).join(" "),
      code: staff.code || "", sex: staff.sex || "", dob: staff.dob || "",
      qualification: staff.qualification || "", employment: staff.employment || "",
      trcn: staff.trcn || "", appointed: staff.appointed || "", photo: staff.photo || null
    },
    school: {
      name: school.name || "School Name",
      motto: school.motto || "", address: school.address || "",
      logo: school.logo || null // ministryLogo removed 2026-08-13 -- was a per-school field with no upload path anywhere (no UI, no backend asset type in asset.repository.js's VALID_TYPES), and architecturally wrong for a multi-state platform besides: a state's Ministry of Education crest is a per-STATE fact, not a per-school one, so a per-school upload field would mean every school in a state re-entering the same image with no central source of truth -- and displaying an official government crest on a document a third-party platform generates carries real endorsement risk if it's ever wrong or unauthorized. Single-logo model now: school.logo only, everywhere.
    },
    issued: { date: extra.issuedDate || "", validThru: extra.validThru || "" },
    qr: { verifyUrl: extra.verifyUrl || "" }
  };
}

/* Exam Slip render-data builder. Student-based (a DB.students record, not
   DB.teachers), so -- unlike buildStaffIdCardRenderData() -- this reuses
   buildRenderData() for student/school/qr exactly the way
   buildReportCardRenderData()/buildTranscriptRenderData()/
   buildCertificateRenderData() already do, and only adds its own `exam.*`
   scalar namespace plus a `subjects` table binding (§4.1) carrying the
   {name,date,time} timetable rows examSlipHTML() (index-2.html) computes
   via examTimetableFor() -- computed once there, carried through here, never
   recomputed inside renderFromSchema() itself, same "one source of truth"
   rule reportCard's `subjects` binding already set. */
function buildExamSlipRenderData(student, school, extra){
  extra = extra || {};
  const data = buildRenderData(student, school, { verifyUrl: extra.verifyUrl });
  data.exam = {
    venue: extra.venue || "", hall: extra.hall || "",
    startDate: extra.startDate || "", endDate: extra.endDate || "",
    term: extra.term || "", examNo: extra.examNo || "", seatNo: extra.seatNo || ""
  };
  data.subjects = Array.isArray(extra.subjects) ? extra.subjects : [];
  return data;
}

/* Integration Step 1: buildFeeReceiptRenderData() removed here. Fee
   Payment is excluded entirely from this integration (see
   INTEGRATION-CHANGELOG.md's scope decisions) -- not deferred as a stub,
   not ported and disabled. Real fee tracking is future work, designed
   backend-first when it happens. */

function escSchema(v){
  return String(v==null?"":v).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

/* Applies a §4 `style` object as an inline CSS string. Deliberately
   produces plain inline styles rather than re-using index-2.html's
   .ic-* classes -- the whole point of the schema (ADR-1) is that layout
   is data the renderer interprets, not CSS coupled to one hardcoded
   markup shape. */
function styleToCss(style){
  style = style || {};
  const css = [];
  if (style.fontFamily) css.push(`font-family:${style.fontFamily}`);
  if (style.fontSize) css.push(`font-size:${style.fontSize}px`);
  if (style.fontColor) css.push(`color:${style.fontColor}`);
  if (style.bold) css.push("font-weight:700");
  if (style.italic) css.push("font-style:italic");
  if (style.underline) css.push("text-decoration:underline");
  if (style.align) css.push(`text-align:${style.align}`);
  if (style.lineHeight) css.push(`line-height:${style.lineHeight}`);
  if (style.bg) css.push(`background:${style.bg}`);
  if (style.borderColor && style.borderWidth) css.push(`border:${style.borderWidth}px solid ${style.borderColor}`);
  if (style.borderRadius) css.push(`border-radius:${style.borderRadius}px`);
  return css.join(";");
}

/* =================================================================
   Phase 4 — Duplicate + default templates (CHANGELOG §7, §9)
   Starter-template registry, GLOBAL-row seeding, and the clone helper
   shared by both "clone a GLOBAL starter" and "duplicate my own
   template" (they're the same operation with a different source).
   ================================================================= */

/* One entry per docType that ships a professionally-designed starter.
   Content is the exact schema hand-authored in Phase 1 as
   template-schemas/defaults/idCard.default.json (see that file — this
   is not a second, divergent copy of it; the JSON file is the authored
   source of truth and this object is its runtime form) plus whatever
   future doc types get one as Phase 6 migrates them. Kept inline here
   rather than fetched at runtime because ADR-1's offline-first, zero-
   backend guarantee means this page must also work opened straight
   from disk, where fetch() of a sibling file isn't reliable. */
const STARTER_TEMPLATES = {
  idCard: {
    "id": "TPL_GLOBAL_idcard_default",
    "docType": "idCard",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default ID Card",
    "isDefaultForDocType": false,
    "orientation": "landscape",
    "pageSize": "CR80",
    "theme": { "headerColor":"#1B5E3A","footerColor":"#0F3494","borderColor":"#cfd8dc","tableColor":"#eef2ef","bgColor":"#1B5E3A","themeColor":"#15a06c" },
    "background": { "image": null, "watermark": null },
    "elements": [
      { "id":"el_band","type":"shape","x":0,"y":0,"w":85.6,"h":11.2,"rotation":0,"z":0,
        "style":{"bg":"#ffffff14"},"content":null,"binding":null,"locked":false },
      { "id":"el_school_name","type":"text","x":10.5,"y":1.3,"w":55,"h":6,"rotation":0,"z":2,
        "style":{"fontFamily":"Segoe UI","fontSize":10.5,"fontColor":"#ffffff","bold":true,"align":"center","lineHeight":1.25},
        "content":"SCHOOL NAME","binding":"school.name","locked":false },
      { "id":"el_card_label","type":"text","x":10.5,"y":6.3,"w":55,"h":3.5,"rotation":0,"z":2,
        "style":{"fontFamily":"Segoe UI","fontSize":8,"fontColor":"#FFD700","bold":true,"align":"center"},
        "content":"STUDENT IDENTITY CARD","binding":null,"locked":false },
      { "id":"el_photo","type":"image","x":3,"y":13.2,"w":17.8,"h":21.4,"rotation":0,"z":2,
        "style":{"bg":"#ffffffdd","borderColor":"#FFD700","borderWidth":2,"borderRadius":1.5},
        "content":null,"binding":"student.photo","locked":false },
      { "id":"el_name","type":"text","x":24,"y":13.2,"w":45,"h":5,"rotation":0,"z":2,
        "style":{"fontFamily":"Segoe UI","fontSize":12.5,"fontColor":"#ffffff","bold":true,"align":"left"},
        "content":"STUDENT NAME","binding":"student.first","locked":false },
      { "id":"el_usi","type":"text","x":24,"y":18.5,"w":30,"h":4,"rotation":0,"z":2,
        "style":{"fontFamily":"Consolas, monospace","fontSize":8.5,"fontColor":"#ffffff","bg":"#ffffff22","borderRadius":1},
        "content":"USI-000000","binding":"student.usi","locked":false },
      { "id":"el_grade_lbl","type":"text","x":24,"y":24,"w":15,"h":3.5,"rotation":0,"z":2,
        "style":{"fontSize":7,"fontColor":"#cfe9de","bold":true,"align":"left"},
        "content":"GRADE","binding":null,"locked":false },
      { "id":"el_grade_val","type":"text","x":24,"y":27.2,"w":15,"h":4,"rotation":0,"z":2,
        "style":{"fontSize":9.5,"fontColor":"#ffffff","bold":true,"align":"left"},
        "content":"Grade","binding":"student.grade","locked":false },
      { "id":"el_sex_val","type":"text","x":39,"y":27.2,"w":15,"h":4,"rotation":0,"z":2,
        "style":{"fontSize":9.5,"fontColor":"#ffffff","bold":true,"align":"left"},
        "content":"Sex","binding":"student.sex","locked":false },
      { "id":"el_dob_val","type":"text","x":24,"y":31.4,"w":30,"h":4,"rotation":0,"z":2,
        "style":{"fontSize":9.5,"fontColor":"#ffffff","bold":true,"align":"left"},
        "content":"DOB","binding":"student.dob","locked":false },
      { "id":"el_issued_val","type":"text","x":24,"y":35.6,"w":30,"h":4,"rotation":0,"z":2,
        "style":{"fontSize":9.5,"fontColor":"#ffffff","bold":true,"align":"left"},
        "content":"Issued","binding":"issued.date","locked":false },
      { "id":"el_qr","type":"qrcode","x":60.5,"y":39,"w":14.8,"h":14.8,"rotation":0,"z":3,
        "style":{"bg":"#ffffff","borderRadius":1.5},
        "content":null,"binding":"qr.verifyUrl","locked":false },
      { "id":"el_footer","type":"text","x":3,"y":46,"w":58,"h":5,"rotation":0,"z":2,
        "style":{"fontSize":7,"fontColor":"#d4ecdf","lineHeight":1.35},
        "content":"\"One Student, One Record, One Future.\" \u00b7 NDPA 2023","binding":null,"locked":false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  reportCard: {
    "id": "TPL_GLOBAL_reportcard_default",
    "docType": "reportCard",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Report Card",
    "isDefaultForDocType": false,
    "orientation": "portrait",
    "pageSize": "A4",
    "theme": { "headerColor": "#1B5E3A", "footerColor": "#0F3494", "borderColor": "#cfd8dc", "tableColor": "#eef2ef", "bgColor": "#ffffff", "themeColor": "#15a06c" },
    "background": { "image": null, "watermark": null },
    "elements": [
      { "id": "el_title", "type": "text", "x": 15, "y": 14, "w": 180, "h": 9, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 16, "fontColor": "#1B5E3A", "bold": true, "align": "center" },
        "content": "REPORT CARD", "binding": null, "locked": false },
      { "id": "el_school_name", "type": "text", "x": 15, "y": 23, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 13, "fontColor": "#111111", "bold": true, "align": "center" },
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_period", "type": "text", "x": 15, "y": 31, "w": 180, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Segoe UI", "fontSize": 10, "fontColor": "#444444", "align": "center" },
        "content": "Session · Term", "binding": "rc.period", "locked": false },
      { "id": "el_rule", "type": "shape", "x": 15, "y": 38, "w": 180, "h": 0.6, "rotation": 0, "z": 1,
        "style": { "bg": "#1B5E3A" }, "content": null, "binding": null, "locked": false },

      { "id": "el_name_lbl", "type": "text", "x": 15, "y": 43, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Name", "binding": null, "locked": false },
      { "id": "el_name_val", "type": "text", "x": 36, "y": 43, "w": 55, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "Student Name", "binding": "student.first", "locked": false },
      { "id": "el_usi_lbl", "type": "text", "x": 95, "y": 43, "w": 15, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "USI", "binding": null, "locked": false },
      { "id": "el_usi_val", "type": "text", "x": 112, "y": 43, "w": 40, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "USI-000000", "binding": "student.usi", "locked": false },
      { "id": "el_grade_lbl", "type": "text", "x": 155, "y": 43, "w": 15, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Grade", "binding": null, "locked": false },
      { "id": "el_grade_val", "type": "text", "x": 172, "y": 43, "w": 23, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "Grade", "binding": "student.grade", "locked": false },

      { "id": "el_position_lbl", "type": "text", "x": 15, "y": 50, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Position", "binding": null, "locked": false },
      { "id": "el_position_val", "type": "text", "x": 36, "y": 50, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "rc.position", "locked": false },
      { "id": "el_average_lbl", "type": "text", "x": 70, "y": 50, "w": 25, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Average", "binding": null, "locked": false },
      { "id": "el_average_val", "type": "text", "x": 97, "y": 50, "w": 25, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "rc.average", "locked": false },
      { "id": "el_classavg_lbl", "type": "text", "x": 125, "y": 50, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Class Avg", "binding": null, "locked": false },
      { "id": "el_classavg_val", "type": "text", "x": 158, "y": 50, "w": 25, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "rc.classAverage", "locked": false },

      { "id": "el_subjects_table", "type": "table", "x": 15, "y": 60, "w": 180, "h": 95, "rotation": 0, "z": 2,
        "style": { "borderColor": "#444444", "borderWidth": 1 },
        "content": null, "binding": "subjects", "locked": false,
        "table": {
          "columns": [
            { "key": "name", "label": "Subject", "width": 50, "align": "left" },
            { "key": "ca1", "label": "CA1", "width": 14, "align": "center" },
            { "key": "ca2", "label": "CA2", "width": 14, "align": "center" },
            { "key": "ca3", "label": "CA3", "width": 14, "align": "center" },
            { "key": "exam", "label": "Exam", "width": 16, "align": "center" },
            { "key": "total", "label": "Total", "width": 16, "align": "center" },
            { "key": "grade", "label": "Grade", "width": 16, "align": "center" },
            { "key": "remark", "label": "Remark", "width": 40, "align": "left" }
          ],
          "showHeader": true,
          "headerStyle": { "fontColor": "#ffffff", "bg": "#1B5E3A", "bold": true, "fontSize": 9 },
          "rowStyle": { "fontSize": 9.5 },
          "stripeColor": "#f4f7f5",
          "emptyText": "No scores recorded"
        } },

      { "id": "el_psychomotor_table", "type": "table", "x": 15, "y": 158, "w": 180, "h": 48, "rotation": 0, "z": 2,
        "style": { "borderColor": "#444444", "borderWidth": 1 },
        "content": null, "binding": "psychomotor", "locked": false,
        "table": {
          "columns": [
            { "key": "area", "label": "Psychomotor Assessment Area", "width": 120, "align": "left" },
            { "key": "rating", "label": "Rating", "width": 60, "align": "center" }
          ],
          "showHeader": true,
          "headerStyle": { "fontColor": "#ffffff", "bg": "#1B5E3A", "bold": true, "fontSize": 9 },
          "rowStyle": { "fontSize": 9.5 },
          "stripeColor": "#f4f7f5",
          "emptyText": "No psychomotor assessment recorded"
        } },

      { "id": "el_fmcomment_lbl", "type": "text", "x": 15, "y": 209, "w": 180, "h": 4, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Form Master's Comment", "binding": null, "locked": false },
      { "id": "el_fmcomment_val", "type": "text", "x": 15, "y": 213, "w": 180, "h": 12, "rotation": 0, "z": 2,
        "style": { "fontSize": 9.5, "fontColor": "#111111", "lineHeight": 1.3 }, "content": "—", "binding": "rc.formMasterComment", "locked": false },

      { "id": "el_leadcomment_lbl", "type": "text", "x": 15, "y": 227, "w": 180, "h": 4, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Leadership Comment", "binding": null, "locked": false },
      { "id": "el_leadcomment_val", "type": "text", "x": 15, "y": 231, "w": 180, "h": 12, "rotation": 0, "z": 2,
        "style": { "fontSize": 9.5, "fontColor": "#111111", "lineHeight": 1.3 }, "content": "—", "binding": "rc.leadershipComment", "locked": false },

      { "id": "el_decision_lbl", "type": "text", "x": 15, "y": 246, "w": 45, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Promotion Decision", "binding": null, "locked": false },
      { "id": "el_decision_val", "type": "text", "x": 62, "y": 246, "w": 90, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10, "fontColor": "#0F3494", "bold": true }, "content": "—", "binding": "rc.promotionDecision", "locked": false },

      { "id": "el_status_lbl", "type": "text", "x": 15, "y": 254, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Status", "binding": null, "locked": false },
      { "id": "el_status_val", "type": "text", "x": 36, "y": 254, "w": 90, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#0F3494", "bold": true }, "content": "—", "binding": "rc.status", "locked": false },

      { "id": "el_footer_rule", "type": "shape", "x": 15, "y": 275, "w": 180, "h": 0.4, "rotation": 0, "z": 1,
        "style": { "bg": "#cfd8dc" }, "content": null, "binding": null, "locked": false },
      { "id": "el_verify", "type": "text", "x": 15, "y": 278, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontSize": 8.5, "fontColor": "#666666", "align": "center" },
        "content": "Verification code", "binding": "rc.certHash", "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  transcript: {
    "id": "TPL_GLOBAL_transcript_default",
    "docType": "transcript",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Transcript",
    "isDefaultForDocType": false,
    "orientation": "portrait",
    "pageSize": "A4",
    "theme": { "headerColor": "#1B5E3A", "footerColor": "#0F3494", "borderColor": "#cfd8dc", "tableColor": "#eef2ef", "bgColor": "#ffffff", "themeColor": "#15a06c" },
    "background": { "image": null, "watermark": null },
    "elements": [
      { "id": "el_title", "type": "text", "x": 15, "y": 14, "w": 180, "h": 9, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 16, "fontColor": "#1B5E3A", "bold": true, "align": "center" },
        "content": "OFFICIAL STUDENT TRANSCRIPT", "binding": null, "locked": false },
      { "id": "el_school_name", "type": "text", "x": 15, "y": 23, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 13, "fontColor": "#111111", "bold": true, "align": "center" },
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_subtitle", "type": "text", "x": 15, "y": 31, "w": 180, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Segoe UI", "fontSize": 9.5, "fontColor": "#444444", "align": "center" },
        "content": "Longitudinal academic record linked to Unique Student Identifier", "binding": null, "locked": false },
      { "id": "el_rule", "type": "shape", "x": 15, "y": 38, "w": 180, "h": 0.6, "rotation": 0, "z": 1,
        "style": { "bg": "#1B5E3A" }, "content": null, "binding": null, "locked": false },

      { "id": "el_name_lbl", "type": "text", "x": 15, "y": 43, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Name", "binding": null, "locked": false },
      { "id": "el_name_val", "type": "text", "x": 36, "y": 43, "w": 55, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "Student Name", "binding": "student.first", "locked": false },
      { "id": "el_usi_lbl", "type": "text", "x": 95, "y": 43, "w": 15, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "USI", "binding": null, "locked": false },
      { "id": "el_usi_val", "type": "text", "x": 112, "y": 43, "w": 40, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "USI-000000", "binding": "student.usi", "locked": false },
      { "id": "el_dob_lbl", "type": "text", "x": 155, "y": 43, "w": 12, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "DOB", "binding": null, "locked": false },
      { "id": "el_dob_val", "type": "text", "x": 168, "y": 43, "w": 27, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "DOB", "binding": "student.dob", "locked": false },

      { "id": "el_rows_table", "type": "table", "x": 15, "y": 52, "w": 180, "h": 190, "rotation": 0, "z": 2,
        "style": { "borderColor": "#444444", "borderWidth": 1 },
        "content": null, "binding": "rows", "locked": false,
        "table": {
          "columns": [
            { "key": "term", "label": "Term", "width": 44, "align": "left" },
            { "key": "grade", "label": "Grade/Class", "width": 34, "align": "left" },
            { "key": "subject", "label": "Subject", "width": 62, "align": "left" },
            { "key": "total", "label": "Total", "width": 20, "align": "center" },
            { "key": "gradeCol", "label": "Grade", "width": 20, "align": "center" }
          ],
          "showHeader": true,
          "headerStyle": { "fontColor": "#ffffff", "bg": "#1B5E3A", "bold": true, "fontSize": 9 },
          "rowStyle": { "fontSize": 9 },
          "stripeColor": "#f4f7f5",
          "emptyText": "No academic records on file"
        } },

      { "id": "el_footer_rule", "type": "shape", "x": 15, "y": 275, "w": 180, "h": 0.4, "rotation": 0, "z": 1,
        "style": { "bg": "#cfd8dc" }, "content": null, "binding": null, "locked": false },
      { "id": "el_verify", "type": "text", "x": 15, "y": 278, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontSize": 8.5, "fontColor": "#666666", "align": "center" },
        "content": "Verification code", "binding": "tr.certHash", "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  certificate: {
    "id": "TPL_GLOBAL_certificate_default",
    "docType": "certificate",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Certificate",
    "isDefaultForDocType": false,
    "orientation": "landscape",
    "pageSize": "A4",
    "theme": { "headerColor": "#1E5935", "footerColor": "#0F3494", "borderColor": "#B8860B", "tableColor": "#eef2ef", "bgColor": "#FDFBF4", "themeColor": "#15a06c" },
    "background": { "image": null, "watermark": null },
    "elements": [
      { "id": "el_border", "type": "shape", "x": 6, "y": 6, "w": 285, "h": 198, "rotation": 0, "z": 1,
        "style": { "borderColor": "#B8860B", "borderWidth": 3 }, "content": null, "binding": null, "locked": false },
      { "id": "el_school_name", "type": "text", "x": 20, "y": 18, "w": 257, "h": 12, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 20, "fontColor": "#1E5935", "bold": true, "align": "center" },
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_title", "type": "text", "x": 20, "y": 34, "w": 257, "h": 14, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 22, "fontColor": "#0A2E1E", "bold": true, "align": "center" },
        "content": "Certificate of Graduation", "binding": null, "locked": false },
      { "id": "el_rule", "type": "shape", "x": 108, "y": 50, "w": 80, "h": 0.6, "rotation": 0, "z": 1,
        "style": { "bg": "#B8860B" }, "content": null, "binding": null, "locked": false },
      { "id": "el_preamble", "type": "text", "x": 20, "y": 55, "w": 257, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 11, "italic": true, "fontColor": "#444444", "align": "center" },
        "content": "This is to certify that", "binding": null, "locked": false },
      { "id": "el_student_name", "type": "text", "x": 20, "y": 65, "w": 257, "h": 14, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 22, "fontColor": "#1E5935", "bold": true, "align": "center" },
        "content": "Student Name", "binding": "student.first", "locked": false },
      { "id": "el_usi", "type": "text", "x": 20, "y": 80, "w": 257, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Consolas, monospace", "fontSize": 9, "fontColor": "#666666", "align": "center" },
        "content": "USI-000000", "binding": "student.usi", "locked": false },
      { "id": "el_body", "type": "text", "x": 40, "y": 90, "w": 217, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 11, "fontColor": "#333333", "align": "center" },
        "content": "having satisfactorily completed the prescribed course of study, is hereby awarded the", "binding": null, "locked": false },
      { "id": "el_stage", "type": "text", "x": 20, "y": 99, "w": 257, "h": 9, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 15, "fontColor": "#1E5935", "bold": true, "align": "center" },
        "content": "STAGE CERTIFICATE", "binding": "cert.stage", "locked": false },
      { "id": "el_session_line", "type": "text", "x": 20, "y": 110, "w": 257, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 10, "fontColor": "#333333", "align": "center" },
        "content": "Academic Session", "binding": "rc.sessionLabel", "locked": false },
      { "id": "el_given", "type": "text", "x": 20, "y": 117, "w": 257, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 10, "fontColor": "#333333", "align": "center" },
        "content": "Given this date", "binding": "issued.date", "locked": false },
      { "id": "el_qr", "type": "qrcode", "x": 26, "y": 150, "w": 24, "h": 24, "rotation": 0, "z": 2,
        "style": { "borderColor": "#0A2E1E", "borderWidth": 1.5 }, "content": null, "binding": "qr.verifyUrl", "locked": false },
      { "id": "el_certno", "type": "text", "x": 20, "y": 175, "w": 36, "h": 10, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Consolas, monospace", "fontSize": 7.5, "fontColor": "#666666", "align": "center" },
        "content": "Certificate No.", "binding": "cert.certNo", "locked": false },
      { "id": "el_motto", "type": "text", "x": 90, "y": 152, "w": 117, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 11, "italic": true, "fontColor": "#B8860B", "bold": true, "align": "center" },
        "content": "\"One Student, One Record, One Future.\"", "binding": null, "locked": false },
      { "id": "el_seal", "type": "shape", "x": 242, "y": 148, "w": 26, "h": 26, "rotation": 0, "z": 2,
        "style": { "bg": "#D4AF37", "borderColor": "#6b5006", "borderWidth": 2, "borderRadius": 100 }, "content": null, "binding": null, "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  admissionLetter: {
    "id": "TPL_GLOBAL_admissionletter_default",
    "docType": "admissionLetter",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Admission Letter",
    "isDefaultForDocType": false,
    "orientation": "portrait",
    "pageSize": "A4",
    "theme": {"headerColor": "#1B5E3A", "footerColor": "#0F3494", "borderColor": "#cfd8dc", "tableColor": "#eef2ef", "bgColor": "#ffffff", "themeColor": "#15a06c"},
    "background": {"image": null, "watermark": null},
    "elements": [
      { "id": "el_school_name", "type": "text", "x": 15, "y": 16, "w": 180, "h": 9, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 15, "fontColor": "#111111", "bold": true, "align": "center"},
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_title", "type": "text", "x": 15, "y": 27, "w": 180, "h": 9, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 15, "fontColor": "#1B5E3A", "bold": true, "align": "center"},
        "content": "ADMISSION LETTER", "binding": null, "locked": false },
      { "id": "el_rule", "type": "shape", "x": 15, "y": 38, "w": 180, "h": 0.6, "rotation": 0, "z": 1,
        "style": {"bg": "#1B5E3A"},
        "content": null, "binding": null, "locked": false },
      { "id": "el_salutation", "type": "text", "x": 15, "y": 45, "w": 180, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 11, "fontColor": "#111111"},
        "content": "Dear Parent/Guardian,", "binding": null, "locked": false },
      { "id": "el_body1", "type": "text", "x": 15, "y": 54, "w": 180, "h": 12, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 11, "fontColor": "#111111", "lineHeight": 1.6},
        "content": "This letter confirms the admission of the student named below.", "binding": null, "locked": false },
      { "id": "el_name_lbl", "type": "text", "x": 15, "y": 70, "w": 22, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 10, "bold": true, "fontColor": "#333333"},
        "content": "Name", "binding": null, "locked": false },
      { "id": "el_name_first", "type": "text", "x": 40, "y": 70, "w": 65, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 11, "fontColor": "#111111"},
        "content": "First", "binding": "student.first", "locked": false },
      { "id": "el_name_last", "type": "text", "x": 108, "y": 70, "w": 65, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 11, "fontColor": "#111111"},
        "content": "Last", "binding": "student.last", "locked": false },
      { "id": "el_grade_lbl", "type": "text", "x": 15, "y": 79, "w": 22, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 10, "bold": true, "fontColor": "#333333"},
        "content": "Grade", "binding": null, "locked": false },
      { "id": "el_grade_val", "type": "text", "x": 40, "y": 79, "w": 133, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 11, "fontColor": "#111111"},
        "content": "Grade", "binding": "student.grade", "locked": false },
      { "id": "el_usi_lbl", "type": "text", "x": 15, "y": 88, "w": 22, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontSize": 10, "bold": true, "fontColor": "#333333"},
        "content": "USI", "binding": null, "locked": false },
      { "id": "el_usi_val", "type": "text", "x": 40, "y": 88, "w": 133, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Consolas, monospace", "fontSize": 10.5, "fontColor": "#111111"},
        "content": "USI-000000", "binding": "student.usi", "locked": false },
      { "id": "el_body2", "type": "text", "x": 15, "y": 100, "w": 180, "h": 12, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 11, "fontColor": "#111111", "lineHeight": 1.6},
        "content": "Please keep this document for school records and verification.", "binding": null, "locked": false },
      { "id": "el_footer_rule", "type": "shape", "x": 15, "y": 270, "w": 180, "h": 0.4, "rotation": 0, "z": 1,
        "style": {"bg": "#cfd8dc"},
        "content": null, "binding": null, "locked": false },
      { "id": "el_footer", "type": "text", "x": 15, "y": 273, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": {"fontSize": 8.5, "fontColor": "#666666", "align": "center"},
        "content": "This is an official school document. Please retain for your records.", "binding": null, "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  staffIdCard: {
    "id": "TPL_GLOBAL_staffidcard_default",
    "docType": "staffIdCard",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Staff ID Card",
    "isDefaultForDocType": false,
    "orientation": "landscape",
    "pageSize": "CR80",
    "theme": {"headerColor": "#0F3494", "footerColor": "#1B5E3A", "borderColor": "#cfd8dc", "tableColor": "#eef2ef", "bgColor": "#0F3494", "themeColor": "#15a06c"},
    "background": {"image": null, "watermark": null},
    "elements": [
      { "id": "el_band", "type": "shape", "x": 0, "y": 0, "w": 85.6, "h": 11.2, "rotation": 0, "z": 0,
        "style": {"bg": "#ffffff14"}, "content": null, "binding": null, "locked": false },
      { "id": "el_school_name", "type": "text", "x": 10.5, "y": 1.3, "w": 55, "h": 6, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 10.5, "fontColor": "#ffffff", "bold": true, "align": "center", "lineHeight": 1.25},
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_card_label", "type": "text", "x": 10.5, "y": 6.3, "w": 55, "h": 3.5, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 8, "fontColor": "#FFD700", "bold": true, "align": "center"},
        "content": "STAFF IDENTITY CARD", "binding": null, "locked": false },
      { "id": "el_photo", "type": "image", "x": 3, "y": 13.2, "w": 17.8, "h": 21.4, "rotation": 0, "z": 2,
        "style": {"bg": "#ffffffdd", "borderColor": "#FFD700", "borderWidth": 2, "borderRadius": 1.5},
        "content": null, "binding": "staff.photo", "locked": false },
      { "id": "el_name", "type": "text", "x": 24, "y": 13.2, "w": 45, "h": 5, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Segoe UI", "fontSize": 12.5, "fontColor": "#ffffff", "bold": true, "align": "left"},
        "content": "STAFF NAME", "binding": "staff.first", "locked": false },
      { "id": "el_code", "type": "text", "x": 24, "y": 18.5, "w": 30, "h": 4, "rotation": 0, "z": 2,
        "style": {"fontFamily": "Consolas, monospace", "fontSize": 8.5, "fontColor": "#ffffff", "bg": "#ffffff22", "borderRadius": 1},
        "content": "STAFF-000000", "binding": "staff.code", "locked": false },
      { "id": "el_qual_lbl", "type": "text", "x": 24, "y": 24, "w": 20, "h": 3.5, "rotation": 0, "z": 2,
        "style": {"fontSize": 7, "fontColor": "#cfe9de", "bold": true, "align": "left"},
        "content": "QUALIFICATION", "binding": null, "locked": false },
      { "id": "el_qual_val", "type": "text", "x": 24, "y": 27.2, "w": 35, "h": 4, "rotation": 0, "z": 2,
        "style": {"fontSize": 9.5, "fontColor": "#ffffff", "bold": true, "align": "left"},
        "content": "Qualification", "binding": "staff.qualification", "locked": false },
      { "id": "el_trcn_val", "type": "text", "x": 24, "y": 31.4, "w": 35, "h": 4, "rotation": 0, "z": 2,
        "style": {"fontSize": 9.5, "fontColor": "#ffffff", "bold": true, "align": "left"},
        "content": "TRCN", "binding": "staff.trcn", "locked": false },
      { "id": "el_issued_val", "type": "text", "x": 24, "y": 35.6, "w": 30, "h": 4, "rotation": 0, "z": 2,
        "style": {"fontSize": 9.5, "fontColor": "#ffffff", "bold": true, "align": "left"},
        "content": "Issued", "binding": "issued.date", "locked": false },
      { "id": "el_qr", "type": "qrcode", "x": 60.5, "y": 39, "w": 14.8, "h": 14.8, "rotation": 0, "z": 3,
        "style": {"bg": "#ffffff", "borderRadius": 1.5},
        "content": null, "binding": "qr.verifyUrl", "locked": false },
      { "id": "el_footer", "type": "text", "x": 3, "y": 46, "w": 58, "h": 5, "rotation": 0, "z": 2,
        "style": {"fontSize": 7, "fontColor": "#d4ecdf", "lineHeight": 1.35},
        "content": "Staff Identity · TRCN Verified", "binding": null, "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  },
  examSlip: {
    "id": "TPL_GLOBAL_examslip_default",
    "docType": "examSlip",
    "schoolId": "GLOBAL",
    "name": "TEMIS Default Exam Slip",
    "isDefaultForDocType": false,
    "orientation": "portrait",
    "pageSize": "A4",
    "theme": { "headerColor": "#1B5E3A", "footerColor": "#0F3494", "borderColor": "#cfd8dc", "tableColor": "#eef2ef", "bgColor": "#ffffff", "themeColor": "#15a06c" },
    "background": { "image": null, "watermark": null },
    "elements": [
      { "id": "el_title", "type": "text", "x": 15, "y": 14, "w": 180, "h": 9, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 16, "fontColor": "#1B5E3A", "bold": true, "align": "center" },
        "content": "EXAMINATION SLIP", "binding": null, "locked": false },
      { "id": "el_school_name", "type": "text", "x": 15, "y": 23, "w": 180, "h": 8, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Georgia, 'Times New Roman', serif", "fontSize": 13, "fontColor": "#111111", "bold": true, "align": "center" },
        "content": "SCHOOL NAME", "binding": "school.name", "locked": false },
      { "id": "el_term", "type": "text", "x": 15, "y": 31, "w": 180, "h": 6, "rotation": 0, "z": 2,
        "style": { "fontFamily": "Segoe UI", "fontSize": 10, "fontColor": "#444444", "align": "center" },
        "content": "Term", "binding": "exam.term", "locked": false },
      { "id": "el_rule", "type": "shape", "x": 15, "y": 38, "w": 180, "h": 0.6, "rotation": 0, "z": 1,
        "style": { "bg": "#1B5E3A" }, "content": null, "binding": null, "locked": false },

      { "id": "el_name_lbl", "type": "text", "x": 15, "y": 43, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Name", "binding": null, "locked": false },
      { "id": "el_name_val", "type": "text", "x": 36, "y": 43, "w": 55, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "Student Name", "binding": "student.first", "locked": false },
      { "id": "el_usi_lbl", "type": "text", "x": 95, "y": 43, "w": 15, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "USI", "binding": null, "locked": false },
      { "id": "el_usi_val", "type": "text", "x": 112, "y": 43, "w": 40, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "USI-000000", "binding": "student.usi", "locked": false },
      { "id": "el_grade_lbl", "type": "text", "x": 155, "y": 43, "w": 15, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Grade", "binding": null, "locked": false },
      { "id": "el_grade_val", "type": "text", "x": 172, "y": 43, "w": 23, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "Grade", "binding": "student.grade", "locked": false },

      { "id": "el_examno_lbl", "type": "text", "x": 15, "y": 50, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Exam Number", "binding": null, "locked": false },
      { "id": "el_examno_val", "type": "text", "x": 46, "y": 50, "w": 40, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.examNo", "locked": false },
      { "id": "el_seatno_lbl", "type": "text", "x": 95, "y": 50, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Seat No.", "binding": null, "locked": false },
      { "id": "el_seatno_val", "type": "text", "x": 117, "y": 50, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.seatNo", "locked": false },

      { "id": "el_venue_lbl", "type": "text", "x": 15, "y": 57, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Venue", "binding": null, "locked": false },
      { "id": "el_venue_val", "type": "text", "x": 36, "y": 57, "w": 60, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.venue", "locked": false },
      { "id": "el_hall_lbl", "type": "text", "x": 100, "y": 57, "w": 20, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Hall/Room", "binding": null, "locked": false },
      { "id": "el_hall_val", "type": "text", "x": 125, "y": 57, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.hall", "locked": false },

      { "id": "el_dates_lbl", "type": "text", "x": 15, "y": 64, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 9, "bold": true, "fontColor": "#333333" }, "content": "Exam Period", "binding": null, "locked": false },
      { "id": "el_start_val", "type": "text", "x": 46, "y": 64, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.startDate", "locked": false },
      { "id": "el_dates_sep", "type": "text", "x": 76, "y": 64, "w": 8, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111", "align": "center" }, "content": "to", "binding": null, "locked": false },
      { "id": "el_end_val", "type": "text", "x": 84, "y": 64, "w": 30, "h": 5, "rotation": 0, "z": 2,
        "style": { "fontSize": 10.5, "fontColor": "#111111" }, "content": "—", "binding": "exam.endDate", "locked": false },

      { "id": "el_subjects_table", "type": "table", "x": 15, "y": 74, "w": 180, "h": 150, "rotation": 0, "z": 2,
        "style": { "borderColor": "#444444", "borderWidth": 1 },
        "content": null, "binding": "subjects", "locked": false,
        "table": {
          "columns": [
            { "key": "name", "label": "Subject", "width": 90, "align": "left" },
            { "key": "date", "label": "Date", "width": 45, "align": "center" },
            { "key": "time", "label": "Time", "width": 45, "align": "center" }
          ],
          "showHeader": true,
          "headerStyle": { "fontColor": "#ffffff", "bg": "#1B5E3A", "bold": true, "fontSize": 9 },
          "rowStyle": { "fontSize": 9.5 },
          "stripeColor": "#f4f7f5",
          "emptyText": "No subjects registered"
        } },

      { "id": "el_footer_rule", "type": "shape", "x": 15, "y": 250, "w": 180, "h": 0.4, "rotation": 0, "z": 1,
        "style": { "bg": "#cfd8dc" }, "content": null, "binding": null, "locked": false },
      { "id": "el_qr", "type": "qrcode", "x": 15, "y": 253, "w": 22, "h": 22, "rotation": 0, "z": 2,
        "style": { "bg": "#ffffff", "borderColor": "#cfd8dc", "borderWidth": 1 },
        "content": null, "binding": "qr.verifyUrl", "locked": false },
      { "id": "el_verify", "type": "text", "x": 40, "y": 253, "w": 155, "h": 22, "rotation": 0, "z": 2,
        "style": { "fontSize": 8.5, "fontColor": "#666666", "align": "left", "lineHeight": 1.5 },
        "content": "Verify online", "binding": null, "locked": false }
    ],
    "version": 1, "status": "draft", "lockedBy": null, "lockedAt": null,
    "createdAt": "2026-07-25T00:00:00Z", "updatedAt": "2026-07-25T00:00:00Z"
  }
};

/* Idempotent: inserts a GLOBAL row for every STARTER_TEMPLATES entry
   whose fixed id isn't already present in DB.templates. Never touches
   or overwrites a GLOBAL row that already exists (a school may have
   nothing else queued to touch it, but if some future admin tool ever
   edits a GLOBAL row in place, re-seeding on next boot must not stomp
   that edit). Returns true if it added anything, so the caller knows
   whether a persist is needed. */
function seedGlobalStarterTemplates(DB){
  DB.templates = DB.templates || [];
  let added = false;
  Object.keys(STARTER_TEMPLATES).forEach(docType=>{
    const starter = STARTER_TEMPLATES[docType];
    if (!DB.templates.some(t=>t.id === starter.id)){
      const row = JSON.parse(JSON.stringify(starter));
      row.createdAt = row.updatedAt = new Date().toISOString();
      DB.templates.push(row);
      added = true;
    }
  });
  return added;
}

/* Shared by "Duplicate" (source = one of my own templates) and "start
   from a GLOBAL starter" (source = a STARTER_TEMPLATES/GLOBAL row) --
   both are "take this design, give it a fresh identity scoped to my
   school, as an editable draft" and nothing else should differ between
   them. Never copies status/lock/default-flag forward: a duplicate is
   always a brand-new, unlocked, non-default draft regardless of what
   its source was. */
function cloneTemplateForSchool(source, schoolId, nameOverride){
  const clone = JSON.parse(JSON.stringify(source));
  clone.id = "TPL_" + Math.random().toString(36).slice(2,9);
  clone.schoolId = schoolId;
  clone.name = nameOverride || (source.name + " (copy)");
  clone.isDefaultForDocType = false;
  clone.status = "draft";
  clone.lockedBy = null;
  clone.lockedAt = null;
  clone.version = 1;
  clone.createdAt = clone.updatedAt = new Date().toISOString();
  return clone;
}

/* ---- Table element (§4.1, added Phase 5.5) ----
   `el.binding` is resolved exactly like every other element type -- a
   single dot-path into `data` -- the only difference is the resolved
   value is expected to be an array of row objects rather than a
   scalar. `el.table` holds the structural config a scalar element has
   no use for: which row keys become which columns, in what order, and
   how the header/body rows are styled. Column-level typography is
   deliberately its own thing (headerStyle/rowStyle) rather than reusing
   el.style, the same way template.theme is a sibling of the flat
   fields rather than folded into them -- a table has two visually
   distinct zones (header, body) that a single style object can't
   express, where every other element type only ever has one. */
function renderTableElement(el, data, outerCss){
  const t = el.table || {};
  const columns = t.columns || [];
  const rows = resolveBinding(data, el.binding);
  const headerCss = styleToCss(Object.assign({ bold:true, fontSize:10 }, t.headerStyle||{}));
  const rowCss = styleToCss(Object.assign({ fontSize:9 }, t.rowStyle||{}));
  const cellPad = "padding:2px 4px;box-sizing:border-box;overflow:hidden;overflow-wrap:anywhere;word-break:break-word;";

  const totalMm = columns.reduce((s,c)=>s+(c.width||0), 0) || 1;
  const colWidthPct = columns.map(c => (c.width||0) / totalMm * 100);
  const colCss = i => `width:${(colWidthPct[i]||(100/Math.max(columns.length,1))).toFixed(2)}%;text-align:${columns[i].align||"left"};`;

  if (!Array.isArray(rows) || rows.length === 0){
    const emptyText = t.emptyText != null ? t.emptyText : "No data";
    return `<div class="tpl-el tpl-table" style="${outerCss}"><div style="${cellPad}color:#8a978f;font-style:italic;">${escSchema(emptyText)}</div></div>`;
  }

  const headerRow = (t.showHeader === false) ? "" : `<tr>${columns.map((c,i)=>
    `<th style="${cellPad}${colCss(i)}${headerCss}">${escSchema(c.label||c.key)}</th>`).join("")}</tr>`;

  const stripeColor = t.stripeColor || null;
  const bodyRows = rows.map((row,ri)=>{
    const bg = (stripeColor && ri % 2 === 1) ? `background:${stripeColor};` : "";
    return `<tr>${columns.map((c,i)=>
      `<td style="${cellPad}${colCss(i)}${rowCss};${bg}">${escSchema(row ? row[c.key] : "")}</td>`).join("")}</tr>`;
  }).join("");

  return `<div class="tpl-el tpl-table" style="${outerCss}"><table style="width:100%;height:100%;border-collapse:collapse;table-layout:fixed;">${headerRow}${bodyRows}</table></div>`;
}

/* Generic renderer for §4 template rows. Walks elements[], resolves each
   binding against `data` (falling back to literal `content`), and
   absolute-positions every element on a page sized from
   template.pageSize/orientation. Understands text | image | qrcode |
   shape | table (added Phase 5.5, see §4.1); barcode remains a no-op
   until a doc type that needs it is migrated -- unknown types are
   skipped rather than thrown, so a partially-specified template still
   renders the rest of itself. */
function renderFromSchema(template, data){
  if (!template) return "";
  const pxPerMm = template.pageSize === "CR80" ? SCHEMA_PX_PER_MM_CR80 : 3.7795; // 96dpi fallback for A4/Letter
  const mm2px = mm => Math.round(mm * pxPerMm * 100) / 100;
  let w, h;
  if (template.pageSize === "CR80") { w = 336; h = 212; }
  else if (template.pageSize && typeof template.pageSize === "object") { w = mm2px(template.pageSize.w); h = mm2px(template.pageSize.h); }
  else {
    // Named paper sizes in *portrait* mm; swapped below for landscape.
    // temis-print-shared.css's four @page rules (A4/Letter x
    // portrait/landscape) have always assumed this function hands back a
    // correctly-oriented container -- until this fix it only ever
    // produced the portrait box regardless of template.orientation,
    // silently clipping the right-hand ~30% of any landscape template
    // (overflow:hidden, below). Confirmed by rendering the certificate
    // starter -- the only landscape starter template -- and screenshotting
    // the actual output. "Letter" was also being silently treated as A4;
    // fixed at the same time since it's the same lookup.
    const portraitMm = (template.pageSize === "Letter") ? {w:215.9,h:279.4} : {w:210,h:297};
    w = mm2px(portraitMm.w); h = mm2px(portraitMm.h);
  }
  if (template.orientation === "landscape" && template.pageSize !== "CR80" && !(template.pageSize && typeof template.pageSize === "object")) {
    const t = w; w = h; h = t; // CR80 has no orientation concept (fixed badge size); a custom {w,h} object is authored exactly as given, per the print-CSS comment on that case
  }

  const bg = (template.theme && template.theme.bgColor) || "#ffffff";
  const elementsHtml = (template.elements||[]).map(el=>{
    const left = mm2px(el.x), top = mm2px(el.y), ew = mm2px(el.w), eh = mm2px(el.h);
    const rot = el.rotation ? `transform:rotate(${el.rotation}deg);` : "";
    const pos = `position:absolute;left:${left}px;top:${top}px;width:${ew}px;height:${eh}px;z-index:${el.z||1};${rot}`;
    const css = pos + styleToCss(el.style);
    if (el.type === "text"){
      let bound = resolveBinding(data, el.binding);
      /* Roadmap Phase 2/3: "never silently truncate names". Every starter template (and every school copy
         cloned from one) has a single "Student Name" box bound to student.first, with no surname box
         anywhere, so every schema-driven ID card / report card / transcript / certificate / exam slip
         printed "Aisha" instead of "Aisha Musa". Existing rows can't be rewritten (no destructive
         migration), so: a box bound to X.first shows "first last" UNLESS the template has its own
         X.last box (e.g. the admission letter's separate First / Last fields). */
      if (typeof el.binding === "string" && /^(student|staff)\.first$/.test(el.binding)) {
        const grp = el.binding.split(".")[0], lastKey = grp + ".last";
        const hasOwnLast = (template.elements || []).some(e => e && e.binding === lastKey);
        const lastVal = resolveBinding(data, lastKey);
        if (!hasOwnLast && bound && lastVal) bound = bound + " " + lastVal;
      }
      const value = (bound !== undefined && bound !== null && bound !== "") ? bound : el.content;
      return `<div class="tpl-el tpl-text" style="${css};overflow-wrap:anywhere;word-break:break-word">${escSchema(value)}</div>`;
    }
    if (el.type === "image"){
      const src = resolveBinding(data, el.binding);
      if (!src) return `<div class="tpl-el tpl-image-placeholder" style="${css};display:flex;align-items:center;justify-content:center;background:#ffffffdd;">&nbsp;</div>`;
      return `<div class="tpl-el tpl-image" style="${css}"><img src="${escSchema((typeof safeUrl==="function"?safeUrl(src):src)||"")}" style="width:100%;height:100%;object-fit:cover" /></div>`;
    }
    if (el.type === "qrcode"){
      const url = resolveBinding(data, el.binding) || el.content || "";
      let svg = "";
      try { svg = (typeof QR !== "undefined") ? QR.toSVG(url, 3, 4) : ""; } catch(e){ svg = ""; }
      return `<div class="tpl-el tpl-qr" style="${css};background:#fff;">${svg}</div>`;
    }
    if (el.type === "shape"){
      // Plain rect/divider: bg + border come entirely from styleToCss(el.style).
      return `<div class="tpl-el tpl-shape" style="${css}"></div>`;
    }
    if (el.type === "table"){
      return renderTableElement(el, data, css);
    }
    return ""; // barcode: not needed until a doc type using it is migrated
  }).join("");

  const bgImage = (template.background && template.background.image) ? `background-image:url(${escSchema((typeof safeUrl==="function"?safeUrl(template.background.image):template.background.image)||"")});background-size:cover;` : "";
  /* data-pagesize/data-orientation (Phase 7, §7 Export): pure metadata,
     never read by renderFromSchema() itself or by anything in this
     file -- they exist solely so index-2.html's print CSS can select
     the right physical-size correction (CR80's scale fix, A4/Letter's
     zero-margin @page) without either file re-deriving pageSize from
     the template a second time. A custom {w,h,unit} pageSize object
     (§4) has no named @page rule to target yet -- data-pagesize is
     omitted for those, same "extend when a real doc type needs it"
     precedent Phase 4.5 set for the table element; such a template
     still renders and prints, just without a page-size-specific fix. */
  const pageSizeAttr = (typeof template.pageSize === "string") ? ` data-pagesize="${escSchema(template.pageSize)}"` : "";
  const orientationAttr = ` data-orientation="${escSchema(template.orientation || "portrait")}"`;
  return `<div class="tpl-render"${pageSizeAttr}${orientationAttr} style="position:relative;width:${w}px;height:${h}px;overflow:hidden;background:${bg};${bgImage}">${elementsHtml}</div>`;
}

/* Phase 7 (§7 Export): synthetic, obviously-fake render data for the
   designer's own Print Preview only -- never used by index-2.html's
   real §6.4 seams, which always pass an actual student/school. The
   designer has no session-scoped student to borrow (unlike index-2.html's
   pages, which are always opened for a specific student/result), and
   shouldn't need a real one on file just to proof a layout, so this
   hand-authors one clearly-labeled fake student and routes it through
   the exact same buildXRenderData() functions every real seam already
   uses -- no third data path, no risk of the preview and the real
   render disagreeing on shape. */
function buildPreviewRenderData(docType, school){
  const student = { first:"Aisha", last:"Sample", usi:"NG-PREVIEW-000000",
    grade:"Grade 4", sex:"F", dob:"01-01-2015", photo:null };
  const sch = school || { name:"Sample School", motto:"Knowledge and Discipline", address:"", logo:null, headSignature:null, stamp:null };
  const common = { issuedDate:"25-07-2026", validThru:"31-08-2027", verifyUrl:"https://example.org/verify/PREVIEW" };
  if (docType === "reportCard"){
    const subjects = [
      { name:"Mathematics", ca1:8, ca2:9, ca3:7, exam:58, total:82, grade:"A", remark:"Excellent" },
      { name:"English Studies", ca1:7, ca2:8, ca3:8, exam:52, total:75, grade:"B", remark:"Very Good" }
    ];
    return buildReportCardRenderData(student, sch, Object.assign({}, common, {
      position:"1st of 32", average:"78.5%", classAverage:"64.2%", termLabel:"Term 2", year:"",
      status:"OFFICIAL", certHash:"RC-PREVIEW1234", subjects: subjects
    }));
  }
  if (docType === "transcript"){
    const rows = [
      { term:"Term 1", grade:"Grade 4", subject:"Mathematics", total:82, gradeCol:"A" },
      { term:"Term 2", grade:"Grade 4", subject:"Mathematics", total:79, gradeCol:"B" }
    ];
    return buildTranscriptRenderData(student, sch, Object.assign({}, common, { certHash:"TR-PREVIEW1234", rows: rows }));
  }
  if (docType === "certificate"){
    return buildCertificateRenderData(student, sch, Object.assign({}, common, { stage:"LOWER BASIC EDUCATION", certNo:"NG-XX-GRD-2027-0000000" }));
  }
  if (docType === "staffIdCard"){
    const staff = { first:"Musa", last:"Sample", code:"STAFF-PREVIEW-0000", sex:"M", dob:"01-01-1985",
      qualification:"B.Ed", employment:"PERMANENT", trcn:"TRCN/PREVIEW/0000", appointed:"01-09-2015", photo:null };
    return buildStaffIdCardRenderData(staff, sch, common);
  }
  if (docType === "examSlip"){
    const subjects = [
      { name:"Mathematics", date:"2026-07-27", time:"9:00 AM – 11:00 AM" },
      { name:"English Studies", date:"2026-07-27", time:"12:00 PM – 2:00 PM" },
      { name:"Basic Science and Technology", date:"2026-07-28", time:"9:00 AM – 11:00 AM" }
    ];
    return buildExamSlipRenderData(student, sch, Object.assign({}, common, {
      venue:"Sample Hall", hall:"Hall A", startDate:"2026-07-27", endDate:"2026-07-31",
      term:"Term 2", examNo:"EX-PREVIEW01", seatNo:"001", subjects: subjects
    }));
  }
  // Integration Step 1: feeReceipt preview branch removed here — Fee
  // Payment is excluded entirely from this integration.
  return buildRenderData(student, sch, common); // idCard, admissionLetter
}

/* =================================================================
   Roadmap Phase 2 — fit pass ("Render → Measure → Fit → Validate")
   renderFromSchema() builds fixed-size absolutely-positioned boxes, so long
   real-world content (a 100-character school name, an 80-character student
   name, a 40-subject report card) used to spill out of its box or run off the
   bottom of the page and get cut by the page's overflow:hidden — silently.
   This is NOT a second renderer: it post-processes the DOM that
   renderFromSchema() produced. Rules:
     · text: wrap (CSS, above), then shrink in 0.5px steps down to
       max(6px, 55% of the authored size). Never truncate. If it still does
       not fit, it stays fully visible and is flagged data-fit-overflow="1"
       so TemisFit.report() / the designer / tests can surface it.
     · table: rows that do not fit are continued on following pages with the
       header row repeated. Nothing is dropped.
   It runs automatically (MutationObserver) for every page any seam inserts,
   again when a hidden page first gets a size, and before printing. */
var TemisFit = (function () {
  var MIN_SCALE = 0.55, MIN_PX = 6, STEP = 0.5, BOTTOM_MARGIN = 24, TOP_MARGIN = 38;
  function over(el) { return (el.scrollHeight - el.clientHeight > 1) || (el.scrollWidth - el.clientWidth > 1); }
  function fitText(el) {
    if (!over(el)) return true;
    var orig = parseFloat(getComputedStyle(el).fontSize) || 12;
    var min = Math.max(MIN_PX, orig * MIN_SCALE), size = orig;
    while (size > min && over(el)) { size -= STEP; el.style.fontSize = size + "px"; }
    if (over(el)) { el.setAttribute("data-fit-overflow", "1"); return false; }
    el.setAttribute("data-fit-shrunk", orig + ">" + size);
    return true;
  }
  function splitTable(page, box) {
    var table = box.querySelector("table"); if (!table) return;
    var rows = Array.prototype.slice.call(table.rows);
    var hasHead = rows.length && rows[0].querySelector("th");
    var head = hasHead ? rows[0] : null, body = hasHead ? rows.slice(1) : rows;
    var pr = page.getBoundingClientRect();
    var limit = Math.min(box.getBoundingClientRect().bottom, pr.bottom - BOTTOM_MARGIN);
    if (table.getBoundingClientRect().bottom <= limit + 0.5) return;
    var keep = 0;
    for (var i = 0; i < body.length; i++) { if (body[i].getBoundingClientRect().bottom <= limit + 0.5) keep = i + 1; else break; }
    if (keep < 1) keep = 1;                         // always make progress
    var rest = body.slice(keep);
    if (!rest.length) return;
    var shell = page.cloneNode(false);              // same size/background/theme, no children
    shell.setAttribute("data-continuation", "1"); shell.setAttribute("data-fit", "1");
    var nbox = box.cloneNode(false);
    nbox.style.top = TOP_MARGIN + "px"; nbox.style.height = "auto";
    var nt = table.cloneNode(false); nt.style.height = "auto";
    if (head) nt.appendChild(head.cloneNode(true));
    rest.forEach(function (r) { nt.appendChild(r); });
    nbox.appendChild(nt); shell.appendChild(nbox);
    var anchor = page; while (anchor.nextElementSibling && anchor.nextElementSibling.hasAttribute("data-continuation")) anchor = anchor.nextElementSibling;
    anchor.parentNode.insertBefore(shell, anchor.nextSibling);
    splitTable(shell, nbox);                        // continuation may itself overflow
  }
  function fitPage(page) {
    var r = page.getBoundingClientRect();
    if (!r.width || !r.height) return false;        // hidden: try again when visible / at print
    page.setAttribute("data-fit", "1");
    Array.prototype.slice.call(page.querySelectorAll(".tpl-text")).forEach(fitText);
    Array.prototype.slice.call(page.querySelectorAll(".tpl-table")).forEach(function (b) { splitTable(page, b); });
    return true;
  }
  var pending = typeof ResizeObserver !== "undefined" ? new ResizeObserver(function (entries) {
    entries.forEach(function (e) { if (e.target.hasAttribute("data-fit")) return; if (fitPage(e.target)) pending.unobserve(e.target); });
  }) : null;
  function run(root) {
    root = root || document;
    var pages = root.classList && root.classList.contains("tpl-render") ? [root] : Array.prototype.slice.call(root.querySelectorAll(".tpl-render"));
    pages.forEach(function (p) {
      if (p.hasAttribute("data-fit") || p.hasAttribute("data-nofit")) return;
      if (!fitPage(p) && pending) pending.observe(p);
    });
  }
  /* Everything that still could not be made to fit — for the designer's Validate step and tests. */
  function report(root) {
    root = root || document;
    return Array.prototype.slice.call(root.querySelectorAll('[data-fit-overflow="1"]')).map(function (el) {
      return { kind: "text-does-not-fit", text: (el.textContent || "").slice(0, 60) };
    });
  }
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
    var start = function () {
      new MutationObserver(function (muts) {
        muts.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, function (n) {
          if (n.nodeType === 1 && (n.classList.contains("tpl-render") || n.querySelector(".tpl-render"))) run(n);
        }); });
      }).observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener("beforeprint", function () { run(document); });
    };
    if (document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start);
  }
  return { run: run, report: report, fitText: fitText };
})();
if (typeof window !== "undefined") window.TemisFit = TemisFit;

/* =================================================================
   HTML sanitizer — closes residual XSS from rich text (Quill, AI notes,
   question stems, template body HTML, officialDocumentHTML).
   Allowlist-only: no scripts, no event handlers, no javascript: URLs.
   ================================================================= */
(function (global) {
  var ALLOWED_TAGS = {
    P:1, BR:1, STRONG:1, B:1, EM:1, I:1, U:1, S:1, SUB:1, SUP:1,
    UL:1, OL:1, LI:1, H1:1, H2:1, H3:1, H4:1, H5:1, H6:1,
    SPAN:1, DIV:1, TABLE:1, THEAD:1, TBODY:1, TR:1, TH:1, TD:1,
    A:1, IMG:1, BLOCKQUOTE:1, HR:1, CODE:1, PRE:1
  };
  var ALLOWED_ATTR = {
    HREF:1, SRC:1, ALT:1, TITLE:1, CLASS:1, COLSPAN:1, ROWSPAN:1,
    WIDTH:1, HEIGHT:1, ALIGN:1, START:1, TYPE:1
  };

  function safeUrl(u) {
    if (u == null || u === "") return "";
    var s = String(u).trim();
    if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(s)) return s;
    if (/^https?:\/\//i.test(s) || s.startsWith("/") || s.startsWith("./")) return s;
    if (/^mailto:/i.test(s) && !/[<>"']/.test(s)) return s;
    return "";
  }

  function sanitizeHtml(dirty) {
    if (dirty == null || dirty === "") return "";
    var str = String(dirty);
    if (typeof DOMPurify !== "undefined" && DOMPurify.sanitize) {
      try {
        return DOMPurify.sanitize(str, {
          ALLOWED_TAGS: ["p","br","strong","b","em","i","u","s","sub","sup","ul","ol","li","h1","h2","h3","h4","h5","h6","span","div","table","thead","tbody","tr","th","td","a","img","blockquote","hr","code","pre"],
          ALLOWED_ATTR: ["href","src","alt","title","class","colspan","rowspan","width","height","align","start","type","data-latex"],
          ALLOW_DATA_ATTR: false
        });
      } catch (e) {}
    }
    // Fast path: pure text
    if (str.indexOf("<") === -1) {
      return str.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    }
    var doc;
    try {
      doc = new DOMParser().parseFromString("<div id=\"__temis_san_root\">" + str + "</div>", "text/html");
    } catch (e) {
      return str.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    }
    var root = doc.getElementById("__temis_san_root");
    if (!root) return "";

    function walk(node) {
      var children = Array.prototype.slice.call(node.childNodes);
      for (var i = 0; i < children.length; i++) {
        var child = children[i];
        if (child.nodeType === 8) { // comment
          child.parentNode.removeChild(child);
          continue;
        }
        if (child.nodeType === 3) continue; // text
        if (child.nodeType !== 1) {
          child.parentNode.removeChild(child);
          continue;
        }
        var tag = child.tagName;
        if (!ALLOWED_TAGS[tag]) {
          // unwrap: keep children
          while (child.firstChild) node.insertBefore(child.firstChild, child);
          node.removeChild(child);
          continue;
        }
        // strip disallowed attrs
        var attrs = Array.prototype.slice.call(child.attributes || []);
        for (var a = 0; a < attrs.length; a++) {
          var name = attrs[a].name;
          var lname = name.toLowerCase();
          if (lname.indexOf("on") === 0) {
            child.removeAttribute(name);
            continue;
          }
          if (!ALLOWED_ATTR[name.toUpperCase()] && lname !== "class") {
            child.removeAttribute(name);
            continue;
          }
          if (lname === "href" || lname === "src") {
            var ok = safeUrl(child.getAttribute(name));
            if (!ok) child.removeAttribute(name);
            else child.setAttribute(name, ok);
          }
          if (lname === "style") {
            child.removeAttribute(name); // no inline style from untrusted HTML
          }
        }
        walk(child);
      }
    }
    walk(root);
    return root.innerHTML;
  }

  global.sanitizeHtml = sanitizeHtml;
  global.safeUrl = global.safeUrl || safeUrl;
  // Prefer sanitizer for any trusted-looking HTML fields
  global.sanitizeOrEsc = function (s, asHtml) {
    if (asHtml) return sanitizeHtml(s);
    if (typeof global.esc === "function") return global.esc(s);
    return String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  };
})(typeof window !== "undefined" ? window : globalThis);

