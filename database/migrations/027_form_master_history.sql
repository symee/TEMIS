-- TEMIS Migration 027: Form Master assignment HISTORY (fmHistory).
--
-- Picks up `fmHistory` from the 19 remaining TEMIS_SYNC_ARRAYS
-- collections with no typed-table backing (INTEGRATION-CHANGELOG.md's
-- "Where the next session should start" list) — user-selected as the
-- next unit of work specifically because it ties directly to the
-- already-reconciled `formMasters`/`form_master_assignments` work,
-- not because it was next in the list order.
--
-- CONFIRMED DIRECTLY against index.html's assignFM(), not assumed:
--   DB.fmHistory.unshift({cls:key, teacher:tid, from:localToday(),
--                          to:null, by:session.user});
-- and, immediately above that same call, the PREVIOUS open record for
-- this class (if any) is closed in place:
--   const h = DB.fmHistory.find(z=>z.cls===key && !z.to); if (h) h.to = localToday();
-- So this collection is NOT insert-only the way most TEMIS_SYNC_ARRAYS
-- collections are (students/teachers/subjects/schools all only ever
-- get their OWN row touched) — an existing fmHistory record's `to`
-- field is mutated by a LATER, unrelated assignFM() call, once a
-- successor is assigned. The schema and upsertFromSync() below both
-- have to support that as an UPDATE, not just an INSERT.
--
-- STRUCTURAL DIFFERENCE FROM EVERY OTHER TEMIS_SYNC_ARRAYS COLLECTION
-- RECONCILED SO FAR: students/teachers/subjects/schools' records each
-- carry their own `id` (`recordIdFor()` in index.html reads `rec.id`
-- first for exactly that reason, and every one of those four handlers
-- keys off `payload.id`). fmHistory records have NO `id` field at all —
-- `recordIdFor()` falls through rec.id/usi/code/user/badge/at (all
-- undefined here) all the way to its final fallback, the array INDEX
-- (`recordIdFor(col, rec, String(idx))`, called from
-- `ensureSyncMetadata()`). Because `assignFM()` calls
-- `DB.fmHistory.unshift(...)` — inserting at the FRONT, not the end —
-- every existing record's index shifts by one on every new assignment
-- anywhere in the system, so this array-index recordId is NOT a stable
-- identifier across syncs: the same logical history record can be
-- pushed under a different recordId than the one its original INSERT
-- used, purely because unrelated records were unshifted ahead of it in
-- the meantime. This is a real client-side gap, named here rather than
-- silently worked around — see syncReconciliation.service.js's own
-- `fmHistory` handler comment for how the backend avoids depending on
-- recordId at all, using a natural key derived from the payload's own
-- content instead.
--
-- NATURAL KEY: UNIQUE (school_id, grade, teacher_id, assigned_from).
-- `cls` (`schoolId|grade`) plus `teacher` plus `from` together identify
-- one assignment segment in the overwhelming common case (one
-- reassignment per class per day). KNOWN EDGE CASE, not silently
-- papered over: if the SAME teacher is assigned, then reassigned away,
-- then reassigned BACK to the same class on the same calendar day, the
-- two segments would collide on this key (second write overwrites the
-- first's `assigned_to` rather than creating a second row). Accepted as
-- a real, narrow limitation rather than adding a disambiguating
-- sequence column no client data justifies yet.
--
-- `assigned_by_username` is a plain VARCHAR SNAPSHOT of `session.user`
-- (e.g. "head.gps-hotoro"), not an FK to `users.id`: unlike
-- `form_master_assignments.assigned_by` (left null on the sync path in
-- migration 025, because no actor id reaches that payload at all),
-- fmHistory's `by` field is data the client already captured directly
-- and is part of what this audit trail exists to record — but it's a
-- USERNAME string (matches `users.username`, itself UNIQUE per
-- migration 001), not the CHAR(36) id form_master_assignments' own
-- column expects. A live FK here would also be the wrong shape for an
-- audit trail: it should keep showing who made the assignment even if
-- that user's account is later renamed or removed, the same
-- immutable-snapshot reasoning `document_verifications`' own actor
-- columns already follow elsewhere in this schema. No FK constraint on
-- this column as a result — deliberate, not an oversight.
--
-- `teacher_id` FK is ON DELETE RESTRICT, matching form_master_
-- assignments' own reasoning (staff rows are soft-deleted, never hard-
-- deleted, in this schema).
--
-- No UUID trigger — id generated application-side via
-- crypto.randomUUID(), same convention every migration since
-- 013_refresh_tokens.sql has used.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS form_master_history (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  teacher_id CHAR(36) NOT NULL,
  assigned_from DATE NOT NULL,
  assigned_to DATE NULL,
  assigned_by_username VARCHAR(80) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_form_master_history (school_id, grade, teacher_id, assigned_from),
  CONSTRAINT fk_fmh_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_fmh_teacher FOREIGN KEY (teacher_id) REFERENCES staff(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_fmh_school_grade ON form_master_history(school_id, grade);
CREATE INDEX idx_fmh_teacher ON form_master_history(teacher_id);
