-- TEMIS Migration 012: School self-registration fields.
--
-- WHY: the update spec's Feature 1 (public self-registration, no admin
-- assistance needed) needs somewhere to store the applicant's own contact
-- details and a record of who approved/rejected/suspended the
-- application — none of which existed on `schools` before this.
--
-- Deliberately does NOT touch `schools.status` or add a new enum value:
-- per project decision, PENDING/APPROVED/REJECTED already cover the
-- registration lifecycle, and "Suspended" reuses the existing DISABLED
-- value rather than introducing a parallel one (see CHANGELOG-v2.8.0).
--
-- Column naming matches this project's existing style: snake_case,
-- `*_by CHAR(36) NULL` + FK to users for actor tracking (see
-- school_subscriptions.verified_by/closed_by in migration 007).

SET NAMES utf8mb4;

ALTER TABLE schools
  ADD COLUMN contact_person VARCHAR(160) NULL AFTER address,
  ADD COLUMN contact_phone VARCHAR(40) NULL AFTER contact_person,
  ADD COLUMN contact_email VARCHAR(160) NULL AFTER contact_phone,
  ADD COLUMN registration_number VARCHAR(120) NULL COMMENT 'ministry/registration/approval number, if the applicant has one already' AFTER contact_email,
  ADD COLUMN rejected_reason TEXT NULL AFTER registration_number,
  ADD COLUMN approved_by CHAR(36) NULL AFTER rejected_reason,
  ADD COLUMN approved_at DATETIME NULL AFTER approved_by,
  ADD CONSTRAINT fk_schools_approved_by FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL;

-- Uniqueness on contact_phone/contact_email is intentionally a plain UNIQUE
-- index rather than added to the NOT NULL contract — existing seeded/admin
-- -created schools have NULL here, and MySQL/MariaDB UNIQUE indexes treat
-- multiple NULLs as non-conflicting, so this is safe to add without
-- backfilling every existing row.
CREATE UNIQUE INDEX uq_schools_contact_phone ON schools(contact_phone);
CREATE UNIQUE INDEX uq_schools_contact_email ON schools(contact_email);
CREATE INDEX idx_schools_status ON schools(status);
