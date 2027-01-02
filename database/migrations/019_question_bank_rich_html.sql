-- TEMIS Migration 019: rich-text question storage (Exam Question Editor
-- integration). question_text (migration 009) stays plain TEXT - used
-- for search, duplicate detection, and as AI prompt context. This adds
-- the actual formatted version (bold/italic/lists/color/math) produced
-- by the exam editor's Quill-based per-question editor, so a question's
-- real formatting survives being saved to the bank and reused across
-- papers, not just flattened to plain text.

SET NAMES utf8mb4;

ALTER TABLE question_bank
  ADD COLUMN question_html LONGTEXT NULL COMMENT 'Rich HTML from the exam editor (Quill output + .temis-math[data-latex] spans for equations) - question_text stays the plain-text fallback/search copy, this is what actually renders' AFTER question_text;
