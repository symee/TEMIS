-- TEMIS Migration 021: add ID_CARD to document_verifications.document_type.
--
-- WHY: Step 2 of the Template Designer / Staff ID Card / Exam Slip
-- integration (see INTEGRATION-CHANGELOG.md) unifies verification onto
-- this table for every document-issuing path, not just the backend
-- PDFKit one migration 020 originally covered. ID Card is the first
-- client-rendered type wired through it (see document.controller.js's
-- mintCode() and index.html's mintVerificationCode()); STAFF_ID_CARD and
-- EXAM_SLIP are Steps 6-7, not this one, so they are deliberately not
-- added here — a migration should only widen the enum for a type that
-- is actually being wired in the same step, not speculatively ahead of
-- it.
--
-- MySQL has no ALTER TYPE ... ADD VALUE equivalent for an inline
-- VARCHAR-backed ENUM column the way Postgres does — the whole column
-- has to be redefined. MODIFY COLUMN preserves existing rows and their
-- values (all pre-existing rows use one of the original 8 values, all
-- still present here) and does not require a table rebuild beyond the
-- column definition itself.

SET NAMES utf8mb4;

ALTER TABLE document_verifications
  MODIFY COLUMN document_type
  ENUM('REPORT_CARD','TRANSCRIPT','CERTIFICATE','LETTER','ADMISSION','TRANSFER','RECOMMENDATION','APPROVAL','ID_CARD')
  NOT NULL;
