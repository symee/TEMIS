-- TEMIS MySQL/MariaDB migration 004
-- Nigerian Education Edition (v2.1.0): structured data for Almajiri (Tsangaya),
-- Islamiyya, and Vocational school types.
--
-- Context: schools.ownership already supports ISLAMIYYA / ALMAJIRI / VOCATIONAL
-- (see 001_init.sql), and the frontend already has subject catalogs and grade
-- labels for these school types (e.g. "Islamiyya 1", "Almajiri Level 1",
-- Tajweed/trade subjects). What was missing is structured, queryable data
-- specific to each school type — Qur'an memorization progress, Tsangaya
-- classification, boarding/sponsorship records, and trade/apprenticeship
-- tracking. Previously this had no home except the generic metadata JSON
-- column, which is fine for true overflow but wrong for anything that needs
-- to be filtered, reported on, or validated (e.g. "list all students at
-- Tahfiz level 3", "list all boarding students with no sponsor on file").
--
-- Design notes:
--   * Each table carries its own school_id (redundant with the FK chain
--     through students/staff) for the same reason every other child table
--     in this schema does: every tenant-isolation query in the backend
--     filters on `WHERE school_id = ?` directly, without needing a join,
--     consistent with subject_classes, student_subjects, leadership_roles.
--   * A Malam/Sheikh IS a staff member (not a separate identity concept) —
--     islamiyya_records.malam_id references staff(id) directly, so a
--     teacher's core identity, contact info, and qualifications stay in one
--     place. Islamic-credential specifics that don't need to be queried
--     directly (e.g. ijazah chain, sanad details) belong in staff.metadata.
--   * These are 1-row-per-student tables (one current record per student per
--     module), not append-only logs — Hifz/Tajweed progress changes over
--     time but TEMIS already has audit_logs for history; these tables hold
--     current state, matching the pattern of students/staff themselves
--     rather than attendance_marks/result_scores (which are genuinely
--     per-session/per-term records).

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ============================================================
-- ALMAJIRI (TSANGAYA) + ISLAMIYYA
-- ============================================================
-- One row per student enrolled in Qur'anic/Islamic studies, whether at a
-- pure ALMAJIRI school, a pure ISLAMIYYA school, or any other school type
-- offering an Islamiyya stream/grade alongside its main curriculum (the
-- frontend already allows "Islamiyya 1/2/3" grades at any school, not only
-- ones whose ownership is ISLAMIYYA) — so this is intentionally not
-- restricted by the parent school's ownership type.
CREATE TABLE IF NOT EXISTS islamiyya_records (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  tsangaya_type ENUM('TRADITIONAL','MODEL_TSANGAYA','INTEGRATED','NONE') NOT NULL DEFAULT 'NONE',
  malam_id CHAR(36) NULL,                          -- Sunan Malami: the assigned Malam/Sheikh, references staff(id)
  hifz_enrolled TINYINT(1) NOT NULL DEFAULT 0,
  hifz_juz_completed TINYINT UNSIGNED NOT NULL DEFAULT 0,
  hifz_current_surah VARCHAR(80) NULL,
  tajweed_level ENUM('NONE','QAIDA','TAJWEED_BASIC','TAJWEED_INTERMEDIATE','TAJWEED_ADVANCED','IJAZAH') NOT NULL DEFAULT 'NONE',
  arabic_curriculum_level VARCHAR(80) NULL,         -- free-text grade/level within the Arabic curriculum track
  islamic_studies_subjects LONGTEXT NULL,                -- e.g. ["Fiqh","Hadith","Aqeedah"] — list, not enumerable per-school
  community_support_source VARCHAR(160) NULL,        -- e.g. sponsoring community/mosque, matches roadmap's "community support systems"
  notes LONGTEXT NULL,
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_islamiyya_student (student_id),
  CONSTRAINT fk_islamiyya_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_islamiyya_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_islamiyya_malam FOREIGN KEY (malam_id) REFERENCES staff(id) ON DELETE SET NULL,
  CONSTRAINT chk_islamiyya_juz CHECK (hifz_juz_completed BETWEEN 0 AND 30)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_islamiyya_school ON islamiyya_records(school_id);
CREATE INDEX idx_islamiyya_malam ON islamiyya_records(malam_id);
CREATE INDEX idx_islamiyya_tajweed ON islamiyya_records(school_id, tajweed_level);
CREATE INDEX idx_islamiyya_hifz_juz ON islamiyya_records(school_id, hifz_juz_completed);

-- ============================================================
-- BOARDING (mainly Almajiri/Tsangaya, but written generically since other
-- school types occasionally board students too — gated by use, not by the
-- parent school's ownership type, same reasoning as islamiyya_records above)
-- ============================================================
CREATE TABLE IF NOT EXISTS boarding_records (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  boarding_status ENUM('BOARDING','DAY','TRANSITIONING') NOT NULL DEFAULT 'DAY',
  accommodation VARCHAR(160) NULL,                   -- e.g. dormitory/hostel/host-family name or block
  guardian_at_school VARCHAR(160) NULL,              -- on-site guardian/Malam responsible for welfare, distinct from islamiyya_records.malam_id (this is custodial, not academic)
  sponsor_name VARCHAR(160) NULL,
  sponsor_phone VARCHAR(40) NULL,
  sponsor_relationship VARCHAR(80) NULL,
  support_type ENUM('FAMILY','COMMUNITY','NGO','GOVERNMENT','RELIGIOUS_BODY','NONE') NOT NULL DEFAULT 'NONE',
  admitted_date DATE NULL,
  notes LONGTEXT NULL,
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_boarding_student (student_id),
  CONSTRAINT fk_boarding_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_boarding_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_boarding_school ON boarding_records(school_id);
CREATE INDEX idx_boarding_status ON boarding_records(school_id, boarding_status);

-- ============================================================
-- VOCATIONAL
-- ============================================================
-- A student may train in more than one trade over time (or concurrently),
-- so this is NOT a 1-row-per-student table like the two above — multiple
-- rows per student are expected and intentional.
CREATE TABLE IF NOT EXISTS vocational_records (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  trade VARCHAR(120) NOT NULL,                       -- e.g. Tailoring, Carpentry, Electrical Installation — matches existing subject catalog trade names where applicable, but kept free-text since trades vary by school
  workshop VARCHAR(160) NULL,                        -- workshop/facility name or identifier
  instructor_id CHAR(36) NULL,                       -- references staff(id); the trade instructor, same identity-reuse reasoning as malam_id
  apprenticeship_status ENUM('NONE','SEEKING_PLACEMENT','PLACED','COMPLETED','WITHDRAWN') NOT NULL DEFAULT 'NONE',
  apprenticeship_host VARCHAR(160) NULL,             -- workshop/business hosting the apprenticeship, if placed
  skills_assessment_level ENUM('NOT_ASSESSED','BEGINNER','INTERMEDIATE','PROFICIENT','MASTER') NOT NULL DEFAULT 'NOT_ASSESSED',
  skills_assessment_date DATE NULL,
  certification_name VARCHAR(160) NULL,              -- e.g. "NSQ Tailoring Level 2", issuing-body certificate name
  certification_body VARCHAR(160) NULL,              -- e.g. NBTE, SMEDAN, industry association
  certification_date DATE NULL,
  notes LONGTEXT NULL,
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  CONSTRAINT fk_vocational_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_vocational_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_vocational_instructor FOREIGN KEY (instructor_id) REFERENCES staff(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_vocational_school ON vocational_records(school_id);
CREATE INDEX idx_vocational_student ON vocational_records(student_id);
CREATE INDEX idx_vocational_instructor ON vocational_records(instructor_id);
CREATE INDEX idx_vocational_trade ON vocational_records(school_id, trade);
CREATE INDEX idx_vocational_apprenticeship ON vocational_records(school_id, apprenticeship_status);

SET FOREIGN_KEY_CHECKS = 1;

-- Auto-generate UUID for id columns on insert, matching the pattern
-- established in 001_init.sql after validation against a real, tested
-- MariaDB/XAMPP install: a BEFORE INSERT trigger is used instead of
-- DEFAULT (UUID()) on the CHAR(36) PRIMARY KEY column, since the latter is
-- fragile/version-dependent on MariaDB. See 001_init.sql for the full
-- rationale and a note on DELIMITER handling for tools other than this
-- project's migrate.js.

CREATE TRIGGER trg_islamiyya_records_uuid BEFORE INSERT ON islamiyya_records
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_boarding_records_uuid BEFORE INSERT ON boarding_records
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_vocational_records_uuid BEFORE INSERT ON vocational_records
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

SELECT '004_nigerian_education_modules applied: islamiyya_records, boarding_records, vocational_records created' AS migration_status;
