-- TEMIS Migration 016: Consolidate HEAD/HEADTEACHER/SCHOOL_ADMIN into
-- PRINCIPAL/DIRECTOR.
--
-- WHY: owner decision to simplify school-level leadership from three
-- overlapping titles down to two, with an actual functional split rather
-- than a plain rename:
--   PRINCIPAL — academic/day-to-day head (absorbs HEAD + HEADTEACHER).
--               Runs the school's operations: students, staff, subjects,
--               attendance, results, transfers, materials. No account or
--               subscription/billing capability.
--   DIRECTOR  — administrative head (absorbs SCHOOL_ADMIN). Everything
--               PRINCIPAL has, PLUS account management and
--               subscriptions/invoices — this is also the role a public
--               self-registration now creates (see
--               schoolOnboarding.controller.js), and what the pre-existing
--               "School Directors" HR-record module (directorFor() /
--               mCreateDirectorLogin() in index.html) was always
--               conceptually describing even though it mislabeled the
--               login role it created as "HEAD" — this migration is also
--               what fixes that naming mismatch.
--
-- PRINCIPAL is ranked BELOW DIRECTOR (see roleHierarchy.js) — a Director
-- can create/manage a Principal account for their school, matching real
-- structure (the administrative head appoints/manages the academic head).
-- HEAD and HEADTEACHER were peers before; they are not peers with
-- DIRECTOR now.

SET NAMES utf8mb4;

UPDATE users SET role = 'PRINCIPAL' WHERE role IN ('HEAD', 'HEADTEACHER');
UPDATE users SET role = 'DIRECTOR' WHERE role = 'SCHOOL_ADMIN';

ALTER TABLE users
  MODIFY COLUMN role ENUM('SUPER_ADMIN','ADMIN','INSPECTOR','AUDITOR','DIRECTOR','PRINCIPAL','TEACHER','FORMMASTER','EXAM','GUIDANCE','PARENT','STUDENT') NOT NULL;

-- The original chk_school_role_has_school CHECK constraint (migration 001)
-- still named HEAD/HEADTEACHER/SCHOOL_ADMIN explicitly — left as-is, it
-- would have silently stopped enforcing "school-scoped roles must have a
-- school_id" for PRINCIPAL/DIRECTOR the moment the ENUM above changed,
-- since neither new name was ever mentioned in it. Replaced with the
-- equivalent constraint using the new names.
ALTER TABLE users DROP CONSTRAINT chk_school_role_has_school;
ALTER TABLE users ADD CONSTRAINT chk_school_role_has_school
  CHECK (role NOT IN ('PRINCIPAL','DIRECTOR','TEACHER','FORMMASTER','EXAM','GUIDANCE') OR school_id IS NOT NULL);
