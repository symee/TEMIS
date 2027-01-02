-- TEMIS Migration 006: School geography hierarchy (country / state / LGA)
--
-- WHY: schools previously only had a `ward` column, implicitly assuming a
-- single LGA (Tarauni, Kano State, Nigeria). Expanding to other LGAs,
-- states, or countries requires a real hierarchy above `ward`, or every
-- future subscription/admin/reporting feature inherits the same
-- single-tenant assumption.
--
-- SAFE ORDER: add nullable columns -> backfill known existing data ->
-- tighten to NOT NULL. Never add NOT NULL columns directly to a table
-- that may already contain rows; this order works whether this migration
-- runs against an empty database or one that already has the seeded
-- Tarauni schools in it.

SET NAMES utf8mb4;

-- Step 1: add columns as nullable first.
ALTER TABLE schools
  ADD COLUMN country VARCHAR(2) NULL COMMENT 'ISO 3166-1 alpha-2, e.g. NG' AFTER name,
  ADD COLUMN state VARCHAR(64) NULL AFTER country,
  ADD COLUMN lga VARCHAR(64) NULL AFTER state;

-- Step 2: backfill every existing row. All schools shipped in this
-- package to date belong to Tarauni LGA, Kano State, Nigeria (see
-- database/seeds/001_seed.sql — every school `code` is prefixed KN-TRN-).
-- This UPDATE is intentionally unconditional (not scoped by code prefix)
-- because, as of this migration, no non-Tarauni school has ever existed
-- in this schema. If that stops being true before this migration runs,
-- scope this WHERE clause accordingly rather than assuming.
UPDATE schools
SET country = 'NG', state = 'Kano', lga = 'Tarauni'
WHERE country IS NULL;

-- Step 3: now that every row is guaranteed to have a value, enforce it
-- going forward. Every NEW school inserted after this migration must
-- supply real geography — this is the point of the whole migration.
ALTER TABLE schools
  MODIFY COLUMN country VARCHAR(2) NOT NULL,
  MODIFY COLUMN state VARCHAR(64) NOT NULL,
  MODIFY COLUMN lga VARCHAR(64) NOT NULL;

-- Step 4: indexes for the query patterns this unlocks — "all schools in
-- a state", "all schools in an LGA", national/state-level dashboards.
-- Composite indexes are ordered country -> state -> lga to match how
-- these will actually be filtered (narrowing top-down), matching the
-- existing index style in 001_init.sql (idx_<table>_<cols>).
CREATE INDEX idx_schools_country ON schools(country);
CREATE INDEX idx_schools_country_state ON schools(country, state);
CREATE INDEX idx_schools_country_state_lga ON schools(country, state, lga);

-- NOTE, not actioned in this migration:
-- `code` (e.g. KN-TRN-PUB-LB-0042) is globally UNIQUE with no namespace
-- tie to the new country/state/lga columns. It happens to already encode
-- state+LGA as a human-readable prefix, but nothing enforces that the
-- prefix matches the actual state/lga columns, and a future school in a
-- different country could collide with an existing Nigerian code format.
-- Leaving this alone deliberately — renumbering/re-validating `code` is a
-- separate, riskier change (it's referenced by humans on printed
-- documents) and should be its own explicit decision, not bundled here.
