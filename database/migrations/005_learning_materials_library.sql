-- TEMIS MySQL/MariaDB migration 005
-- Learning Materials Library + Book Store.
--
-- Design decided through explicit discussion with the user, not assumed:
--   * Every material has ONE owning school OR is centrally-owned (owner_type).
--     There is no in-between "co-owned" state.
--   * School-owned materials default to PRIVATE (visible only to staff at
--     the owning school). The owning school can toggle is_public at any
--     time, in either direction — re-toggling back to private is
--     explicitly allowed, this is not a one-way "publish" action.
--   * Centrally-owned materials (uploaded by ADMIN/ES, not tied to one
--     school) go live system-wide immediately — no separate approval step,
--     since ADMIN/ES already carry that authority elsewhere in this schema.
--   * A school HEAD/HEADTEACHER submitting to the Book Store is NOT treated
--     as centrally-owned — it is a school-owned material (owner_type=SCHOOL)
--     that happens to be book-shaped (material_type='BOOK'). It carries the
--     same is_public toggle as any other school material, owned by their
--     school, not the system. This was a specific, deliberate clarification
--     from the user: a HEAD's submission defaults to their own choice of
--     public/private, unlike an ADMIN/ES submission which is system-wide
--     by definition because it isn't tied to any one school to begin with.
--   * Within a school, ALL active staff at that school can see that
--     school's private materials — not just the uploader. There is no
--     narrower (e.g. per-grade-only) visibility tier for private items.
--
-- Offline rule (the one deliberate, narrowly-scoped exception in this
-- entire project to date):
--   * School-owned materials (notes, past questions, school-submitted
--     books) are offline-first like every other entity in this app.
--   * Centrally-hosted Book Store files (owner_type='CENTRAL' AND
--     storage_mode='HOSTED', i.e. NOT an external link) explicitly
--     require connectivity to fetch — confirmed directly with the user,
--     not assumed. This is recorded here so it is never silently treated
--     as another offline-sync collection by a future session. External
--     links (storage_mode='LINK') obviously need internet too, but that
--     is just how a hyperlink works, not a new policy exception.
--
-- Categorization is intentionally free-text/ENUM, NOT a foreign key to the
-- `subjects` table: `subjects` is school-scoped
-- (UNIQUE KEY uq_subject_school_code (school_id, code) in 001_init.sql),
-- so a subject_id from one school's catalog is meaningless to a different
-- school browsing public materials. A public/shared catalog cannot be
-- built on top of a per-school foreign key — this was checked against the
-- actual schema before designing this table, not assumed.
--
-- ============================================================
-- FILE CONTENT STORAGE ARCHITECTURE
-- ============================================================
-- learning_materials (below) holds METADATA ONLY — title, type, stage,
-- grade, subject, is_public, and file_name/file_mime/file_size/sha256 as
-- DESCRIPTIVE fields. It does NOT embed the file bytes; the relationship
-- to the actual content is inferred via material_id on
-- learning_material_files instead, so a metadata-only query (the
-- browse/search list) never has to touch or even know about the heavy
-- blob table.
--
-- learning_material_files holds the actual bytes, in its OWN table,
-- deliberately separate from learning_materials — the same reason
-- school_assets keeps image_data in its own row rather than inline with
-- other school fields: a SELECT against the metadata table for a
-- browse/search UI must never drag multi-megabyte blobs along with it.
--
-- Two genuinely different trust models, by owner_type — this is the most
-- important architectural distinction in this file and must not be
-- collapsed into "just store files the same way for everyone":
--
--   * owner_type = 'CENTRAL' (Book Store entries added by SUPER_ADMIN/
--     ADMIN/ES): the database IS the single source of truth. There is no
--     "original device" — the file was uploaded once, centrally, and this
--     table is the only copy that matters. A device fetches it on demand
--     (Book Store hosted files require connectivity, are NOT
--     offline-first, per the user's explicit decision above) and may
--     cache it locally afterward, but the database row is authoritative.
--
--   * owner_type = 'SCHOOL' (a school's own notes/past-questions/books):
--     the DEVICE that created the material is the source of truth, not
--     this table. This table acts as a RELAY/CACHE so that when a school
--     marks a material public, OTHER schools' devices have somewhere to
--     pull the bytes from once that material's metadata has synced to
--     them — but the file row here is only as current as the last time
--     the owning device successfully pushed it. This is consistent with
--     how every other entity in this app already works (the frontend's
--     local IndexedDB copy is authoritative; the backend's sync_records
--     table is a relay other devices pull from) — file bytes for SCHOOL
--     materials follow the same pattern, just through a dedicated
--     endpoint instead of the generic JSON sync payload, because a
--     multi-megabyte file cannot reasonably travel inside a JSON sync
--     batch capped at 10MB total across the whole request (checked
--     directly against src/app.js's actual express.json({limit:'10mb'})
--     config before assuming this would fit, not assumed). The dedicated
--     file endpoint uses express.raw() instead, which is built into
--     Express 4.16+ (already the version in use here) and needed no new
--     dependency — checked before relying on it, since this sandbox
--     cannot install new packages.
--
-- Practical effect of this split: a school's own material is fully
-- offline-first end to end (created, edited, and usable with zero
-- connectivity, exactly like every other entity in this app); the upload
-- to the relay table only happens opportunistically when that device next
-- has connectivity, and that upload is what makes the file reachable by
-- OTHER schools once the material is public. A material a school keeps
-- private the whole time it exists may never need to push its file
-- content to this table at all if no other school ever needs to read it
-- — only the small metadata row needs to leave the device for that case,
-- since private visibility never requires another school to fetch bytes.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS learning_materials (
  id CHAR(36) PRIMARY KEY,
  owner_type ENUM('SCHOOL','CENTRAL') NOT NULL,
  school_id CHAR(36) NULL,                          -- required when owner_type='SCHOOL', NULL when 'CENTRAL'
  uploaded_by CHAR(36) NULL,                          -- references users(id); who actually submitted it
  title VARCHAR(255) NOT NULL,
  description LONGTEXT NULL,
  material_type ENUM('LESSON_NOTE','PAST_QUESTIONS','SCHEME_OF_WORK','SYLLABUS','BOOK','OTHER') NOT NULL DEFAULT 'OTHER',
  stage ENUM('ECCE','LOWER_BASIC','UPPER_BASIC','SENIOR_SECONDARY','ISLAMIYYA','ALMAJIRI','VOCATIONAL') NULL,
  grade VARCHAR(40) NULL,                            -- free-text grade label, matches frontend GRADES list (e.g. "Lower Basic 5"); NULL = applies to all grades in the stage
  subject_name VARCHAR(120) NULL,                    -- free-text subject NAME, not a subject_id — see migration header for why
  term ENUM('T1','T2','T3') NULL,                    -- NULL = not term-specific (e.g. a syllabus spanning the whole year)
  is_public TINYINT(1) NOT NULL DEFAULT 0,            -- only meaningful when owner_type='SCHOOL'; re-toggleable in either direction at any time
  storage_mode ENUM('HOSTED','LINK') NOT NULL DEFAULT 'HOSTED',
  external_url VARCHAR(2048) NULL,                    -- required when storage_mode='LINK'
  file_name VARCHAR(255) NULL,                        -- original filename, when storage_mode='HOSTED'
  file_mime VARCHAR(120) NULL,
  file_size INT NULL,                                 -- bytes; NULL for LINK rows
  sha256 VARCHAR(64) NULL,                             -- content hash, same convention as school_assets — lets duplicate uploads be detected
  status ENUM('ACTIVE','ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  CONSTRAINT fk_learning_materials_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_learning_materials_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_learning_materials_owner CHECK (
    (owner_type = 'SCHOOL' AND school_id IS NOT NULL) OR
    (owner_type = 'CENTRAL' AND school_id IS NULL)
  ),
  CONSTRAINT chk_learning_materials_storage CHECK (
    (storage_mode = 'LINK' AND external_url IS NOT NULL) OR
    (storage_mode = 'HOSTED')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_learning_materials_school ON learning_materials(school_id);
CREATE INDEX idx_learning_materials_owner ON learning_materials(owner_type, is_public);
CREATE INDEX idx_learning_materials_browse ON learning_materials(stage, grade, subject_name, material_type);
CREATE INDEX idx_learning_materials_sha ON learning_materials(sha256);

-- File bytes, deliberately separate from learning_materials — see the
-- architecture notes above. Must be created AFTER learning_materials
-- since it carries a foreign key to it (this ordering was a real mistake
-- in an earlier draft of this migration, caught and fixed before this
-- file was considered finished, not after — the original draft created
-- this table before learning_materials existed and before
-- FOREIGN_KEY_CHECKS was even disabled, which would have failed outright).
CREATE TABLE IF NOT EXISTS learning_material_files (
  id CHAR(36) PRIMARY KEY,
  material_id CHAR(36) NOT NULL,
  file_data LONGBLOB NOT NULL,
  file_mime VARCHAR(120) NOT NULL,
  file_size INT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  uploaded_by CHAR(36) NULL,
  source_device_id VARCHAR(64) NULL,                  -- the frontend's DEVICE_ID that pushed this blob, for SCHOOL materials; NULL for CENTRAL uploads done directly through an admin UI with no device-tracking concept
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_lmf_material FOREIGN KEY (material_id) REFERENCES learning_materials(id) ON DELETE CASCADE,
  CONSTRAINT fk_lmf_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_lmf_size CHECK (file_size > 0 AND file_size <= 31457280),  -- 30MB app-level cap; LONGBLOB itself supports far more, this is a deliberate sanity limit so a phone with limited storage never gets blindsided by an attempted huge download — revisit with the user before raising this
  UNIQUE KEY uq_lmf_material (material_id)              -- one current file per material; a re-upload replaces the row rather than accumulating versions, matching how every other entity in this app treats "the current record" rather than a version history
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_lmf_sha ON learning_material_files(sha256);

-- Tracks which schools have actually pulled a CENTRAL/hosted item, so the
-- frontend can show "already on this device" without re-fetching, and so
-- usage can be reported on later if needed. Deliberately NOT used for
-- school-owned materials (those flow through the existing generic
-- sync_records mechanism already used by every other entity).
CREATE TABLE IF NOT EXISTS learning_material_downloads (
  id CHAR(36) PRIMARY KEY,
  material_id CHAR(36) NOT NULL,
  school_id CHAR(36) NOT NULL,
  downloaded_by CHAR(36) NULL,
  downloaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_lmd_material FOREIGN KEY (material_id) REFERENCES learning_materials(id) ON DELETE CASCADE,
  CONSTRAINT fk_lmd_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_lmd_user FOREIGN KEY (downloaded_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_lmd_material_school (material_id, school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;

-- UUID-generation triggers, matching the project's established pattern
-- (BEFORE INSERT, no DELIMITER wrapper — see 001_init.sql for the full
-- rationale on why DEFAULT (UUID()) is avoided and why this file omits
-- DELIMITER specifically because migrate.js executes it through mysql2).

CREATE TRIGGER trg_learning_materials_uuid BEFORE INSERT ON learning_materials
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_learning_material_files_uuid BEFORE INSERT ON learning_material_files
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_learning_material_downloads_uuid BEFORE INSERT ON learning_material_downloads
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

SELECT '005_learning_materials_library applied: learning_materials, learning_material_files, learning_material_downloads created' AS migration_status;
