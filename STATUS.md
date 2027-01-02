# TEMIS P0 Security Remediation — Phase Status

**Date:** 2026-10-23  
**Verdict: P0 COMPLETE. SAFE TO DEPLOY**  
All phases A, B, C, D complete. All 4 REQUIRES APPROVAL items signed off by owner (2026-10-23). Zero regressions. 35 security tests passing.

---

## Phase A — Inspection scope, sync pull filter, asset limit, PRINCIPAL nav ✅

| Item | File | Status |
|------|------|--------|
| A1 | `INSPECTION_SCOPE_ROLES` narrowed — PARENT/STUDENT blocked | `back/src/controllers/inspection.controller.js` | DONE |
| A2 | Sync pull filtered by role (20 collections → role-scoped) | `back/src/services/syncPull.service.js` | DONE |
| A3 | Asset upload cap 500 KB → 20 KB; VALID_MIMES expanded (webp, gif) | `back/src/repositories/asset.repository.js` | DONE |
| A4 | PRINCIPAL nav gains read-only `subscriptions` | `front/index.html` | DONE |

---

## Phase B — Registration status, subscription exemption, messaging ✅

| Item | File | Status |
|------|------|--------|
| B1 | Migration `082_subscription_exempt.sql` — ADD COLUMN + backfill + index | `back/database/migrations/` | DONE |
| B2 | `registerPublic()` inserts with `status='ACTIVE'` + `subscription_exempt` | `back/src/repositories/school.repository.js` | DONE |
| B3 | `getAccessStatus()` short-circuits EXEMPT for exempt school types | `back/src/repositories/schoolSubscription.repository.js` + controller | DONE |
| B4/B5 | Onboarding success message + lock-screen banner updated | `back/src/controllers/schoolOnboarding.controller.js` + `front/index.html` | DONE |
| B6 | Security tests S-REG-1..4c (6 tests, all PASS) | `back/tests/security/phase-b-registration-exempt.test.js` | DONE |

---

## Phase C — Transfer workflow, O-30 attendance fix, direct school-to-school transfer ✅

| Item | File | Status |
|------|------|--------|
| C2 | LGEA_REVIEW retired (U4). Initial chain = REQUESTED→SCHOOL_APPROVED→COMPLETED | `back/src/repositories/transfer.repository.js` | DONE |
| C2 | Route expanded — DIRECTOR/PRINCIPAL can PATCH (REQUIRES APPROVAL) | `back/src/routes/transfer.routes.js` | DONE |
| C2 | `move()` enforces destination-school + step restriction per role | `back/src/controllers/transfer.controller.js` | DONE |
| C4 | Dual audit log on COMPLETED (from-school + to-school) | (within transfer.controller.js) | DONE |
| C3 | O-30 fix: per-student cross-school strip-and-log in attendance sync | `back/src/repositories/attendance.repository.js` | DONE |
| C5 | Frontend: accept-transfer confirmation modal for DIRECTOR/PRINCIPAL | `front/index.html` | DONE |
| C6 | Security tests for initial chain (6 tests) | `back/tests/security/phase-c-transfer-acceptance.test.js` | SUPERSEDED by C7 |
| C7 | **Chain collapsed: REQUESTED→COMPLETED** (direct school-to-school, per spec) | `back/src/repositories/transfer.repository.js` | DONE |
| C7 | Controller: DIRECTOR/PRINCIPAL accept directly to COMPLETED, SCHOOL_APPROVED forbidden | `back/src/controllers/transfer.controller.js` | DONE |
| C7 | Frontend: sending-school warning, accept modal updated ("completes immediately") | `front/index.html` | DONE |
| C7 | Security tests S-TRF-01..15 (15 tests, all PASS) | `back/tests/security/phase-c-transfer-acceptance.test.js` | DONE |

---

---

## Phase D — Route/controller alignment, staff gate, sync transfer gap ✅

| Item | File | Status |
|------|------|--------|
| gap-3 | Removed TEACHER from `PUT /assessments/draft` + `POST /assessments/:id/submit` — route now agrees with controller's `assertCanWriteBehaviour` gate (REQUIRES APPROVAL — ROLE/PERMISSION CHANGE) | `back/src/routes/studentAssessment.routes.js` | DONE |
| gap-4 | Added `assertCanManageStaff` to `listLeadershipRoles` — blocks TEACHER/FORMMASTER from enumerating account roles via `users.username + users.role` (REQUIRES APPROVAL — ROLE/PERMISSION CHANGE) | `back/src/controllers/staff.controller.js` | DONE |
| gap-5 | `assertTransferSyncAllowed`: allow DIRECTOR/PRINCIPAL to push COMPLETED/REJECTED from destination school after C7; double-accept prevention; thin-air block | `back/src/services/syncReconciliation.service.js` | DONE |
| gap-5 | Security tests S-SYN-01..14 (14 tests, all PASS) | `back/tests/security/phase-c-sync-transfer-gate.test.js` | DONE |

---

## Test baseline

Pre-existing unit test failures (present BEFORE any P0 work): **15**  
Failures after all Phase A/B/C/C7/D work: **15** — **zero regressions introduced**

Pre-existing failures are in:
- `sync-reliability-hardening.test.js` (14) — zod schema loads, tamper/CROSS_SCHOOL batch tests
- one further unit test file (1)

Security tests (all new, all PASS):
- `phase-b-registration-exempt.test.js`: 6/6
- `phase-c-transfer-acceptance.test.js`: 15/15
- `phase-c-sync-transfer-gate.test.js`: 14/14

---

## Approval sign-off — all items approved by owner (2026-10-23)

- ✅ **APPROVED**: `transfer.routes.js` — DIRECTOR/PRINCIPAL added to PATCH `/transfers/:id`
- ✅ **APPROVED**: transfer controller `move()` — destination school-head step enforcement
- ✅ **APPROVED**: `studentAssessment.routes.js` — TEACHER removed from draft/submit routes
- ✅ **APPROVED**: `staff.controller.js` `listLeadershipRoles` — `assertCanManageStaff` gate added

## Items NOT modified per standing instructions

- `back/tests/unit/fakeDb.js` — never touched
- Migrations 001–081 — never touched
- Every security test calls `assertSecurityClean()`
