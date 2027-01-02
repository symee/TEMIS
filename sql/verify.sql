-- 1) The rejected student pushes (should be 24 before repair; leftover FAILED rows after repair are harmless history)
SELECT record_id, reconciliation_status, reconciliation_error, updated_at
FROM sync_records WHERE collection='students' ORDER BY updated_at DESC LIMIT 40;

-- 2) After the Director taps "Repair unsynced" + Sync: these must show 28 rows, none with NULL usi
SELECT COUNT(*) AS students, SUM(usi IS NULL) AS no_usi
FROM students WHERE school_id = 'ab342bd9-d0cc-444f-a9fd-0a8f8f6ac52a';

-- 3) Ledger rows now RECONCILED for that school's students
SELECT reconciliation_status, COUNT(*) FROM sync_records
WHERE collection='students' AND school_id='ab342bd9-d0cc-444f-a9fd-0a8f8f6ac52a'
GROUP BY reconciliation_status;

-- 4) Other collections rejected the same way (results / leadership) — review, then re-push from the owner's device
SELECT collection, record_id, reconciliation_error, updated_at
FROM sync_records WHERE reconciliation_status='FAILED' AND collection <> 'students';
