-- TEMIS Migration 020: Document verification.
--
-- WHY: verify.html's "verification" only ever checked a code's FORMAT
-- against a regex and showed a success message regardless — no backend
-- endpoint to check a real issued document existed anywhere. That's worse
-- than the feature not existing: it gave a fabricated code the same
-- reassuring result as a genuine one, in exactly the situation (checking
-- whether a certificate is forged) where that's most dangerous.
--
-- Design:
--  - One row per ISSUED DOCUMENT INSTANCE, not per student — a student
--    accumulates many documents (several report cards, a transcript, a
--    certificate) over time, each independently verifiable/revocable.
--    Separate from `usi` (utils/usi.js), which identifies the STUDENT
--    across all of them.
--  - Every field a verifier sees is SNAPSHOTTED at issue time
--    (student_name, school_name, title), not live-joined — a later
--    correction to the student's name, or the school's name changing,
--    must not silently rewrite what an already-issued document says it
--    verifies. This is deliberate, same reasoning as invoices snapshotting
--    wallet details (migration 014).
--  - `code` has real entropy (12 random base32-ish characters, see
--    documentVerification.repository.js's generator) because this is
--    looked up from a PUBLIC, unauthenticated endpoint — unlike the
--    6-digit invoice reference codes (migration 014), which are only ever
--    looked up by an authenticated party who already knows roughly which
--    invoice they're after, a document verification code must resist
--    enumeration/scraping by a stranger with no other information at all.
--  - `status` starts ACTIVE; REVOKED is for a wrongly-issued or
--    since-invalidated document (e.g. a certificate issued in error) —
--    the code stays looked-up-able so a verifier sees "this was revoked",
--    not a bare 404 that looks identical to a code that was never real.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS document_verifications (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(24) NOT NULL,
  document_type ENUM('REPORT_CARD','TRANSCRIPT','CERTIFICATE','LETTER','ADMISSION','TRANSFER','RECOMMENDATION','APPROVAL') NOT NULL,
  school_id CHAR(36) NOT NULL,
  school_name VARCHAR(255) NOT NULL COMMENT 'snapshotted at issue time — see migration comment',
  title VARCHAR(200) NOT NULL,
  student_name VARCHAR(160) NULL COMMENT 'snapshotted at issue time; NULL for non-student documents (e.g. a general LETTER)',
  usi VARCHAR(64) NULL COMMENT 'the student USI (utils/usi.js) this document was issued for, if any — a stable identifier separate from this row''s own one-per-document code',
  issued_by CHAR(36) NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status ENUM('ACTIVE','REVOKED') NOT NULL DEFAULT 'ACTIVE',
  revoked_by CHAR(36) NULL,
  revoked_at DATETIME NULL,
  revoked_reason TEXT NULL,
  CONSTRAINT fk_document_verifications_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_document_verifications_issued_by FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_document_verifications_revoked_by FOREIGN KEY (revoked_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX uq_document_verifications_code ON document_verifications(code);
CREATE INDEX idx_document_verifications_school ON document_verifications(school_id);
CREATE INDEX idx_document_verifications_usi ON document_verifications(usi);
