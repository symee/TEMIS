-- MOVED (2026-08-22): out of database/migrations/ — this file was never a
-- migration to be run by migrate.js/applyPendingMigrations(). It sat in
-- that directory with a non-numeric filename, which migrate.js's sort
-- (`parseInt(f.match(/^\d+/) || '0', 10)`) silently ranked as "0" — before
-- 001_init.sql — so on every boot it ran FIRST via the auto-apply-on-boot
-- path in app.js. Its own INSERTs mark 001-037 (except 024) as "applied"
-- in schema_migrations WITHOUT running their actual CREATE TABLE/ALTER
-- statements. On a database where those tables don't already exist by
-- hand (any fresh/incomplete DB), this poisons schema_migrations forever:
-- migrate.js sees those filenames as already-applied and skips them on
-- every subsequent restart, so the real schema never gets created
-- automatically — this is the "auto migration doesn't apply on restart"
-- bug. See RUNBOOK note below before ever running this file's INSERTs
-- again: confirm table-by-table with reconcile-migrations.js first.
--
-- TEMIS schema_migrations reconciliation — 2026-08-09
-- Generated from reconcile-migrations.js + reconcile-alters.js + the
-- one-off 012 check, all read-only against the live DB. 36 files
-- confirmed already applied by hand before this tracker existed;
-- 038 and 024 are genuinely pending; 039 is held out deliberately
-- (see note at the bottom — do not run without deciding first).

INSERT INTO schema_migrations (filename) VALUES
  ('001_init.sql'),
  ('002_school_signatures.sql'),
  ('003_validation_indexes_rls.sql'),
  ('004_nigerian_education_modules.sql'),
  ('005_learning_materials_library.sql'),
  ('006_school_geography.sql'),
  ('007_school_subscriptions.sql'),
  ('008_ai_question_sets.sql'),
  ('009_question_bank.sql'),
  ('010_question_papers.sql'),
  ('011_question_paper_versions.sql'),
  ('012_school_self_registration.sql'),
  ('013_refresh_tokens.sql'),
  ('014_payment_settings_and_invoices.sql'),
  ('015_retire_emis_es_roles.sql'),
  ('016_consolidate_head_school_admin_roles.sql'),
  ('017_ai_question_set_split_counts.sql'),
  ('018_school_letterhead.sql'),
  ('019_question_bank_rich_html.sql'),
  ('020_document_verifications.sql'),
  ('021_document_verifications_add_id_card.sql'),
  ('022_document_verifications_add_staff_and_exam.sql'),
  ('023_sync_records.sql'),
  ('025_form_master_assignments.sql'),
  ('026_teacher_attendance.sql'),
  ('027_form_master_history.sql'),
  ('028_leadership_roles_sync.sql'),
  ('029_login_history_and_device_sign_outs.sql'),
  ('030_audit_logs_natural_key.sql'),
  ('031_templates.sql'),
  ('032_inspections.sql'),
  ('033_teacher_evals.sql'),
  ('034_observations.sql'),
  ('035_compliance.sql'),
  ('036_corrective_actions.sql'),
  ('037_inspector_assignments.sql');

-- NOT included above (do not insert these blindly):
--   024_reduce_learning_material_file_size_limit.sql — confirmed still
--     pending (chk_lmf_size still allows the old 30MB limit). Run for
--     real via migrate.js, don't mark applied.
--   038_system_settings.sql — confirmed the table doesn't exist at all.
--     This is the one causing non-super-admin logins to 500. Run for
--     real via migrate.js, don't mark applied.
--   039_retire_inspector_assignments.sql — DROPS inspector_assignments,
--     confirmed to currently exist live. Held deliberately — see chat.
