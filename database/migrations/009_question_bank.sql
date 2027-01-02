-- TEMIS Migration 009: Question Bank
--
-- WHY: the question paper platform needs a real, reusable pool of
-- questions independent of any single generation event - both AI-
-- generated (from ai_question_sets) and manually authored. This directly
-- answers a scoping question raised with the owner: different schools'
-- teachers use different schemes of work for "the same" subject/grade,
-- even within the same term, and their question banks must NEVER be
-- automatically mixed just because the subject/grade/term label matches.
--
-- Scoping model deliberately mirrors learning_materials (migration 005)
-- exactly, since it's the same real-world problem already solved there:
-- SCHOOL-owned by default (private to the school that created it),
-- CENTRAL only via an explicit, reversible opt-in (is_public), never
-- automatic. Two schools can have identical-looking questions and they
-- remain two separate rows, forever, unless a teacher/admin explicitly
-- shares theirs.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS question_bank (
  id CHAR(36) PRIMARY KEY,
  owner_type ENUM('SCHOOL','CENTRAL') NOT NULL DEFAULT 'SCHOOL',
  school_id CHAR(36) NULL COMMENT 'required when owner_type=SCHOOL, NULL when CENTRAL - same convention as learning_materials',
  subject VARCHAR(120) NOT NULL COMMENT 'free-text subject NAME, matching learning_materials.subject_name convention, not a subject_id',
  grade VARCHAR(80) NOT NULL COMMENT 'free-text grade label, matches the frontend GRADES list',
  term VARCHAR(16) NULL COMMENT 'T1/T2/T3 - NULL = not term-specific',
  type ENUM('OBJECTIVE','ESSAY') NOT NULL,
  question_text TEXT NOT NULL,
  options LONGTEXT NULL COMMENT 'JSON array of exactly 4 strings for OBJECTIVE, NULL for ESSAY - LONGTEXT not native JSON per Section 3.3',
  correct_answer_index TINYINT NULL COMMENT '0-based index into options, OBJECTIVE only',
  marks TINYINT NOT NULL DEFAULT 1,
  guidance TEXT NULL COMMENT 'marking guidance for ESSAY questions - never a model answer to hand to students',
  difficulty ENUM('EASY','MEDIUM','HARD') NULL,
  source ENUM('MANUAL','AI_GENERATED') NOT NULL DEFAULT 'MANUAL',
  source_ai_question_set_id CHAR(36) NULL COMMENT 'provenance link back to the exact scheme-of-work generation this came from, if AI-generated',
  is_public TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'only meaningful when owner_type=SCHOOL - the explicit cross-school sharing opt-in, same as learning_materials.is_public',
  usage_count INT NOT NULL DEFAULT 0 COMMENT 'how many assembled papers have drawn this question - informs randomization/overuse avoidance in a later phase',
  created_by CHAR(36) NULL COMMENT 'the teacher who authored this or requested the AI generation it came from',
  status ENUM('ACTIVE','ARCHIVED') NOT NULL DEFAULT 'ACTIVE' COMMENT 'ARCHIVED = retired by a teacher, kept for history/audit, never surfaced for new papers',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_question_bank_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_question_bank_ai_set FOREIGN KEY (source_ai_question_set_id) REFERENCES ai_question_sets(id) ON DELETE SET NULL,
  CONSTRAINT fk_question_bank_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_question_bank_owner CHECK (
    (owner_type = 'SCHOOL' AND school_id IS NOT NULL) OR
    (owner_type = 'CENTRAL' AND school_id IS NULL)
  ),
  CONSTRAINT chk_question_bank_term CHECK (term IS NULL OR term IN ('T1','T2','T3')),
  CONSTRAINT chk_question_bank_marks CHECK (marks BETWEEN 1 AND 100),
  CONSTRAINT chk_question_bank_objective_answer CHECK (
    (type = 'ESSAY' AND correct_answer_index IS NULL) OR
    (type = 'OBJECTIVE')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_question_bank_school ON question_bank(school_id);
CREATE INDEX idx_question_bank_lookup ON question_bank(school_id, subject, grade, term, status);
CREATE INDEX idx_question_bank_ai_set ON question_bank(source_ai_question_set_id);
CREATE INDEX idx_question_bank_public ON question_bank(is_public, subject, grade);

CREATE TRIGGER trg_question_bank_uuid BEFORE INSERT ON question_bank
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;
