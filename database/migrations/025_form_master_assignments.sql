-- TEMIS Migration 025: Form Master assignments.
--
-- Picks up the checkpoint recorded in INTEGRATION-CHANGELOG.md's "Where
-- the next session should start" entry: `formMasters` is one of the two
-- remaining TEMIS_SYNC_MAPS collections with NO typed table anywhere in
-- this schema. Confirmed directly against index.html before writing this
-- file, not assumed: `pgTeachers()`'s "fm" tab builds `key = sid+"|"+g`
-- and reads/writes `DB.formMasters[key]` (a bare teacherId string, one
-- current assignment per class) — `assignFM(key, tid)` is the only writer.
--
-- SCOPE: this table stores CURRENT state only — one row per
-- (school_id, grade), overwritten on reassignment. `fmHistory`
-- (`DB.fmHistory.unshift({cls,teacher,from,to,by})`, the assignment audit
-- trail attWatch()/assignFM() also maintains) is a TEMIS_SYNC_ARRAYS
-- collection, not TEMIS_SYNC_MAPS, and was already flagged explicitly out
-- of scope for this line of work in the prior session's changelog entry —
-- left untouched here for the same reason, not silently folded in because
-- it happens to sit next to `formMasters` in the same frontend function.
--
-- `teacher_id` is NOT NULL: `assignFM()` itself guards `if (!tid) return;`
-- before ever calling `enqueueSync` — the frontend has no concept of
-- "unassign to empty", only "reassign to someone else". A school wanting
-- to clear a form master would need a product decision this migration
-- doesn't invent on its own.
--
-- `teacher_id` FK is ON DELETE RESTRICT, not CASCADE/SET NULL: staff rows
-- in this schema are soft-deleted (`deleted_at`, toggled via `active`),
-- never hard-deleted, matching the same discipline `subjects.teacher_id`
-- (ON DELETE SET NULL, but that column is nullable — this one isn't)
-- already established for a staff FK elsewhere in this schema. RESTRICT
-- here simply means a real hard DELETE of a staff row can't silently
-- orphan or null out a class's current form master.
--
-- No UUID trigger needed for `id` here — later migrations in this
-- checkpoint (e.g. 013_refresh_tokens.sql) generate ids application-side
-- via crypto.randomUUID() in the repository layer instead of a BEFORE
-- INSERT trigger, the same approach this migration's own repository
-- follows.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS form_master_assignments (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  teacher_id CHAR(36) NOT NULL,
  assigned_by CHAR(36) NULL,
  assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_form_master_assignment (school_id, grade),
  CONSTRAINT fk_fma_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_fma_teacher FOREIGN KEY (teacher_id) REFERENCES staff(id) ON DELETE RESTRICT,
  CONSTRAINT fk_fma_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_fma_school ON form_master_assignments(school_id);
CREATE INDEX idx_fma_teacher ON form_master_assignments(teacher_id);
