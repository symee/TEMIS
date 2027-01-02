-- TEMIS Migration 008: AI question generation (scheme of work -> draft
-- questions/notes, teacher-reviewed before use).
--
-- WHY: the owner's first AI platform feature (Section 5.6/v2.7.0 of the
-- roadmap) is generating notes/test/exam/quiz questions from a teacher's
-- scheme of work. This table stores both the input and the AI's output as
-- a DRAFT that a teacher/head must explicitly approve before it's usable —
-- an AI hallucinating a wrong answer key on a real exam is a real harm,
-- not a hypothetical one, so nothing generated here reaches a student
-- automatically.
--
-- Conventions matched to this project's existing style, not invented new:
-- LONGTEXT for the generated content, not native JSON (Section 3.3,
-- MariaDB-first), UUID via BEFORE INSERT trigger (Section 3.4), `term`
-- as VARCHAR(16) with a CHECK constraining it to T1/T2/T3 (matching
-- learningMaterialBody.term / school_subscriptions.term).

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS ai_question_sets (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  subject VARCHAR(128) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  term VARCHAR(16) NULL COMMENT 'T1, T2, or T3 - optional context, not required to generate',
  content_type ENUM('NOTES','TEST','EXAM','QUIZ') NOT NULL,
  question_format ENUM('OBJECTIVE','ESSAY','MIXED','NONE') NOT NULL DEFAULT 'MIXED' COMMENT 'NONE is used for content_type=NOTES, which has no questions',
  scheme_of_work TEXT NOT NULL COMMENT 'the teacher-supplied input this was generated from - kept for audit/regeneration, never auto-sent anywhere else',
  requested_count SMALLINT NOT NULL DEFAULT 10,
  generated_content LONGTEXT NULL COMMENT 'JSON-encoded AI output - questions/notes as structured data, application-level JSON not native column type per Section 3.3',
  ai_provider VARCHAR(32) NOT NULL DEFAULT 'gemini',
  ai_model VARCHAR(64) NULL,
  status ENUM('PENDING','DRAFT','APPROVED','REJECTED','FAILED') NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING=queued/generating, DRAFT=ready for teacher review, APPROVED=teacher signed off (usable), REJECTED=teacher declined it, FAILED=the AI call errored',
  error_detail TEXT NULL COMMENT 'set when status=FAILED - the actual error, never silently swallowed',
  created_by CHAR(36) NULL,
  reviewed_by CHAR(36) NULL,
  reviewed_at DATETIME NULL,
  review_notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_question_sets_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_question_sets_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ai_question_sets_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_ai_question_set_term CHECK (term IS NULL OR term IN ('T1','T2','T3')),
  CONSTRAINT chk_ai_question_set_count CHECK (requested_count BETWEEN 1 AND 50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_ai_question_sets_school ON ai_question_sets(school_id);
CREATE INDEX idx_ai_question_sets_status ON ai_question_sets(status);

CREATE TRIGGER trg_ai_question_sets_uuid BEFORE INSERT ON ai_question_sets
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;
