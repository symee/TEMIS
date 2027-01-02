/* ai-questions.js — shared TEMIS AI Question Set engine.
   =========================================================================
   Loaded by BOTH index.html (the full-page "AI Questions" module) and
   exam-editor.html (the in-editor "AI Question Sets" section of the AI
   panel) via a plain <script src="ai-questions.js"> tag in each file.
   AUTHORED 2026-08-18 in response to an explicit request: exam-editor.html
   is meant to have its OWN generate/review/import UI (not just a link
   back to index.html), but the two must never become two independently
   maintained copies of the same feature — a bug fix or behavior change
   made here is automatically live in both places, because both places
   call these exact functions rather than each defining their own.

   WHAT THIS FILE OWNS: the AI_QUESTION_SETS_CACHE data, talking to the
   backend (/ai/question-sets/...), the generate-request validation/body
   assembly, the review (approve/reject) call, and the "turn a generated
   question or note into something the Exam Editor's card format
   understands" mapping (aiQuestionToEditorPayload/aiNoteToEditorPayload).

   WHAT THIS FILE DOES NOT OWN: how any of this is actually PAINTED to
   the screen. index.html's pgAIQuestions()/viewAIQuestionSet() and
   exam-editor.html's renderAIQuestionSetsPanel()/openAISetModal() stay
   separate on purpose — the two hosts have genuinely different page
   shells (a full SPA page with openModal()/render() vs a rail-panel with
   its own lightweight modal), and forcing identical markup through a
   shared template would fight both of them. Sharing the LOGIC while
   letting each host keep native-feeling PRESENTATION is the actual goal
   here, not literal one-copy-of-everything.

   DEPENDENCIES this file assumes the host page has ALREADY defined
   before this script tag runs (both index.html and exam-editor.html
   independently provide all of these, under these exact names):
     - async function apiRequest(path, {method, body})
     - function toast(message, type?, duration?)
   Neither `esc`/`esc_` nor `session` is assumed — see escAI()/
   sessionRoleAI() below, which are self-contained instead of reaching
   for whichever host-specific name might or might not exist.
   ========================================================================= */

/* AI_QUESTION_SETS_CACHE: NOT part of either host's offline/local data
   (index.html's DB.js IndexedDB store, or exam-editor.html's own draft
   IndexedDB) — this is a transient, lazily-fetched mirror of the
   backend's ai_question_sets table only, refreshed on demand via
   loadAIQuestionSets(). Genuinely online-only, same as the rest of this
   feature; there is no offline mode for AI generation. */
let AI_QUESTION_SETS_CACHE = null;

/* AI_REVIEW_ROLES: who may approve/reject a generated set. Matches the
   backend's own APPROVE_ROLES in aiQuestionSet.controller.js exactly —
   approving AI-generated content before it's usable is a school-academic-
   leadership judgment call, not a platform-admin one (SUPER_ADMIN/ADMIN
   deliberately excluded, same reasoning PAPER_APPROVAL_ROLES in
   questionPaper.controller.js/index.html uses for exam paper review). */
const AI_REVIEW_ROLES = ["PRINCIPAL", "DIRECTOR"];

/* AI_NOTE_QUESTION_VERBS / aiNoteToEditorPayload(): see that function's
   own comment below for the full reasoning — kept together with
   aiQuestionToEditorPayload() since both produce the exact payload shape
   exam-editor.html's addQuestion()/consumeImportedAIQuestion(s)()/
   applyImportedAIQuestion() expect. */
const AI_NOTE_QUESTION_VERBS = ["Explain", "Discuss", "Describe", "Outline"];

/* escAI(): a self-contained HTML escaper, deliberately NOT reaching for
   index.html's `esc` or exam-editor.html's `esc_` — the two hosts named
   this differently, and guessing which one is present with a typeof
   check would be one more thing to keep in sync. This one-liner is
   cheap enough to just always have its own copy here. */
const escAI = s => String(s == null ? "" : s).replace(/[&<>"'`]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));

/* sessionRoleAI(): reads the same 'temis.session' blob index.html writes
   on login (sessionStorage if not "remember me", localStorage if it is),
   the same convention exam-editor.html's own getSessionRole() (paper
   review) already relies on. Used only to decide what to SHOW (the
   Approve/Reject controls) — never a security boundary; the backend
   enforces AI_REVIEW_ROLES independently regardless of what this
   returns. */
function sessionRoleAI() {
  try {
    const raw = sessionStorage.getItem("temis.session") || localStorage.getItem("temis.session");
    const parsed = raw ? JSON.parse(raw) : null;
    return (parsed && parsed.role) || (typeof session !== "undefined" && session && session.role) || "";
  } catch (e) {
    return (typeof session !== "undefined" && session && session.role) || "";
  }
}
function sessionUserIdAI() {
  /* Prefer JWT sub/id (UUID) — matches ai_question_sets.created_by. */
  try {
    const token = (typeof getApiToken === "function" && getApiToken())
      || sessionStorage.getItem("temis.apiToken")
      || ""
      || "";
    if (token && token.split(".").length >= 2) {
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload.id || payload.sub) return String(payload.id || payload.sub);
    }
  } catch (e) {}
  try {
    const raw = sessionStorage.getItem("temis.session") || localStorage.getItem("temis.session");
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && (parsed.id || parsed.userId)) return String(parsed.id || parsed.userId);
  } catch (e) {}
  return "";
}
/* Leadership roles that may see all school AI sets (matches backend AI_LEADERSHIP_ROLES). */
const AI_LEADERSHIP_ROLES = ["DIRECTOR", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
function filterAISetsForViewer(rows) {
  if (!Array.isArray(rows)) return [];
  const role = sessionRoleAI();
  /* Backend already scopes teachers to own sets. Client filter is defense-in-depth
     using JWT user id; if id unknown, trust API response as-is. */
  if (AI_LEADERSHIP_ROLES.includes(role)) return rows;
  const uid = sessionUserIdAI();
  if (!uid) return rows;
  return rows.filter(r => {
    if (!r) return false;
    if (r.created_by === uid) return true;
    if (r.status === "APPROVED") return true;
    return false;
  });
}

/* loadAIQuestionSets(): fetches this account's visible ai_question_sets
   rows via apiRequest (so it gets the same silent-token-refresh-on-401
   handling every other apiRequest call already gets — index.html's
   PREVIOUS version of this function used a raw fetch()+manual headers
   and did NOT get that benefit; folding it into apiRequest here is a
   real, if incidental, fix). onDone is a callback the HOST supplies to
   re-render ITS OWN UI (index.html passes render(), exam-editor.html
   passes renderAIQuestionSetsPanel()) — this file has no opinion on how
   either host repaints itself. */
async function loadAIQuestionSets(onDone) {
  try {
    const res = await apiRequest("/ai/question-sets");
    const raw = (res && res.ok && res.data) ? res.data : [];
    /* Client-side mirror of backend isolation (teachers: own + APPROVED). */
    AI_QUESTION_SETS_CACHE = typeof filterAISetsForViewer === "function" ? filterAISetsForViewer(raw) : raw;
  } catch (e) {
    AI_QUESTION_SETS_CACHE = [];
  }
  if (typeof onDone === "function") onDone();
}

/* buildAIGenerateBody(): pure validation + request-body assembly, no DOM
   reads and no network call — the exact logic index.html's own
   generateAIQuestionSet() used to have inline, factored out so
   exam-editor.html's own generate form (different field IDs, same
   underlying shape) can call this too instead of re-deriving the
   OBJECTIVE/ESSAY/MIXED-from-two-counts rule and the NOTES-requestedCount
   special case a second, possibly-inconsistent way. Returns
   {ok:true, body} or {ok:false, error} — the caller decides how to
   surface `error` (toast, inline text, whatever fits its own UI). */
function buildAIGenerateBody({ schoolId, subject, grade, term, contentType, scheme, objCount, essayCount, difficulty }) {
  if (!schoolId) return { ok: false, error: "No school context for this account" };
  subject = (subject || "").trim();
  grade = (grade || "").trim();
  scheme = (scheme || "").trim();
  if (!subject || !grade) return { ok: false, error: "Subject and grade are required" };
  if (scheme.length < 20) return { ok: false, error: "Scheme of work looks too short to generate anything meaningful from" };
  const body = { schoolId, subject, grade, term: term || undefined, contentType, schemeOfWork: scheme };
  if (contentType === "NOTES") {
    body.requestedCount = 10;
  } else {
    // Question format is derived from the two count fields, not chosen
    // directly - "0 essay" means objective-only, "0 objective" means
    // essay-only, both >0 means an exact MIXED split.
    const objN = +objCount || 0;
    const essayN = +essayCount || 0;
    if (!objN && !essayN) return { ok: false, error: "Enter at least one of Objective Questions or Essay Questions" };
    if (objN && essayN) {
      body.questionFormat = "MIXED";
      body.requestedObjectiveCount = objN;
      body.requestedEssayCount = essayN;
    } else if (objN) {
      body.questionFormat = "OBJECTIVE";
      body.requestedCount = objN;
    } else {
      body.questionFormat = "ESSAY";
      body.requestedCount = essayN;
    }
    body.difficulty = difficulty;
  }
  return { ok: true, body };
}

/* submitAIGenerate(): the actual POST, wrapped so both hosts get an
   identical normalized result shape instead of each re-deriving "what
   does a countMismatch response look like" independently. `record` is
   the full created ai_question_sets row (generated_content still a JSON
   string, same shape AI_QUESTION_SETS_CACHE entries already have) so a
   caller that needs the content immediately — exam-editor.html's own
   direct-insert "Generate Questions" quick action, see
   generateFromScheme() — doesn't have to wait on a follow-up
   loadAIQuestionSets() round-trip just to read back what it was just
   handed. Does not touch AI_QUESTION_SETS_CACHE itself — callers that
   DO want the cache refreshed (the reviewable-set flow) follow up with
   loadAIQuestionSets(onDone) the same way index.html's original
   generateAIQuestionSet() always did. */
/* CRITICAL FIX (2026-08-20): prevent double-tap / duplicate generation.
   Single in-flight lock shared by all hosts that call submitAIGenerate. */
let _aiGenerateInFlight = false;

/* Full-screen wait overlay while AI generation runs (can take 15–60s).
   Shared by index.html AI page and exam-editor.html so both show the same UI. */
function ensureAIWaitStyles() {
  if (document.getElementById('temis-ai-wait-styles')) return;
  const s = document.createElement('style');
  s.id = 'temis-ai-wait-styles';
  s.textContent = [
    '#temis-ai-wait{position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;-webkit-tap-highlight-color:transparent}',
    '#temis-ai-wait .temis-ai-wait-card{background:var(--card,#fff);color:var(--ink,#111);border-radius:16px;padding:28px 24px;max-width:340px;width:100%;text-align:center;box-shadow:0 16px 48px rgba(0,0,0,.25)}',
    '#temis-ai-wait .temis-ai-wait-spin{width:48px;height:48px;margin:0 auto 16px;border:3.5px solid rgba(0,128,64,.15);border-top-color:var(--green,#1a7f4b);border-radius:50%;animation:temisAiSpin .8s linear infinite}',
    '#temis-ai-wait .temis-ai-wait-title{font-size:17px;font-weight:800;margin:0 0 8px;color:var(--green-dark,#0d5c38)}',
    '#temis-ai-wait .temis-ai-wait-sub{font-size:13.5px;line-height:1.45;color:var(--muted,#666);margin:0}',
    '#temis-ai-wait .temis-ai-wait-hint{font-size:12px;color:var(--muted,#888);margin:14px 0 0;line-height:1.4}',
    '@keyframes temisAiSpin{to{transform:rotate(360deg)}}'
  ].join('\n');
  document.head.appendChild(s);
}
function showAIWaitOverlay(opts) {
  opts = opts || {};
  ensureAIWaitStyles();
  hideAIWaitOverlay();
  const el = document.createElement('div');
  el.id = 'temis-ai-wait';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-busy', 'true');
  el.setAttribute('aria-live', 'assertive');
  const title = opts.title || 'Generating questions…';
  const sub = opts.sub || 'Please wait. TEMIS is calling the AI provider. This can take up to a minute.';
  const hint = opts.hint || 'Do not close this page or tap Generate again.';
  el.innerHTML = '<div class="temis-ai-wait-card">' +
    '<div class="temis-ai-wait-spin" aria-hidden="true"></div>' +
    '<div class="temis-ai-wait-title"></div>' +
    '<p class="temis-ai-wait-sub"></p>' +
    '<p class="temis-ai-wait-hint"></p>' +
    '</div>';
  el.querySelector('.temis-ai-wait-title').textContent = title;
  el.querySelector('.temis-ai-wait-sub').textContent = sub;
  el.querySelector('.temis-ai-wait-hint').textContent = hint;
  document.body.appendChild(el);
  /* Disable generate buttons while waiting */
  document.querySelectorAll('#btn-generate-scheme, #btn-generate-aiset, button.btn-primary').forEach(function (btn) {
    if (btn.getAttribute('onclick') && String(btn.getAttribute('onclick')).indexOf('generateAI') >= 0 ||
        (btn.id && (btn.id.indexOf('generate') >= 0))) {
      btn.disabled = true;
      btn.setAttribute('data-ai-wait-disabled', '1');
    }
  });
  var genBtn = document.querySelector('button.btn-primary[onclick*="generateAIQuestionSet"]');
  if (genBtn) {
    genBtn.disabled = true;
    genBtn.setAttribute('data-ai-wait-disabled', '1');
  }
}
function hideAIWaitOverlay() {
  var el = document.getElementById('temis-ai-wait');
  if (el) el.remove();
  document.querySelectorAll('[data-ai-wait-disabled="1"]').forEach(function (btn) {
    btn.disabled = false;
    btn.removeAttribute('data-ai-wait-disabled');
  });
}


async function submitAIGenerate(body) {
  if (_aiGenerateInFlight) {
    return { ok: false, message: "Generation already in progress — please wait." };
  }
  _aiGenerateInFlight = true;
  showAIWaitOverlay({
    title: (typeof t === "function" && t("aiWaitTitle") !== "aiWaitTitle") ? t("aiWaitTitle") : "Generating questions…",
    sub: (typeof t === "function" && t("aiWaitSub") !== "aiWaitSub") ? t("aiWaitSub") : "Please wait. TEMIS is calling the AI provider. This can take up to a minute.",
    hint: (typeof t === "function" && t("aiWaitHint") !== "aiWaitHint") ? t("aiWaitHint") : "Do not close this page or tap Generate again."
  });
  try {
    const idempotencyKey = "ai-gen-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
    const res = await apiRequest("/ai/question-sets/generate", {
      method: "POST",
      body: Object.assign({}, body, { clientRequestId: idempotencyKey })
    });
    if (res && res.countMismatch) return { ok: true, message: "Draft ready, but counts didn't match exactly — check before review: " + res.countMismatch, countMismatch: res.countMismatch, record: res.data };
    return { ok: true, message: "Draft ready — review before use", record: res.data };
  } catch (e) {
    var msg = (typeof friendlyError === "function") ? friendlyError(e, "Generation failed") : ("Generation failed: " + (e && e.message ? e.message : e));
    return { ok: false, message: msg };
  } finally {
    _aiGenerateInFlight = false;
    hideAIWaitOverlay();
  }
}

/* reviewAIQuestionSetShared(): the approve/reject call itself (maker-
   checker enforced server-side independently — see
   aiQuestionSet.controller.js — this is UX convenience, not the actual
   safeguard). Confirmation/reason prompts stay with each host's own
   wrapper (reviewAIQuestionSet() in index.html, reviewAIQuestionSetPanel()
   in exam-editor.html) since confirm()/prompt() copy differs slightly
   per context; this function just takes the already-decided
   {approve, reviewNotes} and makes the call. */
async function reviewAIQuestionSetShared(id, approve, reviewNotes) {
  try {
    await apiRequest("/ai/question-sets/" + id + "/review", { method: "POST", body: { approve, reviewNotes: reviewNotes || "" } });
    return { ok: true, message: approve ? "Approved" : "Rejected" };
  } catch (e) {
    return { ok: false, message: "Could not save review: " + e.message };
  }
}

/* aiQuestionToEditorPayload(): the one place an AI-generated question
   (type/question/options/correctAnswerIndex/marks — see the schema note
   in aiQuestionGeneration.service.js) gets turned into the shape
   exam-editor.html's addQuestion()/consumeImportedAIQuestion(s)()/
   applyImportedAIQuestion() expect (type/html/marks/guidance/options).
   Shared by index.html's single- and whole-set import paths AND
   exam-editor.html's own in-place import (see buildEditorImportPayloads-
   ForSet() below) so none of the three ever quietly drift into a
   different mapping. */
function aiQuestionToEditorPayload(q) {
  return {
    type: q.type === "OBJECTIVE" ? "objective" : "essay",
    html: "<p>" + escAI(q.question || "") + "</p>",
    marks: q.marks || 1,
    // guidance is normally only populated for ESSAY by the AI (OBJECTIVE's
    // is meant to be null per that schema) but passed through as-is
    // either way rather than dropped, so a set that does carry it on an
    // OBJECTIVE question isn't silently discarded.
    guidance: q.guidance || "",
    options: q.options ? q.options.map((opt, i) => ({ text: opt, correct: i === q.correctAnswerIndex })) : null
  };
}

/* aiNoteToEditorPayload(): turns one generated STUDY NOTE ({heading,body})
   into an essay-type editor payload the same shape as
   aiQuestionToEditorPayload() produces, so a NOTES-type AI set is never a
   dead end for "pull this into the editor" the way a plain "nothing to
   import" message would leave it. Deliberately more than a blank essay
   card seeded with the heading:
   - the question stem is generated from the heading (varying the verb
     so a run of 10 notes doesn't produce 10 identical "Explain X"
     questions), not just the heading dropped in verbatim as a question;
   - the note's own body becomes the card's Marking guidance field, so
     whoever picks this up already has the source material to check an
     answer against, instead of an empty guidance box;
   - the topic field carries the heading through for filtering/search
     later (Question Bank, question nav);
   - marks are estimated from the body's length (roughly 1 mark per 40
     words, clamped 2–10) rather than a flat default.
   This is still explicitly a STARTING POINT, not a finished question —
   restoreAIDraftMarker() in exam-editor.html flags every card built this
   way as an unreviewed AI draft, same as any other AI-sourced content. */
function aiNoteToEditorPayload(note) {
  const heading = (note.heading || "").trim();
  const body = (note.body || "").trim();
  let verbIdx = 0;
  for (let i = 0; i < heading.length; i++) verbIdx = (verbIdx + heading.charCodeAt(i)) % AI_NOTE_QUESTION_VERBS.length;
  const isQuestionShaped = /^(what|why|how|when|where|who|which)\b/i.test(heading);
  const stem = isQuestionShaped
    ? escAI(heading.replace(/\?\s*$/, "")) + "?"
    : AI_NOTE_QUESTION_VERBS[verbIdx] + " " + escAI(heading) + ".";
  const wordCount = body ? body.split(/\s+/).filter(Boolean).length : 0;
  const marks = Math.max(2, Math.min(10, Math.round(wordCount / 40) || 5));
  return { type: "essay", html: "<p>" + stem + "</p>", marks, topic: heading.slice(0, 120), guidance: body, options: null };
}

/* buildEditorImportPayloadsForSet()/buildEditorImportPayloadForQuestion():
   given a set already in AI_QUESTION_SETS_CACHE, produce the editor-ready
   payload(s) — pure data, no navigation and no sessionStorage writes,
   since those two steps mean something different in each host:
     - index.html has to LEAVE the page (sessionStorage handoff +
       location.href to exam-editor.html — see editAIQuestionSetInExamEditor()/
       editAIQuestionInExamEditor() there, which call these and then do
       that handoff themselves);
     - exam-editor.html is ALREADY the editor, so its own
       importAISetIntoPaper()/importAIQuestionIntoPaper() (in the AI panel
       script) call these and apply the result directly to the paper via
       applyImportedAIQuestion(), no page navigation at all. */
function buildEditorImportPayloadsForSet(setId) {
  const r = (AI_QUESTION_SETS_CACHE || []).find(x => x.id === setId);
  if (!r) return { ok: false, message: "Not found" };
  let content; try { content = JSON.parse(r.generated_content || "null"); } catch (e) { content = null; }
  const questions = content && content.questions ? content.questions : null;
  const notes = content && content.notes ? content.notes : null;
  if (questions && questions.length) return { ok: true, payloads: questions.map(aiQuestionToEditorPayload), fromNotes: false, record: r };
  if (notes && notes.length) return { ok: true, payloads: notes.map(aiNoteToEditorPayload), fromNotes: true, record: r };
  return { ok: false, message: "No content to pull in yet (status: " + r.status + ")" };
}
function buildEditorImportPayloadForQuestion(setId, index) {
  const r = (AI_QUESTION_SETS_CACHE || []).find(x => x.id === setId);
  if (!r) return { ok: false, message: "Not found" };
  let content; try { content = JSON.parse(r.generated_content || "null"); } catch (e) { content = null; }
  const q = content && content.questions ? content.questions[index] : null;
  if (!q) return { ok: false, message: "Question not found" };
  return { ok: true, payload: aiQuestionToEditorPayload(q), record: r };
}
