-- TEMIS Migration 011: Randomized paper versions (build order #4)
--
-- WHY: standard anti-cheating measure - generate 2-4 versions (A/B/C/D)
-- of the same assembled paper with questions/options in a different
-- order per version, so students sitting side by side don't see the
-- same question in the same position.
--
-- Design: a version is a REAL, separate question_papers row (not a
-- computed view) so it can be reprinted identically later, same as the
-- master. `master_paper_id` groups versions back to the paper they were
-- generated from. Versions can only be generated from a paper where
-- master_paper_id IS NULL (a "root" paper) - no nested version chains.
--
-- Only the DISPLAY ORDER of questions and options is randomized here,
-- never which questions are correct - option_shuffle_map only reorders
-- how the same 4 options are printed on a given version's paper; the
-- underlying question_bank row (and its correct_answer_index) is never
-- touched. This app does not yet do automated marking against a paper,
-- so no answer-key logic depends on this ordering today.

SET NAMES utf8mb4;

ALTER TABLE question_papers
  ADD COLUMN master_paper_id CHAR(36) NULL AFTER id,
  ADD COLUMN option_shuffle_map LONGTEXT NULL COMMENT 'JSON object {questionBankId: [shuffled 0-based option indices]} - only meaningful for a version (non-NULL master_paper_id), only affects display order' AFTER essay_compulsory_ids;

ALTER TABLE question_papers
  ADD CONSTRAINT fk_question_papers_master FOREIGN KEY (master_paper_id) REFERENCES question_papers(id) ON DELETE CASCADE;

CREATE INDEX idx_question_papers_master ON question_papers(master_paper_id);
