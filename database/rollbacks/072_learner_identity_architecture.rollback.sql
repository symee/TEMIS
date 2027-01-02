-- 072_learner_identity_architecture.rollback.sql
--
-- Reverses 072. Safe to run ONLY if no row has actually used the new
-- capacity/values 072 introduced. This script checks that before
-- touching anything and aborts loudly instead of silently truncating
-- data if it's not true.
--
-- MySQL has no native "RAISE / ABORT" in plain SQL scripts; run the two
-- guard queries below FIRST, by hand or via your migration runner, and
-- only proceed to the ALTERs if both return 0.

-- Guard 1: any usi that would be truncated by narrowing back to VARCHAR(64)?
SELECT COUNT(*) AS usi_would_be_truncated
FROM students
WHERE usi IS NOT NULL AND CHAR_LENGTH(usi) > 64;
-- Expect 0. If not 0, DO NOT ROLL BACK — narrowing the column would
-- truncate real, live USI values. Resolve manually first.

-- Guard 2: any row actually using the new LEGACY source?
SELECT COUNT(*) AS legacy_rows_would_lose_source
FROM students
WHERE admission_number_source = 'LEGACY';
-- Expect 0. If not 0, narrowing the ENUM back to ('AUTO','MANUAL') would
-- either fail outright (MySQL rejects rows with a value not in the new
-- ENUM list; depending on strict mode it may instead silently coerce
-- them to '') or silently coerce affected rows to a wrong value. DO NOT
-- ROLL BACK until those rows are reassigned to a value the narrower
-- ENUM can represent, or the rollback is abandoned in favor of a new
-- forward migration instead.

-- Guard 3 (informational, not blocking): any populated national_lin
-- values that would be dropped?
SELECT COUNT(*) AS national_lin_rows_would_be_dropped
FROM students
WHERE national_lin IS NOT NULL;
-- If not 0, dropping the column destroys real data. Export it first if
-- it needs to be preserved outside the schema.

-- --- Only past this point if all guards above are clean ---

DROP INDEX uq_students_national_lin ON students;
ALTER TABLE students DROP COLUMN national_lin;

ALTER TABLE students
  DROP COLUMN admission_number_authorized_by,
  DROP COLUMN admission_number_legacy_reason;

ALTER TABLE students
  MODIFY COLUMN admission_number_source ENUM('AUTO','MANUAL') NULL;

ALTER TABLE students
  MODIFY COLUMN usi VARCHAR(64) NULL UNIQUE;
