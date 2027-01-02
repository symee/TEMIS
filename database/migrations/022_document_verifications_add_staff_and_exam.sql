-- TEMIS Migration 022: add STAFF_ID_CARD and EXAM_SLIP to
-- document_verifications.document_type.
--
-- WHY: migration 021's own comment deliberately deferred these two values
-- ("STAFF_ID_CARD and EXAM_SLIP are Steps 6-7, not this one") so the enum
-- would only widen for a type actually being wired in the same step. This
-- is that step — Steps 6 and 7 of INTEGRATION-CHANGELOG.md land in the
-- same session as this migration, so widening now matches the same rule
-- that justified NOT widening in 021.
--
-- Same MODIFY COLUMN approach as 021 (MySQL has no ALTER TYPE ... ADD
-- VALUE for a VARCHAR-backed inline ENUM) — preserves every existing row
-- and value; all 9 pre-existing enum values (the original 8 from
-- migration 020 plus ID_CARD from 021) are carried forward unchanged.

SET NAMES utf8mb4;

ALTER TABLE document_verifications
  MODIFY COLUMN document_type
  ENUM('REPORT_CARD','TRANSCRIPT','CERTIFICATE','LETTER','ADMISSION','TRANSFER','RECOMMENDATION','APPROVAL','ID_CARD','STAFF_ID_CARD','EXAM_SLIP')
  NOT NULL;
