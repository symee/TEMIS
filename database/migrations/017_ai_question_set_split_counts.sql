-- TEMIS Migration 017: AI Question Generator - separate objective/essay
-- counts + requested difficulty (Phase 1, Item 1 of the Question
-- Generator Enhancement Plan).
--
-- WHY: migration 008 gave ai_question_sets a single `requested_count` and
-- a `question_format` of OBJECTIVE/ESSAY/MIXED - there was no way to ask
-- for "40 objective + 10 essay" in one generation; MIXED just meant "some
-- of both, AI's discretion on the split". This adds two explicit counts
-- so a teacher can request exact quantities of each type, plus a
-- requested difficulty the AI is asked to target (distinct from
-- question_bank.difficulty in migration 009, which is a property of an
-- individual saved question, possibly re-graded later - this is what was
-- ASKED FOR at generation time, kept for audit/regeneration same as
-- scheme_of_work already is).
--
-- `requested_count` is kept, NOT dropped: it remains the field used when
-- question_format is OBJECTIVE-only or ESSAY-only (a single count is
-- unambiguous in those cases), and old rows already used it. The two new
-- columns are only meaningful when question_format = 'MIXED'.

SET NAMES utf8mb4;

ALTER TABLE ai_question_sets
  ADD COLUMN requested_objective_count SMALLINT NULL COMMENT 'exact objective-question count requested, used when question_format = MIXED (OBJECTIVE-only sets use requested_count instead)' AFTER requested_count,
  ADD COLUMN requested_essay_count SMALLINT NULL COMMENT 'exact essay-question count requested, used when question_format = MIXED (ESSAY-only sets use requested_count instead)' AFTER requested_objective_count,
  ADD COLUMN difficulty ENUM('EASY','MEDIUM','HARD','MIXED') NOT NULL DEFAULT 'MIXED' COMMENT 'difficulty the AI was asked to target for this generation - not a guarantee, just what was requested' AFTER requested_essay_count;

ALTER TABLE ai_question_sets
  ADD CONSTRAINT chk_ai_question_set_split_counts CHECK (
    requested_objective_count IS NULL OR requested_objective_count BETWEEN 1 AND 100
  ),
  ADD CONSTRAINT chk_ai_question_set_essay_count CHECK (
    requested_essay_count IS NULL OR requested_essay_count BETWEEN 1 AND 100
  );

-- A MIXED-format set must actually specify both counts (they're the
-- whole point of MIXED under the new form) - once question_format is
-- MIXED, requested_count alone is no longer enough. Existing rows are
-- untouched by this constraint (it only fires on new inserts/updates).
ALTER TABLE ai_question_sets
  ADD CONSTRAINT chk_ai_question_set_mixed_needs_split CHECK (
    question_format <> 'MIXED' OR (requested_objective_count IS NOT NULL AND requested_essay_count IS NOT NULL)
  );
