-- TEMIS Migration 023: Generic sync record store for the offline
-- push/pull endpoint (sync.controller.js -> services/sync.service.js).
--
-- *** THIS MIGRATION'S CREATE TABLE NEVER TAKES EFFECT ON A REAL DATABASE. ***
-- `sync_records` was already created by 001_init.sql with a DIFFERENT
-- shape (id CHAR(36) PRIMARY KEY, client_rev, server_rev, op, a `status`
-- ENUM, no `deleted`/`created_at`, UNIQUE KEY uq_sync_record instead of
-- PRIMARY KEY (collection, record_id)). Because the CREATE TABLE below
-- says IF NOT EXISTS, it silently no-ops against that already-live
-- table — the schema documented below was designed but never deployed.
-- This caused a real production defect (audit finding D-04, fixed
-- 2026-09-18): sync.repository.js was written against THIS migration's
-- `rev` column, which does not exist on the live table (the live column
-- is `server_rev`). Every offline sync push failed with
-- `Unknown column 'rev'` against a real database until that was fixed.
-- The two CREATE INDEX statements at the bottom of this file DO still
-- run (they don't check for existing tables), creating indexes on the
-- already-live 001 table under different names than 001's own
-- idx_sync_school_updated / idx_sync_collection — redundant, not
-- harmful, but worth knowing about if anyone audits index usage later.
--
-- Do not resurrect this file's schema (e.g. by copying its column names
-- into new code) without first confirming what's actually live via
-- `SHOW CREATE TABLE sync_records` — see tests/unit/
-- sync-records-schema-contract.test.js, which fails loudly if
-- sync.repository.js ever drifts from the real, 001-defined columns
-- again.
--
-- WHY A GENERIC TABLE, NOT 20 TYPED ONES:
-- TEMIS_SYNC_ARRAYS in index.html lists 20 collections
-- (schools, students, transfers, audit, inspections, teachers, fmHistory,
-- subjects, leadership, teacherEvals, observations, compliance,
-- correctiveActions, inspectorAssignments, loginHistory, deviceSignOuts,
-- vocationalRecords, learningMaterials, templates, templateVersions) plus
-- 7 TEMIS_SYNC_MAPS keyed collections (attendance, results, formMasters,
-- teacherAtt, subjectReg, islamiyyaRecords, boardingRecords). Only four of
-- the array collections (schools, students, teachers, subjects) have a
-- typed backend table + repository built so far (school/student/staff/
-- subject.repository.js) — the other 23 have no typed table anywhere in
-- this checkpoint. Building 23 more typed tables/repositories, each
-- reconciled against a client-side shape that was never designed with a
-- normalized schema in mind (e.g. `fmHistory`, `teacherEvals`,
-- `correctiveActions`), is a much larger effort than this session's scope.
--
-- SCOPE DECISION (recorded here, and in the changelog entry this
-- migration ships with): every one of the 27 collections goes through
-- this one generic JSON-payload store. This makes push/pull WORK — a
-- device's queued changes are durably persisted and other devices can
-- pull them back — without inventing 23 speculative schemas. It does
-- NOT populate the typed `students`/`staff`/`subjects`/`schools` tables
-- from a sync push — a record synced via this generic path today does
-- not show up in a REST GET /students call from the Student domain.
-- Reconciling the generic store with the four typed tables (so a synced
-- student becomes a real `students` row, not just a JSON blob) is
-- explicitly flagged as unfinished follow-up work, not silently assumed
-- solved by this migration.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS sync_records (
  collection VARCHAR(64) NOT NULL,
  record_id VARCHAR(191) NOT NULL,
  school_id CHAR(36) NULL COMMENT 'NULL for collections with no natural school scope (e.g. a central-level audit row); most collections carry one',
  payload LONGTEXT NOT NULL COMMENT 'JSON — the client record, minus _sync* bookkeeping fields (stripSyncFields on the client side)',
  rev INT NOT NULL DEFAULT 1 COMMENT 'server-side revision counter, incremented on every accepted write',
  device_id VARCHAR(64) NOT NULL COMMENT 'the device whose write last won — used for same-device-resync and conflict detection',
  deleted TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (collection, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_sync_records_school ON sync_records(school_id);
CREATE INDEX idx_sync_records_updated ON sync_records(updated_at);
