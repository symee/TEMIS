-- TEMIS MySQL/MariaDB migration 003
-- Score constraints, reporting indexes, and tenant-security support are included in 001_init.sql.
-- MySQL/MariaDB tenant isolation is enforced by backend middleware and school_id constraints.
-- No operation required.
SELECT '003_validation_indexes included in 001_init; tenant security handled by middleware' AS migration_status;
