-- TEMIS Migration 018: School letterhead / exam paper branding (Phase 1,
-- Item 3 of the Question Generator Enhancement Plan).
--
-- WHY: questionPaper.service.js (migration 010) already prints logo, name,
-- address, and an accent color on generated exam papers - this migration
-- adds the fields that were still missing (phone/email/website, and a
-- school's customisation choices for the paper header/footer) so a school
-- can fully brand its own exam papers without another migration later.
--
-- Convention match: `phone`/`email`/`website` are plain columns (same
-- pattern as `motto`/`address` already on this table) since they're
-- simple scalar values queried directly by name. `letterhead` is a single
-- LONGTEXT JSON blob (same pattern as `ai_question_sets.generated_content`
-- and `schools.metadata`) for the customisation bundle, since those
-- fields are read together, only by the PDF renderer, and adding a new
-- customisation option later should not need another migration.

SET NAMES utf8mb4;

ALTER TABLE schools
  ADD COLUMN phone VARCHAR(32) NULL AFTER address,
  ADD COLUMN email VARCHAR(255) NULL AFTER phone,
  ADD COLUMN website VARCHAR(255) NULL AFTER email,
  ADD COLUMN letterhead LONGTEXT NULL COMMENT 'JSON: {headerAlignment, logoPosition, logoSize, footerText, watermarkText, showSignatureArea} - exam-paper branding customisation, application-level JSON not native column type per this project''s existing convention (see generated_content, metadata)' AFTER website;
