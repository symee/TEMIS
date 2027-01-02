# TEMIS
Trusted Education Management and Intelligence System
# DEPLOY: release 1.10.5

> 1.10.5 (P0): ships the offline-queue quarantine client (a refused edit is held for review instead of retrying forever). The version was bumped ONLY so installed devices re-download `index.html` / `academic-record-offline.js`; there is no IndexedDB schema change. The backend half of P0 is in `back/` (see the P0 deployment guide in the handoff package).

Three markers must agree (a test enforces the first three):

| Marker | Where | Value |
|---|---|---|
| `APP_VERSION` | `front/index.html` | `1.10.5` |
| `CACHE_VERSION` | `front/sw.js` | `temis-shell-v1.10.5-reliability-doc-fit` |
| `version`, `temis.release`, `temis.cacheVersion` | `front/package.json` | `1.10.5` / `...-reliability-doc-fit` |
| Backend reported frontend version | **backend** `package.json` `frontendCompat`, or `TEMIS_FRONTEND_VERSION` in its `.env` if set (optional override) | `1.10.5` — **you must set this** |

1. Back up the live frontend folder.
2. Replace the frontend with `front/` (or diff first if live code moved on since the upload).
3. Confirm the folder holds `index.html`, `sw.js`, `academic-record-offline.js`, `storage-reliability.js`.
4. Set the backend's frontend version to `1.10.5` at the same moment as step 2 (not earlier: a mismatch triggers the update banner). Check `grep TEMIS_FRONTEND_VERSION .env` first; if set, that overrides `package.json`. Restart the app and confirm what the config endpoint reports.
5. Open online, hard reload once. DevTools > Application: new service worker; only the `v1.10.5` cache remains; `storage-reliability.js` is inside it; IndexedDB `temis-academic-record` is version 2.
6. Go offline, reload: app opens and `window.TemisStorageReliability` is defined.
7. Save a marks draft twice for the same class/subject: one `ar_queue` row.
8. Backend/device checks (done): attribution (A1), batch sync (A2), real-phone pass (D3/D5), real printer (D6).

Rollback: restore the backup and the backend version. Devices that already opened IndexedDB v2 cannot go back to code that opens v1; roll forward with a fix instead.
