-- TEMIS Migration 013: Refresh tokens (device sessions).
--
-- WHY: the standing owner requirement is "usable fully offline for at
-- least 7 days, no login prompt when connectivity returns." The old
-- single 12h JWT with no server-side revocation couldn't satisfy that
-- (token dead long before 7 days) or the security gap flagged earlier
-- (a leaked token stayed valid until natural expiry, and "sign out other
-- devices" was purely cooperative/client-side, easily ignored).
--
-- This table is what makes both true at once: a short-lived access token
-- (see env.jwtExpiresIn, now 1h by default) is silently renewed using a
-- long-lived refresh token (env.refreshTokenExpiresDays, default 30 —
-- comfortably past the 7-day requirement) tied to one specific device.
-- Revoking a row here is real, immediate revocation — checked on every
-- authenticated request (see middleware/auth.js), not just at the next
-- login attempt.
--
-- One row per (user_id, device_id) — a device gets ONE refresh token,
-- rotated (UPDATEd, not inserted-again) on every use. This is what keeps
-- "how many active devices does this user have" a simple, honest count
-- rather than an ever-growing table of dead rows.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  device_id VARCHAR(80) NOT NULL,
  token_hash CHAR(64) NOT NULL COMMENT 'sha256 hex of the refresh token — the plaintext token itself is never stored, same principle as password hashing',
  user_agent VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  revoked_by CHAR(36) NULL,
  CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_refresh_tokens_revoked_by FOREIGN KEY (revoked_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX uq_refresh_tokens_user_device ON refresh_tokens(user_id, device_id);
CREATE INDEX idx_refresh_tokens_token_hash ON refresh_tokens(token_hash);
CREATE INDEX idx_refresh_tokens_device ON refresh_tokens(device_id);
