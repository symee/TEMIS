-- TEMIS Migration 026: Teacher (staff) attendance.
--
-- The second, and final, of the two TEMIS_SYNC_MAPS collections named in
-- INTEGRATION-CHANGELOG.md's checkpoint as needing a genuine new schema
-- migration before either could be reconciled — `formMasters` (migration
-- 025) and this one.
--
-- Deliberately modeled on `attendance_sessions`/`attendance_marks`
-- (migration 001) — same session/marks split, same CHAR(1) mark column,
-- same P/A/L/E CHECK constraint — but checked against index.html's own
-- `pgTeachers()` "tatt" tab rather than assumed to be a drop-in copy:
-- teacher attendance has NO grade dimension. `const attKey = today + "|"
-- + sid;` (confirmed by reading it directly) is a two-part key, unlike
-- student attendance's three-part `date|schoolId|grade`, because a
-- teacher belongs to a school, not to one class. `teacher_attendance_
-- sessions` therefore carries no `grade` column at all, and its own
-- UNIQUE key is (school_id, attendance_date) rather than a three-column
-- one.
--
-- `teacher_attendance_marks.teacher_id` FKs to `staff(id)`, not
-- `students(id)` — the whole reason this needs its own table rather than
-- reusing `attendance_marks`, whose `student_id` FK would reject every
-- teacher id outright.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS teacher_attendance_sessions (
  id CHAR(36) PRIMARY KEY,
  school_id CHAR(36) NOT NULL,
  attendance_date DATE NOT NULL,
  submitted_by CHAR(36) NULL,
  submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_teacher_attendance_session (school_id, attendance_date),
  CONSTRAINT fk_tas_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_tas_user FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_tas_school ON teacher_attendance_sessions(school_id);
CREATE INDEX idx_tas_school_date ON teacher_attendance_sessions(school_id, attendance_date);

CREATE TABLE IF NOT EXISTS teacher_attendance_marks (
  session_id CHAR(36) NOT NULL,
  teacher_id CHAR(36) NOT NULL,
  school_id CHAR(36) NOT NULL,
  mark CHAR(1) NOT NULL,
  PRIMARY KEY (session_id, teacher_id),
  CONSTRAINT fk_tam_session FOREIGN KEY (session_id) REFERENCES teacher_attendance_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_tam_teacher FOREIGN KEY (teacher_id) REFERENCES staff(id) ON DELETE CASCADE,
  CONSTRAINT fk_tam_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT chk_teacher_attendance_mark CHECK (mark IN ('P','A','L','E'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_tam_school ON teacher_attendance_marks(school_id);
CREATE INDEX idx_tam_school_teacher ON teacher_attendance_marks(school_id, teacher_id);
