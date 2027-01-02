-- TEMIS Migration 024: Reduce the learning-material file-size cap from
-- 30MB to 2MB.
--
-- WHY: explicit instruction from the project owner (not a bug fix) --
-- document/file uploads (docx, PDF, and every other non-image file type
-- learning_material_files accepts) are now capped at 2MB, down from the
-- 30MB "revisit with the user before raising this" placeholder migration
-- 005 shipped with. Picture uploads (school_assets: SCHOOL_LOGO/
-- SCHOOL_STAMP/ES_SIGNATURE/HEAD_SIGNATURE) are a SEPARATE table with its
-- own separate 500KB CHECK constraint (chk_school_asset_size, migration
-- 001) that this migration does not touch -- it was already exactly
-- 500KB before this instruction arrived, so nothing there needed to
-- change; this migration is scoped only to the non-image file cap.
--
-- Convention match: never edit an already-shipped migration file in
-- place (006/007/011/012/015/016/017/018/019/021 all follow this same
-- additive-ALTER pattern rather than rewriting 001/005 directly).
--
-- DROP CONSTRAINT / ADD CONSTRAINT (not MySQL's newer DROP CHECK
-- shorthand) for the same cross-engine reason db.js's own UUID-trigger
-- comment already gives elsewhere in this project: this schema targets
-- "XAMPP MySQL/MariaDB, phpMyAdmin, localhost, shared hosting" (001's own
-- header), and DROP CONSTRAINT/ADD CONSTRAINT CHECK is the syntax both
-- MySQL (8.0.19+) and MariaDB (10.2.1+) agree on, unlike MySQL's
-- MariaDB-incompatible DROP CHECK shorthand.

SET NAMES utf8mb4;

ALTER TABLE learning_material_files
  DROP CONSTRAINT chk_lmf_size;

ALTER TABLE learning_material_files
  ADD CONSTRAINT chk_lmf_size CHECK (file_size > 0 AND file_size <= 2097152); -- 2MB, down from 30MB (migration 005)
