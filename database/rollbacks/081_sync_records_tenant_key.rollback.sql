-- 081_sync_records_tenant_key.rollback.sql
--
-- Reverses 081. Safe to run ONLY if no two rows actually rely on the new
-- tenant-scoped key to coexist (i.e. no cross-school (collection,
-- record_id) pair exists yet). Check first -- rolling back while such
-- rows exist would make the old, narrower key impossible to add back
-- (ER_DUP_ENTRY on the ALTER itself).

-- Guard: any (collection, record_id) shared by more than one tenant_key?
SELECT collection, record_id, COUNT(DISTINCT tenant_key) AS distinct_tenants
FROM sync_records
GROUP BY collection, record_id
HAVING COUNT(DISTINCT tenant_key) > 1;
-- Expect 0 rows. If not empty, DO NOT ROLL BACK -- the old key would
-- reject re-adding itself, and picking which tenant's row "wins" would
-- silently discard another school's real data.

-- --- Only past this point if the guard above returned no rows ---

DROP TRIGGER IF EXISTS trg_sync_records_tenant_key_ins;
DROP TRIGGER IF EXISTS trg_sync_records_tenant_key_upd;
DROP INDEX idx_sync_records_tenant_key ON sync_records;
ALTER TABLE sync_records DROP INDEX uq_sync_record_tenant;
ALTER TABLE sync_records ADD UNIQUE KEY uq_sync_record (collection, record_id);
ALTER TABLE sync_records DROP COLUMN tenant_key;
