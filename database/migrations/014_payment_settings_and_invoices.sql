-- TEMIS Migration 014: Payment settings (wallet config) + invoices.
--
-- WHY: decision from the owner — invoices are generated showing a wallet
-- account (provider/number/name) to pay into, the school submits a
-- reference/note once they've paid, and an admin manually verifies it —
-- same "no gateway, no automated billing" philosophy as
-- school_subscriptions (migration 007), extended with the piece that was
-- missing: a school-facing way to see what to pay and record that they
-- did, rather than only an admin-side "assign + verify" flow with nothing
-- for the school to look at in between.
--
-- Deliberately reuses school_subscriptions rather than replacing it
-- (project decision: the per-session/per-term Nigerian-calendar model is
-- kept) — an invoice always maps 1:1 onto a subscription row it creates
-- or references.

SET NAMES utf8mb4;

-- Single-row settings table (id is always 1) rather than scattering wallet
-- config across env vars or hardcoded constants — this must be editable
-- by a Super Administrator without a code deploy, since it controls where
-- real money is expected to go.
CREATE TABLE IF NOT EXISTS payment_settings (
  id TINYINT PRIMARY KEY DEFAULT 1,
  wallet_provider VARCHAR(80) NOT NULL,
  wallet_account_number VARCHAR(40) NOT NULL,
  wallet_account_name VARCHAR(160) NOT NULL,
  price_per_term DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT 'Naira per term; 0.00 until a Super Administrator sets a real price — see CHANGELOG',
  contact_note TEXT NULL COMMENT 'shown on invoices — who/how to contact if there is a payment problem',
  updated_by CHAR(36) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_payment_settings_singleton CHECK (id = 1),
  CONSTRAINT fk_payment_settings_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

INSERT IGNORE INTO payment_settings (id, wallet_provider, wallet_account_number, wallet_account_name, price_per_term, contact_note)
VALUES (1, 'MoniePoint', '8166823332', 'SHEHU Ibrahim', 0.00, 'For payment questions or issues, contact SHEHU Ibrahim via the wallet account above.');

CREATE TABLE IF NOT EXISTS invoices (
  id CHAR(36) PRIMARY KEY,
  reference_code VARCHAR(32) NOT NULL,
  school_id CHAR(36) NOT NULL,
  subscription_id CHAR(36) NOT NULL,
  session VARCHAR(32) NOT NULL,
  term VARCHAR(16) NOT NULL,
  terms_covered TINYINT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  -- Snapshotted at generation time, deliberately NOT looked up live from
  -- payment_settings on every read — if the wallet changes later, an
  -- already-issued invoice must keep showing what the school was actually
  -- told to pay into, for audit/dispute purposes.
  wallet_provider VARCHAR(80) NOT NULL,
  wallet_account_number VARCHAR(40) NOT NULL,
  wallet_account_name VARCHAR(160) NOT NULL,
  status ENUM('PENDING','PAYMENT_SUBMITTED','VERIFIED','REJECTED') NOT NULL DEFAULT 'PENDING',
  receipt_note TEXT NULL COMMENT 'free text the school submits: teller number, transfer reference, date — no file upload, matches the manual-verification-only payment model',
  receipt_submitted_at DATETIME NULL,
  rejected_reason TEXT NULL,
  requested_by CHAR(36) NULL,
  verified_by CHAR(36) NULL,
  verified_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_invoices_reference_code (reference_code),
  CONSTRAINT fk_invoices_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_invoices_subscription FOREIGN KEY (subscription_id) REFERENCES school_subscriptions(id) ON DELETE CASCADE,
  CONSTRAINT fk_invoices_requested_by FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_invoices_verified_by FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_invoices_term CHECK (term IN ('T1','T2','T3')),
  CONSTRAINT chk_invoices_terms_covered CHECK (terms_covered BETWEEN 1 AND 3)
);

CREATE INDEX idx_invoices_school ON invoices(school_id);
CREATE INDEX idx_invoices_status ON invoices(status);
CREATE INDEX idx_invoices_subscription ON invoices(subscription_id);

CREATE TRIGGER trg_invoices_uuid BEFORE INSERT ON invoices
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;
