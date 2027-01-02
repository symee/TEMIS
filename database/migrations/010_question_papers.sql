-- TEMIS Migration 010: Question Papers (paper assembly)
--
-- WHY: Section 5.7 build order item #2 - assembling a real, printable exam
-- paper from the Question Bank (migration 009), with school branding and
-- proper WAEC/NECO-style formatting. Persisted (not generated-and-
-- discarded) so a paper can be reprinted identically later, and so
-- future randomized versions (A/B/C/D, build order #4) have something
-- concrete to vary from.
--
-- Deliberately minimal for this phase: `template` and `version_label`
-- columns exist now so later phases (multiple PDF templates, randomized
-- versions) don't need a schema change, but only one template is
-- actually implemented yet (see questionPaper.service.js) and version
-- randomization is not implemented yet either - both flagged in the
-- roadmap, not silently assumed done because the column exists.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS question_papers (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  subject VARCHAR(120) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  term VARCHAR(16) NULL,
  session VARCHAR(32) NULL COMMENT 'e.g. 2026/2027, matches school_subscriptions.session convention',
  title VARCHAR(255) NOT NULL COMMENT 'e.g. "First Term Examination"',
  duration_minutes SMALLINT NULL,
  candidate_info_mode ENUM('ANONYMOUS','PERSONALIZED') NOT NULL DEFAULT 'ANONYMOUS' COMMENT 'PERSONALIZED (per-student name pre-printed) is schema-ready but NOT YET IMPLEMENTED in questionPaper.service.js - only ANONYMOUS actually generates a PDF today',
  template VARCHAR(32) NOT NULL DEFAULT 'CLASSIC' COMMENT 'schema-ready for future WAEC-style/NECO-style/custom templates (build order #3) - only CLASSIC is actually implemented',
  version_label VARCHAR(4) NULL COMMENT 'A/B/C/D for randomized versions (build order #4) - NOT YET IMPLEMENTED, column exists so that phase does not need a migration',
  objective_question_ids LONGTEXT NULL COMMENT 'JSON array of question_bank.id, in display order',
  objective_marks_each TINYINT NULL,
  essay_question_ids LONGTEXT NULL COMMENT 'JSON array of question_bank.id, in display order',
  essay_answer_count TINYINT NULL COMMENT 'how many of the essay questions a student must answer, e.g. "answer any 4 of 6"',
  essay_compulsory_ids LONGTEXT NULL COMMENT 'JSON array of question_bank.id that are compulsory regardless of essay_answer_count',
  total_marks SMALLINT NULL,
  created_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_question_papers_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_question_papers_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_question_papers_term CHECK (term IS NULL OR term IN ('T1','T2','T3'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_question_papers_school ON question_papers(school_id);

CREATE TRIGGER trg_question_papers_uuid BEFORE INSERT ON question_papers
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;
