-- TEMIS MySQL/MariaDB Schema
-- Compatible with XAMPP MySQL/MariaDB, phpMyAdmin, localhost, shared hosting.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS schools (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  ownership ENUM('GOVERNMENT','INDEPENDENT','COMMUNITY','ISLAMIYYA','ALMAJIRI','VOCATIONAL') NOT NULL,
  ward VARCHAR(128) NOT NULL,
  status ENUM('ACTIVE','INACTIVE','DISABLED','LOCKED','PENDING','APPROVED','PROVISIONAL','REJECTED','COMPLETED','WITHDRAWN') NOT NULL DEFAULT 'PENDING',
  motto VARCHAR(255),
  address LONGTEXT,
  color VARCHAR(32),
  lat DECIMAL(10,6),
  lng DECIMAL(10,6),
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(80) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('SUPER_ADMIN','ADMIN','EMIS','ES','INSPECTOR','AUDITOR','HEAD','HEADTEACHER','SCHOOL_ADMIN','TEACHER','FORMMASTER','EXAM','GUIDANCE','PARENT','STUDENT') NOT NULL,
  school_id CHAR(36) NULL,
  status ENUM('ACTIVE','INACTIVE','DISABLED','LOCKED','PENDING','APPROVED','PROVISIONAL','REJECTED','COMPLETED','WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  failed_attempts INT NOT NULL DEFAULT 0,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT chk_school_role_has_school CHECK (role NOT IN ('HEAD','HEADTEACHER','SCHOOL_ADMIN','TEACHER','FORMMASTER','EXAM','GUIDANCE') OR school_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_users_school ON users(school_id);

CREATE TABLE IF NOT EXISTS students (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  usi VARCHAR(64) NOT NULL UNIQUE,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  sex CHAR(1),
  dob DATE NOT NULL,
  grade VARCHAR(80) NOT NULL,
  stage VARCHAR(80),
  status ENUM('ACTIVE','INACTIVE','DISABLED','LOCKED','PENDING','APPROVED','PROVISIONAL','REJECTED','COMPLETED','WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
  guardian_name VARCHAR(160),
  guardian_phone VARCHAR(40),
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  CONSTRAINT fk_students_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT chk_students_sex CHECK (sex IN ('M','F') OR sex IS NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_students_school ON students(school_id);
CREATE INDEX idx_students_school_grade ON students(school_id, grade);
CREATE INDEX idx_students_name_dob ON students(first_name, last_name, dob);

CREATE TABLE IF NOT EXISTS staff (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  code VARCHAR(80) NOT NULL UNIQUE,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  sex CHAR(1),
  dob DATE NULL,
  phone VARCHAR(40),
  qualification VARCHAR(120),
  employment VARCHAR(80),
  appointed DATE NULL,
  trcn VARCHAR(120),
  active TINYINT(1) NOT NULL DEFAULT 1,
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  CONSTRAINT fk_staff_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT chk_staff_sex CHECK (sex IN ('M','F') OR sex IS NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_staff_school ON staff(school_id);

CREATE TABLE IF NOT EXISTS subjects (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  code VARCHAR(16) NOT NULL,
  name VARCHAR(255) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'CORE',
  subject_group VARCHAR(120) NOT NULL DEFAULT 'General',
  compulsory TINYINT(1) NOT NULL DEFAULT 0,
  practical TINYINT(1) NOT NULL DEFAULT 0,
  weight DECIMAL(5,2) NOT NULL DEFAULT 1.00,
  grading_type VARCHAR(40) NOT NULL DEFAULT 'STANDARD',
  teacher_id CHAR(36) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  metadata LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_subject_school_code (school_id, code),
  CONSTRAINT fk_subjects_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_subjects_teacher FOREIGN KEY (teacher_id) REFERENCES staff(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_subjects_school ON subjects(school_id);

CREATE TABLE IF NOT EXISTS subject_classes (
  school_id CHAR(36) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  subject_id CHAR(36) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (school_id, grade, subject_id),
  CONSTRAINT fk_subject_classes_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_subject_classes_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_subject_classes_school_grade ON subject_classes(school_id, grade);

CREATE TABLE IF NOT EXISTS student_subjects (
  student_id CHAR(36) NOT NULL,
  subject_id CHAR(36) NOT NULL,
  school_id CHAR(36) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (student_id, subject_id),
  CONSTRAINT fk_student_subjects_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_student_subjects_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
  CONSTRAINT fk_student_subjects_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_student_subjects_school ON student_subjects(school_id);
CREATE INDEX idx_student_subjects_student ON student_subjects(student_id);

CREATE TABLE IF NOT EXISTS grading_schemes (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  grading_type VARCHAR(40) NOT NULL,
  min_score DECIMAL(5,2) NOT NULL,
  grade VARCHAR(40) NOT NULL,
  remark VARCHAR(160) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_grading (school_id, grading_type, min_score, grade),
  CONSTRAINT fk_grading_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admissions (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NULL,
  applicant LONGTEXT NULL,
  status ENUM('ACTIVE','INACTIVE','DISABLED','LOCKED','PENDING','APPROVED','PROVISIONAL','REJECTED','COMPLETED','WITHDRAWN') NOT NULL DEFAULT 'PENDING',
  created_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_admissions_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT fk_admissions_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
  CONSTRAINT fk_admissions_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_admissions_school ON admissions(school_id);

CREATE TABLE IF NOT EXISTS leadership_roles (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  role VARCHAR(80) NOT NULL,
  session VARCHAR(32) NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NULL,
  assigned_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_leadership_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_leadership_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_leadership_user FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_leadership_school ON leadership_roles(school_id);

CREATE TABLE IF NOT EXISTS transfers (
  id CHAR(36) PRIMARY KEY,
  student_id CHAR(36) NOT NULL,
  from_school_id CHAR(36) NOT NULL,
  to_school_id CHAR(36) NOT NULL,
  reason LONGTEXT,
  state VARCHAR(64) NOT NULL DEFAULT 'REQUESTED',
  requested_by CHAR(36) NULL,
  decided_by CHAR(36) NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_transfers_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_transfers_from_school FOREIGN KEY (from_school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT fk_transfers_to_school FOREIGN KEY (to_school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT fk_transfers_requested_by FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_transfers_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_transfer_different CHECK (from_school_id <> to_school_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_transfers_from_school ON transfers(from_school_id);
CREATE INDEX idx_transfers_to_school ON transfers(to_school_id);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  attendance_date DATE NOT NULL,
  submitted_by CHAR(36) NULL,
  submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance_session (school_id, grade, attendance_date),
  CONSTRAINT fk_attendance_sessions_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_attendance_sessions_user FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_attendance_sessions_school ON attendance_sessions(school_id);
CREATE INDEX idx_attendance_sessions_school_date ON attendance_sessions(school_id, attendance_date);

CREATE TABLE IF NOT EXISTS attendance_marks (
  session_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  school_id CHAR(36) NOT NULL,
  mark CHAR(1) NOT NULL,
  PRIMARY KEY (session_id, student_id),
  CONSTRAINT fk_attendance_marks_session FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_attendance_marks_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_attendance_marks_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT chk_attendance_mark CHECK (mark IN ('P','A','L','E'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_attendance_marks_school ON attendance_marks(school_id);
CREATE INDEX idx_attendance_marks_school_student ON attendance_marks(school_id, student_id);

CREATE TABLE IF NOT EXISTS result_sheets (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  grade VARCHAR(80) NOT NULL,
  term VARCHAR(16) NOT NULL,
  session VARCHAR(32) NOT NULL,
  locked TINYINT(1) NOT NULL DEFAULT 0,
  locked_by CHAR(36) NULL,
  locked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_result_sheet (school_id, grade, term, session),
  CONSTRAINT fk_result_sheets_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_result_sheets_user FOREIGN KEY (locked_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_result_sheets_school ON result_sheets(school_id);

CREATE TABLE IF NOT EXISTS result_scores (
  sheet_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  subject_id CHAR(36) NOT NULL,
  school_id CHAR(36) NOT NULL,
  ca1 DECIMAL(5,2) DEFAULT 0,
  ca2 DECIMAL(5,2) DEFAULT 0,
  ca3 DECIMAL(5,2) DEFAULT 0,
  exam DECIMAL(5,2) DEFAULT 0,
  practical_score DECIMAL(5,2) NULL,
  skill_score DECIMAL(5,2) NULL,
  metadata LONGTEXT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (sheet_id, student_id, subject_id),
  CONSTRAINT fk_result_scores_sheet FOREIGN KEY (sheet_id) REFERENCES result_sheets(id) ON DELETE CASCADE,
  CONSTRAINT fk_result_scores_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  CONSTRAINT fk_result_scores_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
  CONSTRAINT fk_result_scores_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT chk_result_scores_ca1 CHECK (ca1 >= 0 AND ca1 <= 10),
  CONSTRAINT chk_result_scores_ca2 CHECK (ca2 >= 0 AND ca2 <= 10),
  CONSTRAINT chk_result_scores_ca3 CHECK (ca3 >= 0 AND ca3 <= 10),
  CONSTRAINT chk_result_scores_exam CHECK (exam >= 0 AND exam <= 70),
  CONSTRAINT chk_result_scores_practical CHECK (practical_score IS NULL OR (practical_score >= 0 AND practical_score <= 100)),
  CONSTRAINT chk_result_scores_skill CHECK (skill_score IS NULL OR (skill_score >= 0 AND skill_score <= 100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_result_scores_school ON result_scores(school_id);
CREATE INDEX idx_result_scores_sheet_student ON result_scores(sheet_id, student_id);
CREATE INDEX idx_result_scores_school_subject ON result_scores(school_id, subject_id);

CREATE TABLE IF NOT EXISTS graduations (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  stage VARCHAR(80) NOT NULL,
  session VARCHAR(32) NOT NULL,
  certificate_no VARCHAR(120) NOT NULL UNIQUE,
  issued_by CHAR(36) NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metadata LONGTEXT NULL,
  CONSTRAINT fk_graduations_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT fk_graduations_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_graduations_user FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_graduations_school ON graduations(school_id);

CREATE TABLE IF NOT EXISTS certificates (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  student_id CHAR(36) NOT NULL,
  certificate_type VARCHAR(80) NOT NULL,
  certificate_no VARCHAR(120) NOT NULL UNIQUE,
  verification_hash VARCHAR(160) NOT NULL UNIQUE,
  payload LONGTEXT NULL,
  issued_by CHAR(36) NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at DATETIME NULL,
  CONSTRAINT fk_certificates_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE RESTRICT,
  CONSTRAINT fk_certificates_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE RESTRICT,
  CONSTRAINT fk_certificates_user FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_certificates_school ON certificates(school_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NULL,
  actor_user_id CHAR(36) NULL,
  actor_username VARCHAR(80),
  action VARCHAR(120) NOT NULL,
  detail LONGTEXT,
  ip VARCHAR(45),
  user_agent LONGTEXT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_user FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_audit_school ON audit_logs(school_id);
CREATE INDEX idx_audit_action ON audit_logs(action);

CREATE TABLE IF NOT EXISTS sync_records (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NULL,
  collection VARCHAR(80) NOT NULL,
  record_id VARCHAR(160) NOT NULL,
  payload LONGTEXT NULL,
  op VARCHAR(24) NOT NULL DEFAULT 'UPSERT',
  client_rev INT NOT NULL DEFAULT 1,
  server_rev INT NOT NULL DEFAULT 1,
  device_id VARCHAR(80),
  status ENUM('PENDING','SYNCED','CONFLICT','ERROR','DELETED') NOT NULL DEFAULT 'SYNCED',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_sync_record (collection, record_id),
  CONSTRAINT fk_sync_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_sync_school_updated ON sync_records(school_id, updated_at);
CREATE INDEX idx_sync_collection ON sync_records(collection);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NULL,
  collection VARCHAR(80) NOT NULL,
  record_id VARCHAR(160) NOT NULL,
  device_id VARCHAR(80),
  local_payload LONGTEXT NULL,
  server_payload LONGTEXT NULL,
  reason LONGTEXT NOT NULL,
  resolved_by CHAR(36) NULL,
  resolved_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sync_conflicts_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_sync_conflicts_user FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_sync_conflicts_school ON sync_conflicts(school_id);

CREATE TABLE IF NOT EXISTS school_assets (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  asset_type ENUM('SCHOOL_LOGO','SCHOOL_STAMP','ES_SIGNATURE','HEAD_SIGNATURE') NOT NULL,
  mime_type VARCHAR(40) NOT NULL,
  file_size INT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  image_data LONGBLOB NOT NULL,
  width INT,
  height INT,
  created_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_school_asset (school_id, asset_type),
  CONSTRAINT fk_school_assets_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_school_assets_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_school_asset_mime CHECK (mime_type IN ('image/png','image/jpeg')),
  CONSTRAINT chk_school_asset_size CHECK (file_size > 0 AND file_size <= 500000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX idx_school_assets_school ON school_assets(school_id);
CREATE INDEX idx_school_assets_sha ON school_assets(sha256);

SET FOREIGN_KEY_CHECKS = 1;

-- Auto-generate UUID for id columns on insert.
-- CHAR(36) PRIMARY KEY columns intentionally carry no DEFAULT clause: MySQL
-- supports DEFAULT (UUID()) on a plain CHAR(36) column, but this is a known
-- fragile/version-dependent area on MariaDB (confirmed against a real,
-- tested MariaDB/XAMPP install — see temis_db.sql, the source of this fix).
-- A BEFORE INSERT trigger is the portable approach: it works identically on
-- any MySQL/MariaDB version, since UUID() runs as procedural trigger logic
-- rather than relying on the CREATE TABLE parser accepting a DEFAULT clause.
--
-- NOTE for anyone running this file through a tool other than this
-- project's migrate.js (e.g. the interactive `mysql` CLI or phpMyAdmin's
-- SQL tab): those tools need `DELIMITER $$ ... $$ DELIMITER ;` around
-- multi-statement trigger bodies, since they parse on every semicolon by
-- default. This file deliberately omits that wrapper because migrate.js
-- (src/scripts/migrate.js) sends this file's contents to mysql2 with
-- multipleStatements enabled, which forwards the text to the server for
-- real protocol-level parsing — each CREATE TRIGGER...BEGIN...END is one
-- statement to the server regardless of the semicolons inside it, and a
-- DELIMITER line is not valid SQL the server understands, so adding one
-- here would break migrate.js. If importing this file by hand through
-- phpMyAdmin or the mysql CLI instead, wrap each trigger body in
-- DELIMITER $$ / $$ DELIMITER ; first — see database/phpmyadmin/temis_db_full.sql
-- for that ready-to-import form.

CREATE TRIGGER trg_schools_uuid BEFORE INSERT ON schools
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_users_uuid BEFORE INSERT ON users
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_students_uuid BEFORE INSERT ON students
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_staff_uuid BEFORE INSERT ON staff
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_subjects_uuid BEFORE INSERT ON subjects
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_grading_schemes_uuid BEFORE INSERT ON grading_schemes
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_admissions_uuid BEFORE INSERT ON admissions
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_leadership_roles_uuid BEFORE INSERT ON leadership_roles
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
  IF NEW.from_date IS NULL OR NEW.from_date = '0000-00-00' THEN
    SET NEW.from_date = CURDATE();
  END IF;
END;

CREATE TRIGGER trg_transfers_uuid BEFORE INSERT ON transfers
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_attendance_sessions_uuid BEFORE INSERT ON attendance_sessions
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_result_sheets_uuid BEFORE INSERT ON result_sheets
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_graduations_uuid BEFORE INSERT ON graduations
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_certificates_uuid BEFORE INSERT ON certificates
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_audit_logs_uuid BEFORE INSERT ON audit_logs
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_sync_records_uuid BEFORE INSERT ON sync_records
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_sync_conflicts_uuid BEFORE INSERT ON sync_conflicts
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

CREATE TRIGGER trg_school_assets_uuid BEFORE INSERT ON school_assets
FOR EACH ROW
BEGIN
  IF NEW.id IS NULL OR NEW.id = '' THEN
    SET NEW.id = UUID();
  END IF;
END;

