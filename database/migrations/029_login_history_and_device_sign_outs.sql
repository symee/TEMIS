-- TEMIS Migration 029: login_history + device_sign_outs typed tables.
--
-- Picks up `loginHistory`/`deviceSignOuts` from the "where the next
-- session should start" list in INTEGRATION-CHANGELOG.md (the
-- `leadership` session's own closing note) — flagged there as the
-- likely next cleanest pick specifically because both already have
-- explicit, client-chosen recordIds passed to enqueueSync() (confirmed
-- directly against index.html, not guessed):
--   loginHistory:   rec.at + "|" + rec.user        (securityLog())
--   deviceSignOuts: user   + "|" + d.deviceId      (requestSignOutAllDevices()/ackSignOut())
-- Unlike every TEMIS_SYNC_ARRAYS collection reconciled so far
-- (students/teachers/subjects/schools/transfers/leadership all key off
-- payload.id; fmHistory/leadership fall back to a natural key derived
-- from payload content because the client gives NO id at all) — these
-- two are the first ARRAYS collections whose OWN client-chosen recordId
-- is already a stable natural key, not an unstable array index and not
-- something this migration has to invent. GREENFIELD, confirmed by
-- grepping every CREATE TABLE in migrations 001-028: neither name
-- appears anywhere in the schema before this file.
--
-- BOTH tables store the raw `username` string, not only a `user_id` FK,
-- mirroring audit_logs' own actor_user_id/actor_username split
-- (migration 001) rather than leadership_roles'/form_master_history's
-- single resolved-or-null column — a real, load-bearing difference from
-- those two, not decoration: a login attempt for a username that has
-- never existed on this server (a typo, or an account never actually
-- provisioned here) is a LEGITIMATE, EXPECTED record for this table —
-- securityLog()'s own UNKNOWN_OR_DISABLED path logs exactly that case,
-- confirmed directly (index.html ~line 2227) — not a malformed push
-- that should throw and defer the whole record the way leadership's
-- missing studentId does. `user_id` is best-effort resolved and left
-- NULL when the username doesn't resolve to a real account, never
-- guessed and never a reason to reject the record.
--
-- `at_stamp`/`requested_at` are stored as the client's own timestamp
-- values, not reinterpreted. `localStamp()` (index.html) is
-- MINUTE-granularity ("YYYY-MM-DD HH:MM", no seconds) — confirmed
-- directly, not assumed — which is also exactly what backs
-- loginHistory's own recordId, so two failed logins for the same
-- username inside the same clock-minute already collide at the
-- generic sync_records layer today (upsertIfNotConflicting() keys
-- purely on collection+recordId, regardless of the client's own `op`
-- of "INSERT" vs "UPSERT" — sync.service.js's pushOne() never branches
-- on `op` at all). This migration's own uq_login_history_natural key
-- deliberately matches that SAME granularity rather than adding
-- artificial precision the client never sends — a real, pre-existing,
-- narrow collision window, not reintroduced here, and not this
-- session's gap to fix.
CREATE TABLE IF NOT EXISTS login_history (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(80) NOT NULL,
  user_id CHAR(36) NULL,
  ok TINYINT(1) NOT NULL,
  channel ENUM('WEB','OFFLINE') NOT NULL,
  reason TEXT NULL,
  device_id VARCHAR(100) NULL,
  at_stamp VARCHAR(20) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_login_history_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_login_history_natural (username, at_stamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per (username, deviceId) pair, matching requestSignOutAllDevices()'s
-- own client-side dedup exactly (`DB.deviceSignOuts.findIndex(s=>s.user===user
-- && s.deviceId===d.deviceId)`, replace-in-place if found, confirmed
-- directly) — a genuinely mutable record, not insert-only the way
-- login_history is: ackSignOut() re-pushes the SAME (username, deviceId)
-- key with `acked` flipped true, and always carries the full record
-- (requestedAt/requestedBy/acked together, never a partial patch), so
-- this table's own upsert can safely overwrite every column on conflict
-- rather than needing fmHistory's/leadership's COALESCE-only-if-present
-- discipline — there is no "leave the old value" case here to protect.
--
-- `requested_by` (the admin who ran "sign out all devices") gets the
-- same raw-string-plus-best-effort-FK split as `username`/`user_id`
-- above, for the same reason: `session?session.user:"system"` (index.html
-- ~line 2138) means the literal string "system" is itself an expected,
-- legitimate value here, not an unresolvable-username edge case to
-- throw on.
CREATE TABLE IF NOT EXISTS device_sign_outs (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(80) NOT NULL,
  user_id CHAR(36) NULL,
  device_id VARCHAR(100) NOT NULL,
  requested_at DATETIME NOT NULL,
  requested_by_username VARCHAR(80) NULL,
  requested_by_user_id CHAR(36) NULL,
  acked TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_device_sign_outs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_device_sign_outs_requested_by FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_device_sign_outs_natural (username, device_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
