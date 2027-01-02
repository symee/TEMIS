-- TEMIS: remove demo/seed data from a real database.
--
-- Run this ONLY against a database that this exact seed file
-- (database/seeds/001_seed.sql, now moved to seeds/retired/) was ever
-- applied to. It is safe/idempotent to run more than once or against a
-- database that never had this data — every statement is scoped to the
-- exact demo ids/usernames below, nothing else is touched.
--
-- IMPORTANT: the seed also created six login accounts (admin.shehu,
-- head.gps-hotoro, head.alfurqan, head.islamiyya, head.almajiri,
-- head.vocational) that all shared the SAME password ("Admin12345",
-- stored as a bcrypt hash). If this seed was ever run against a
-- database that is or was reachable from the internet, treat that
-- password as compromised regardless of whether you run this script —
-- rotate/delete any real accounts that reused it.
--
-- Deleting the six demo schools below cascades (ON DELETE CASCADE, see
-- fk_result_sheets_school and similar FKs) to their subjects, and to any
-- students/results/attendance/etc. that were genuinely created against
-- them. Review what's attached to these ids before running this in a
-- database that has real activity, in case a real school was
-- (incorrectly) associated with one of these demo school ids after the
-- fact.

START TRANSACTION;

DELETE FROM users WHERE username IN (
  'admin.shehu','head.gps-hotoro','head.alfurqan',
  'head.islamiyya','head.almajiri','head.vocational'
);

DELETE FROM schools WHERE id IN (
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000004',
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-000000000006'
);

COMMIT;
