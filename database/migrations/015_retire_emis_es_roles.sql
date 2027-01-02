-- TEMIS Migration 015: Retire EMIS and ES roles.
--
-- WHY: owner decision — top-level administration simplified down to just
-- SUPER_ADMIN and ADMIN. EMIS ("Education Manager Information System"
-- officer) and ES ("Education Secretary") were an LGA-level oversight
-- tier sitting between ADMIN and the school-level roles; every backend
-- route and frontend permission check that referenced them has already
-- been updated to stop offering/requiring them (see roleHierarchy.js's
-- RETIRED_ROLES and every requireRoles(...) array across src/routes/).
-- This migration is the matching schema change: any account that somehow
-- still holds one of these two roles is reassigned to ADMIN (the closest
-- equivalent now that the tier is gone) BEFORE the ENUM itself is
-- narrowed to no longer accept either value at all — narrowing first
-- would fail outright if any row still held one.
--
-- Explicitly NOT touching INSPECTOR or AUDITOR — those are a separate,
-- still-active oversight tier (inspections/compliance features) that
-- wasn't part of this simplification.
--
-- Explicitly NOT touching HEAD, HEADTEACHER, SCHOOL_ADMIN, or any other
-- school-level role — this is a top-level-only change (see the owner's
-- explicit note: "this is for top level not school level hierarchy").

SET NAMES utf8mb4;

UPDATE users SET role = 'ADMIN' WHERE role IN ('EMIS', 'ES');

ALTER TABLE users
  MODIFY COLUMN role ENUM('SUPER_ADMIN','ADMIN','INSPECTOR','AUDITOR','HEAD','HEADTEACHER','SCHOOL_ADMIN','TEACHER','FORMMASTER','EXAM','GUIDANCE','PARENT','STUDENT') NOT NULL;
