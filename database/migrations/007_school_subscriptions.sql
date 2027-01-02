-- TEMIS Migration 007: School subscriptions (session/term assignment +
-- manual payment verification) + per-school admin toggles.
--
-- WHY: the owner wants payment processing kept entirely OFF this software
-- — no gateway, no automated billing. What TEMIS needs instead is: (1) an
-- admin can assign a school N terms of a session, (2) an admin can mark
-- that as paid with one manual action after confirming payment elsewhere
-- (bank transfer, agent, cash), (3) an admin can close a term/session to
-- freeze new data entry without deleting anything already recorded, and
-- (4) two more independent admin switches — library upload access and
-- login access — since a school shouldn't necessarily lose all three at
-- once (e.g. block new uploads but let an already-paid term finish).
--
-- Column/naming conventions deliberately match this project's existing
-- style rather than introducing a new one: `term VARCHAR(16)` + CHECK
-- constraint (see attendance_marks.chk_attendance_mark), `session
-- VARCHAR(32)` (see result_sheets), UUID via BEFORE INSERT trigger (see
-- 001_init.sql), `uq_*`/`fk_*`/`idx_*` naming (see result_sheets/schools).

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS school_subscriptions (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  session VARCHAR(32) NOT NULL COMMENT 'e.g. 2026/2027',
  term VARCHAR(16) NOT NULL COMMENT 'T1, T2, or T3 — matches learningMaterialBody.term convention',
  terms_paid_for TINYINT NOT NULL DEFAULT 1 COMMENT 'how many terms this assignment covers, 1-3',
  status ENUM('PENDING','ACTIVE','EXPIRED') NOT NULL DEFAULT 'PENDING',
  payment_reference VARCHAR(255) NULL COMMENT 'free text: bank teller no., transfer ref, agent name — no payment processing happens here, this is just a record of what the admin checked manually',
  notes TEXT NULL,
  assigned_by CHAR(36) NULL,
  verified_by CHAR(36) NULL,
  verified_at DATETIME NULL,
  closed_by CHAR(36) NULL,
  closed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_school_subscription (school_id, session, term),
  CONSTRAINT fk_school_subscriptions_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_school_subscriptions_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_school_subscriptions_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_school_subscriptions_closed_by FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_school_subscription_term CHECK (term IN ('T1','T2','T3')),
  CONSTRAINT chk_school_subscription_terms_paid CHECK (terms_paid_for BETWEEN 1 AND 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_school_subscriptions_school ON school_subscriptions(school_id);
CREATE INDEX idx_school_subscriptions_status ON school_subscriptions(status);

CREATE TRIGGER trg_school_subscriptions_uuid BEFORE INSERT ON school_subscriptions
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

-- Two independent admin toggles, deliberately separate from subscription
-- status: a school with an EXPIRED term shouldn't necessarily also lose
-- login access or previously-uploaded library materials immediately —
-- these are separate decisions an admin can make independently.
ALTER TABLE schools
  ADD COLUMN library_access ENUM('ENABLED','DISABLED') NOT NULL DEFAULT 'ENABLED' AFTER status,
  ADD COLUMN login_access ENUM('ENABLED','DISABLED') NOT NULL DEFAULT 'ENABLED' AFTER library_access;
