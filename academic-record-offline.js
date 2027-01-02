/**
 * TEMIS Academic Record — offline IndexedDB architecture.
 * Stores (not a single JSON blob):
 *   ar_drafts, ar_items, ar_traits, ar_comments,
 *   ar_queue, ar_conflicts, ar_metadata, ar_ref_cache
 *
 * Identity on every mutable record:
 *   localId, deviceId, version, operationId, schoolId, studentId, sessionId/period labels
 *
 * Sync is idempotent via operationId primary key on ar_queue.
 * localStorage is only a boot cache mirror, never the system of record.
 */
(function (global) {
  'use strict';

  var AR_DB_NAME = 'temis-academic-record';
  // FIX (TEMIS_Academic_Record_2_2_ROADMAP.md §2 item 3 / §7.4): bumped
  // 1 -> 2 to add the 'logicalKey' index needed for coalescing (below).
  // See openDb()'s onupgradeneeded for why this bump is safe on a device
  // that already has v1 data with pending queue rows.
  var AR_DB_VERSION = 2;
  var STORES = [
    'ar_drafts',
    'ar_items',
    'ar_traits',
    'ar_comments',
    'ar_queue',
    'ar_conflicts',
    'ar_metadata',
    'ar_ref_cache'
  ];

  var _dbPromise = null;

  // FIX G2 (TEMIS_Platform_Reliability_Addendum.md): the queue previously
  // stamped every item with deviceId only, never with the user who was
  // actually logged in when the entry was made. On a device shared between
  // staff (common in small schools), that made it impossible to tell whose
  // unsynced work was sitting in the queue. index.html calls setCurrentUser()
  // right after login/session-restore; enqueue() below stamps it automatically
  // so every call site does not need to be touched individually.
  var _currentUserId = null;
  function setCurrentUser(userId) { _currentUserId = userId || null; }
  function currentUser() { return _currentUserId; }

  function deviceId() {
    try {
      if (typeof DEVICE_ID !== 'undefined' && DEVICE_ID) return DEVICE_ID;
      var k = 'temis.deviceId';
      var v = localStorage.getItem(k);
      if (!v) {
        v = (crypto.randomUUID && crypto.randomUUID()) || ('dev-' + Date.now() + '-' + Math.random().toString(36).slice(2));
        localStorage.setItem(k, v);
      }
      return v;
    } catch (_e) {
      return 'unknown-device';
    }
  }

  function uuid() {
    try {
      if (crypto.randomUUID) return crypto.randomUUID();
    } catch (_e) {}
    return 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  function openDb() {
    if (_dbPromise) return _dbPromise;
    if (!global.indexedDB) {
      _dbPromise = Promise.resolve(null);
      return _dbPromise;
    }
    _dbPromise = new Promise(function (resolve) {
      var req = indexedDB.open(AR_DB_NAME, AR_DB_VERSION);
      req.onupgradeneeded = function (ev) {
        var db = req.result;
        var vtx = req.transaction; // the versionchange transaction -- required to touch an EXISTING store
        STORES.forEach(function (name) {
          var keyPath =
            name === 'ar_drafts' ? 'localId' :
            name === 'ar_queue' ? 'operationId' :
            name === 'ar_conflicts' ? 'conflictId' :
            name === 'ar_metadata' || name === 'ar_ref_cache' ? 'key' :
            'id';
          // FIX (2.2 §2 item 3 / §7.4): the previous version returned here
          // for any store that already existed, which meant a new index
          // added to an EXISTING store (e.g. 'logicalKey' on ar_queue,
          // below) would never be created on any device that had already
          // run v1 -- onupgradeneeded only fires once per version bump,
          // and skipping the store meant skipping its new indexes forever.
          // Now: create the store if it's missing, otherwise open the
          // EXISTING store via the versionchange transaction and only add
          // indexes it doesn't already have. Existing data in the store
          // is untouched either way.
          var store = db.objectStoreNames.contains(name)
            ? vtx.objectStore(name)
            : db.createObjectStore(name, { keyPath: keyPath });

          function ensureIndex(idxName, keyPathArg, opts) {
            if (!store.indexNames.contains(idxName)) {
              store.createIndex(idxName, keyPathArg, opts || { unique: false });
            }
          }

          if (name === 'ar_drafts') {
            ensureIndex('bySchoolSession', ['schoolId', 'session', 'term', 'grade']);
            ensureIndex('byStudent', ['schoolId', 'studentId', 'session', 'term']);
            ensureIndex('syncStatus', 'syncStatus');
          }
          if (name === 'ar_items') {
            ensureIndex('byDraft', 'recordLocalId');
            ensureIndex('bySubject', ['schoolId', 'subjectCode', 'grade']);
          }
          if (name === 'ar_traits' || name === 'ar_comments') {
            ensureIndex('byDraft', 'recordLocalId');
            ensureIndex('byClass', ['schoolId', 'grade', 'session', 'term']);
          }
          if (name === 'ar_queue') {
            ensureIndex('status', 'status');
            ensureIndex('bySchool', 'schoolId');
            // NEW (coalescing, 2.2 §7.4): one pending slot per logical
            // record. This is the index that v1 devices were missing and
            // could never get without the fix above.
            ensureIndex('logicalKey', 'logicalKey');
          }
          if (name === 'ar_conflicts') {
            ensureIndex('status', 'status');
          }
        });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
    });
    return _dbPromise;
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('idb tx failed')); };
      tx.onabort = function () { reject(tx.error || new Error('idb tx aborted')); };
    });
  }

  async function put(storeName, value) {
    var db = await openDb();
    if (!db) return false;
    var tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await txDone(tx);
    return true;
  }

  async function get(storeName, key) {
    var db = await openDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      var tx = db.transaction(storeName, 'readonly');
      var r = tx.objectStore(storeName).get(key);
      r.onsuccess = function () { resolve(r.result || null); };
      r.onerror = function () { resolve(null); };
    });
  }

  async function getAll(storeName) {
    var db = await openDb();
    if (!db) return [];
    return new Promise(function (resolve) {
      var tx = db.transaction(storeName, 'readonly');
      var r = tx.objectStore(storeName).getAll();
      r.onsuccess = function () { resolve(r.result || []); };
      r.onerror = function () { resolve([]); };
    });
  }

  async function del(storeName, key) {
    var db = await openDb();
    if (!db) return false;
    var tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await txDone(tx);
    return true;
  }

  async function indexGetAll(storeName, indexName, query) {
    var db = await openDb();
    if (!db) return [];
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(storeName, 'readonly');
        var idx = tx.objectStore(storeName).index(indexName);
        var r = query === undefined ? idx.getAll() : idx.getAll(query);
        r.onsuccess = function () { resolve(r.result || []); };
        r.onerror = function () { resolve([]); };
      } catch (_e) {
        resolve([]);
      }
    });
  }

  /** Stable draft localId for marks subject grid or student record */
  function marksLocalId(schoolId, grade, session, term, subjectCode) {
    return ['marks', schoolId, grade, session, term, subjectCode].join('|');
  }
  function behaviourLocalId(schoolId, grade, session, term) {
    return ['behaviour', schoolId, grade, session, term].join('|');
  }
  function studentRecordLocalId(schoolId, studentId, session, term) {
    return ['student', schoolId, studentId, session, term].join('|');
  }

  /**
   * Save marks draft (class×subject grid) into ar_drafts + ar_items + queue.
   */
  async function saveMarksDraft(input) {
    var schoolId = input.schoolId;
    var grade = input.grade;
    var session = input.session;
    var term = input.term;
    var subjectCode = input.subjectCode;
    var scores = input.scores || {};
    var status = input.status || 'DRAFT';
    var localId = marksLocalId(schoolId, grade, session, term, subjectCode);
    var existing = await get('ar_drafts', localId);
    var version = existing ? (Number(existing.version) || 0) + 1 : 1;
    // COALESCING: reuse a still-pending operation for this exact class+
    // subject if one exists; never a SYNCING or SYNCED one (see
    // findCoalesceTarget's own comment for why).
    var operationId = (await findCoalesceTarget(localId)) || uuid();
    var now = Date.now();
    var draft = {
      localId: localId,
      kind: 'marks',
      schoolId: schoolId,
      grade: grade,
      session: session,
      term: term,
      sessionId: input.sessionId || null,
      periodId: input.periodId || null,
      subjectCode: subjectCode,
      status: status,
      syncStatus: 'PENDING_SYNC',
      version: version,
      deviceId: deviceId(),
      operationId: operationId,
      scores: scores,
      updatedAt: now,
      createdAt: existing && existing.createdAt ? existing.createdAt : now
    };
    await put('ar_drafts', draft);

    // Per-student item rows for structured offline query
    var studentIds = Object.keys(scores);
    for (var i = 0; i < studentIds.length; i++) {
      var sid = studentIds[i];
      var itemId = localId + '|' + sid;
      await put('ar_items', {
        id: itemId,
        recordLocalId: localId,
        schoolId: schoolId,
        studentId: sid,
        subjectCode: subjectCode,
        grade: grade,
        session: session,
        term: term,
        components: scores[sid],
        version: version,
        deviceId: deviceId(),
        updatedAt: now
      });
    }

    await enqueue({
      operationId: operationId,
      collection: 'academicRecordMarks',
      op: 'UPSERT',
      schoolId: schoolId,
      localId: localId,
      logicalKey: localId, // COALESCING (2.2 §7.4): one pending slot per class+subject
      deviceId: deviceId(),
      version: version,
      payload: {
        kind: 'marks',
        schoolId: schoolId,
        grade: grade,
        session: session,
        term: term,
        sessionId: draft.sessionId,
        periodId: draft.periodId,
        subjectCode: subjectCode,
        status: status,
        scores: scores
      },
      status: 'PENDING_SYNC',
      attempts: 0,
      createdAt: now,
      updatedAt: now
    });

    mirrorToLocalStorage('marks', schoolId, grade, session, term, subjectCode, draft);
    return draft;
  }

  async function loadMarksDraft(schoolId, grade, session, term, subjectCode) {
    var localId = marksLocalId(schoolId, grade, session, term, subjectCode);
    var draft = await get('ar_drafts', localId);
    if (draft) return draft;
    // migrate from legacy localStorage once
    try {
      var key = 'temis.ar.marks.' + [schoolId, grade, session, term, subjectCode].join('|');
      var raw = localStorage.getItem(key);
      if (raw) {
        var parsed = JSON.parse(raw);
        parsed.schoolId = schoolId;
        parsed.grade = grade;
        parsed.session = session;
        parsed.term = term;
        parsed.subjectCode = subjectCode;
        return await saveMarksDraft(parsed);
      }
    } catch (_e) {}
    return null;
  }

  async function saveBehaviourDraft(input) {
    var schoolId = input.schoolId;
    var grade = input.grade;
    var session = input.session;
    var term = input.term;
    var localId = behaviourLocalId(schoolId, grade, session, term);
    var existing = await get('ar_drafts', localId);
    var version = existing ? (Number(existing.version) || 0) + 1 : 1;
    // COALESCING: same rule as saveMarksDraft above.
    var operationId = (await findCoalesceTarget(localId)) || uuid();
    var now = Date.now();
    var ratings = input.ratings || {};
    var comments = input.comments || {};
    var draft = {
      localId: localId,
      kind: 'behaviour',
      schoolId: schoolId,
      grade: grade,
      session: session,
      term: term,
      sessionId: input.sessionId || null,
      periodId: input.periodId || null,
      status: input.status || 'DRAFT',
      syncStatus: 'PENDING_SYNC',
      version: version,
      deviceId: deviceId(),
      operationId: operationId,
      ratings: ratings,
      comments: comments,
      updatedAt: now,
      createdAt: existing && existing.createdAt ? existing.createdAt : now
    };
    await put('ar_drafts', draft);

    // Traits per student indicator
    var studentIds = Object.keys(ratings);
    for (var i = 0; i < studentIds.length; i++) {
      var sid = studentIds[i];
      var traitId = localId + '|trait|' + sid;
      await put('ar_traits', {
        id: traitId,
        recordLocalId: localId,
        schoolId: schoolId,
        studentId: sid,
        grade: grade,
        session: session,
        term: term,
        indicators: ratings[sid],
        version: version,
        deviceId: deviceId(),
        updatedAt: now
      });
      if (comments[sid]) {
        await put('ar_comments', {
          id: localId + '|cmt|' + sid,
          recordLocalId: localId,
          schoolId: schoolId,
          studentId: sid,
          grade: grade,
          session: session,
          term: term,
          comments: comments[sid],
          version: version,
          deviceId: deviceId(),
          updatedAt: now
        });
      }
    }

    await enqueue({
      operationId: operationId,
      collection: 'academicRecordBehaviour',
      op: 'UPSERT',
      schoolId: schoolId,
      localId: localId,
      logicalKey: localId, // COALESCING (2.2 §7.4): one pending slot per class
      deviceId: deviceId(),
      version: version,
      payload: {
        kind: 'behaviour',
        schoolId: schoolId,
        grade: grade,
        session: session,
        term: term,
        status: draft.status,
        ratings: ratings,
        comments: comments
      },
      status: 'PENDING_SYNC',
      attempts: 0,
      createdAt: now,
      updatedAt: now
    });

    mirrorToLocalStorage('behaviour', schoolId, grade, session, term, '_', draft);
    return draft;
  }

  async function loadBehaviourDraft(schoolId, grade, session, term) {
    var localId = behaviourLocalId(schoolId, grade, session, term);
    var draft = await get('ar_drafts', localId);
    if (draft) return draft;
    try {
      var key = 'temis.ar.behaviour.' + [schoolId, grade, session, term, '_'].join('|');
      var raw = localStorage.getItem(key);
      if (raw) {
        var parsed = JSON.parse(raw);
        parsed.schoolId = schoolId;
        parsed.grade = grade;
        parsed.session = session;
        parsed.term = term;
        return await saveBehaviourDraft(parsed);
      }
    } catch (_e) {}
    return null;
  }

  async function enqueue(item) {
    // Idempotent: same operationId overwrites
    var existing = await get('ar_queue', item.operationId);
    if (existing && existing.status === 'SYNCED') return existing;
    // FIX G2: stamp who was logged in at entry time, not only which device.
    // Never overwrite an id a caller explicitly supplied.
    if (!item.enteredByUserId) item.enteredByUserId = currentUser();
    await put('ar_queue', item);
    return item;
  }

  /**
   * COALESCING (2.2 §7.4): find a queue row for the same logical record
   * (same class+subject+etc, via the 'logicalKey' index) that is still
   * PENDING_SYNC or SYNC_FAILED, so a save can update it in place instead
   * of creating a new row every time. A row that is SYNCING or SYNCED is
   * NEVER a coalesce target -- merging into a SYNCING row is exactly how
   * an edit made mid-sync used to get silently dropped (the server replays
   * its stored response for a known operationId, so the new edit inside
   * it would never actually be sent). SYNCED rows are done; touching them
   * would resurrect an already-delivered operation under new data.
   * Returns the existing operationId to reuse, or null (caller mints a
   * fresh uuid) when no safe target exists.
   */
  async function findCoalesceTarget(logicalKey) {
    if (!logicalKey) return null;
    try {
      var rows = await indexGetAll('ar_queue', 'logicalKey', logicalKey);
      var candidates = rows.filter(function (r) {
        return r.status === 'PENDING_SYNC' || r.status === 'SYNC_FAILED';
      });
      if (!candidates.length) return null;
      // Most recently updated candidate, in case more than one ever exists.
      candidates.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      return candidates[0].operationId;
    } catch (_e) {
      return null; // fall back to a fresh operationId rather than risk a bad merge
    }
  }

  // FIX G2: call after login / session restore, before syncing, so the app
  // can warn rather than silently sync another staff member's queued work
  // under the newly logged-in person's session. Non-blocking by design --
  // that work is legitimate and must still sync, the user just deserves to
  // know whose it is first.
  async function checkForeignPendingUser(nowLoggedInUserId) {
    // count/users: unchanged meaning -- other people's PENDING/SYNCING/FAILED rows.
    // C4 additions (read-only, additive):
    //   unattributed     = unsynced rows (incl. CONFLICT) with NO recorded author
    //                      (rows written before author tracking, or by accounts
    //                      that never had a userId). Their owner cannot be told.
    //   foreignConflicts = other people's CONFLICT rows. listPendingQueue()
    //                      excludes CONFLICT on purpose (the flush loop must not
    //                      retry it), so these were previously never mentioned.
    var empty = { count: 0, users: [], unattributed: 0, foreignConflicts: 0 };
    if (!nowLoggedInUserId) return empty;
    var pending = await listPendingQueue();
    var unsynced = await listUnsyncedQueue();
    var foreign = pending.filter(function (q) {
      return q.enteredByUserId && q.enteredByUserId !== nowLoggedInUserId;
    });
    var users = foreign.reduce(function (acc, q) {
      if (acc.indexOf(q.enteredByUserId) === -1) acc.push(q.enteredByUserId);
      return acc;
    }, []);
    var unattributed = unsynced.filter(function (q) { return !q.enteredByUserId; }).length;
    var foreignConflicts = unsynced.filter(function (q) {
      return q.status === 'CONFLICT' && q.enteredByUserId && q.enteredByUserId !== nowLoggedInUserId;
    }).length;
    return { count: foreign.length, users: users, unattributed: unattributed, foreignConflicts: foreignConflicts };
  }

  async function listPendingQueue() {
    var all = await getAll('ar_queue');
    return all.filter(function (q) {
      return q.status === 'PENDING_SYNC' || q.status === 'SYNCING' || q.status === 'SYNC_FAILED';
    });
  }

  /** Everything a person would call "not yet sent": includes CONFLICT (needs a decision), which
   *  listPendingQueue() deliberately excludes because the flush loop must not retry it. Read-only. */
  async function listUnsyncedQueue() {
    var all = await getAll('ar_queue');
    return all.filter(function (q) {
      return q.status === 'PENDING_SYNC' || q.status === 'SYNCING' ||
             q.status === 'SYNC_FAILED' || q.status === 'CONFLICT' ||
             q.status === 'SYNC_REJECTED_PERMANENT';
    });
  }

  async function markQueueStatus(operationId, status, extra) {
    var row = await get('ar_queue', operationId);
    if (!row) return null;
    row.status = status;
    row.updatedAt = Date.now();
    if (extra) {
      Object.keys(extra).forEach(function (k) { row[k] = extra[k]; });
    }
    await put('ar_queue', row);
    if (row.localId) {
      var draft = await get('ar_drafts', row.localId);
      if (draft) {
        draft.syncStatus = status === 'SYNCED' ? 'SYNCED' : status === 'CONFLICT' ? 'CONFLICT' : status;
        await put('ar_drafts', draft);
      }
    }
    return row;
  }

  async function saveConflict(conflict) {
    var row = Object.assign({
      conflictId: conflict.conflictId || uuid(),
      status: 'OPEN',
      createdAt: Date.now(),
      deviceId: deviceId()
    }, conflict);
    await put('ar_conflicts', row);
    return row;
  }

  async function listOpenConflicts() {
    var all = await getAll('ar_conflicts');
    return all.filter(function (c) { return c.status === 'OPEN'; });
  }

  async function setMetadata(key, value) {
    await put('ar_metadata', { key: key, value: value, updatedAt: Date.now(), deviceId: deviceId() });
  }

  async function getMetadata(key) {
    var row = await get('ar_metadata', key);
    return row ? row.value : null;
  }

  /** Cache offline authorization snapshot after login */
  async function cacheAuthContext(ctx) {
    await setMetadata('auth:' + (ctx.userId || 'anon'), {
      userId: ctx.userId,
      role: ctx.role,
      schoolId: ctx.schoolId,
      subjects: ctx.subjects || [],
      formMasterGrades: ctx.formMasterGrades || [],
      permissions: ctx.permissions || [],
      cachedAt: Date.now()
    });
  }

  async function getCachedAuth(userId) {
    return getMetadata('auth:' + userId);
  }

  async function putRefCache(key, value) {
    await put('ar_ref_cache', { key: key, value: value, updatedAt: Date.now() });
  }

  async function getRefCache(key) {
    var row = await get('ar_ref_cache', key);
    return row ? row.value : null;
  }

  function mirrorToLocalStorage(kind, schoolId, grade, session, term, subjectCode, data) {
    try {
      var key = 'temis.ar.' + kind + '.' + [schoolId, grade, session, term, subjectCode || '_'].join('|');
      localStorage.setItem(key, JSON.stringify({
        scores: data.scores,
        ratings: data.ratings,
        comments: data.comments,
        status: data.status,
        syncStatus: data.syncStatus,
        version: data.version,
        localId: data.localId,
        updatedAt: data.updatedAt
      }));
    } catch (_e) {}
  }

  /* ------------------------------------------------------------------
   * PERMANENT-REJECTION QUARANTINE (P0 Step 5b follow-up)
   * A queued edit the server refuses on purpose can never succeed by retrying: the record was
   * approved/submitted after the edit was queued (409 RECORD_*_REQUIRES_REVISION). Such a row used
   * to sit in SYNC_FAILED forever: no reason shown, retried by every manual Sync, no way out.
   * Now it moves to the terminal status SYNC_REJECTED_PERMANENT: never retried, never a coalesce
   * target, payload kept untouched, counted and shown to the person, who can re-send it once the
   * record has been returned for revision, or discard it. Nothing is ever deleted.
   * ------------------------------------------------------------------ */
  var REJECTED_STATUS = 'SYNC_REJECTED_PERMANENT';
  var PERMANENT_REJECT_CODES = {
    RECORD_APPROVED_REQUIRES_REVISION: true,
    RECORD_SUBMITTED_REQUIRES_REVISION: true
  };
  // Other client-side refusals (e.g. the missing-subject 400, which carries no code) are retried a
  // few times, then quarantined. 401/403/408/429/5xx/network are NEVER capped: they are temporary.
  var CLIENT_ERROR_RETRY_CAP = 5;
  var CAPPED_CLIENT_STATUSES = { 400: true, 404: true, 409: true, 410: true, 413: true, 422: true };
  // Messages the server used before codes were stored on queue rows (one-time legacy scan).
  var LEGACY_REJECT_PATTERNS = [
    /academic record is (APPROVED|SUBMITTED) and cannot be edited directly/i,
    /A subject reference is required for Academic Record entry/i
  ];

  function classifyFlushError(e) {
    var http = !!(e && e.isHttp);
    var status = http ? Number(e.status) : 0;
    var code = (e && e.code) ? String(e.code) : null;
    return {
      http: http, status: status, code: code,
      message: String(e && e.message ? e.message : e),
      permanent: http && status === 409 && !!(code && PERMANENT_REJECT_CODES[code]),
      clientError: http && !!CAPPED_CLIENT_STATUSES[status]
    };
  }

  async function listRejectedQueue() {
    var all = await getAll('ar_queue');
    return all.filter(function (q) { return q.status === REJECTED_STATUS; });
  }

  /** Re-send a quarantined row (the record has been returned for revision). For a marks row with
   *  per-student rejections only the rejected students are re-sent; the original payload is kept. */
  async function requeueRejected(operationId) {
    var row = await get('ar_queue', operationId);
    if (!row || row.status !== REJECTED_STATUS) return null;
    if (!row.originalPayload) row.originalPayload = JSON.parse(JSON.stringify(row.payload || null));
    if (row.rejections && row.rejections.length && row.payload && row.payload.scores) {
      var keep = {};
      row.rejections.forEach(function (r) {
        if (Object.prototype.hasOwnProperty.call(row.payload.scores, r.studentId)) keep[r.studentId] = row.payload.scores[r.studentId];
      });
      row.payload = Object.assign({}, row.payload, { scores: keep });
    }
    ['rejections', 'rejectedAt', 'rejectedCode', 'rejectedReason', 'lastError', 'lastErrorStatus', 'lastErrorCode']
      .forEach(function (k) { delete row[k]; });
    row.status = 'PENDING_SYNC';
    row.attempts = 0;
    row.requeuedAt = Date.now();
    row.updatedAt = Date.now();
    await put('ar_queue', row);
    return row;
  }

  /** The person chose to drop a quarantined edit. The row is KEPT (status DISCARDED, payload intact)
   *  so it is recoverable/auditable, but it no longer counts, retries or blocks anything. */
  async function discardRejected(operationId) {
    var row = await get('ar_queue', operationId);
    if (!row || row.status !== REJECTED_STATUS) return null;
    row.status = 'DISCARDED';
    row.discardedAt = Date.now();
    row.discardedBy = currentUser();
    row.updatedAt = Date.now();
    await put('ar_queue', row);
    return row;
  }

  /** One-time scan (per device) of rows that failed BEFORE this version existed. Only rows whose
   *  stored error text is a known permanent server refusal are moved; network/auth/5xx rows are
   *  left exactly as they were. Idempotent: guarded by a metadata flag. */
  async function quarantineLegacyFailures() {
    var flag = await getMetadata('quarantine-scan:v1');
    if (flag && flag.doneAt) return { scanned: false, quarantined: 0 };
    var all = await getAll('ar_queue');
    var n = 0;
    for (var i = 0; i < all.length; i++) {
      var q = all[i];
      if (q.status !== 'SYNC_FAILED' || !q.lastError) continue;
      var hit = LEGACY_REJECT_PATTERNS.some(function (re) { return re.test(String(q.lastError)); });
      if (!hit) continue;
      await markQueueStatus(q.operationId, REJECTED_STATUS, {
        rejectedAt: Date.now(), rejectedCode: 'LEGACY_SERVER_REFUSED', rejectedReason: 'LEGACY_SCAN'
      });
      n++;
    }
    await setMetadata('quarantine-scan:v1', { doneAt: Date.now(), quarantined: n });
    return { scanned: true, quarantined: n };
  }

  /**
   * Flush pending queue to Academic Record API.
   * Uses /academic-records/sync for marks ops when available.
   */
  async function flushQueue(apiRequestFn, options) {
    options = options || {};
    var pending = await listPendingQueue();
    var results = [];
    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      // Phase 5 flush loop: the background caller passes shouldTry() so failed rows back off
      // instead of being hammered every tick. Manual callers pass nothing and send everything.
      // NOTE: deliberately never filters on enteredByUserId -- foreign-user work must still sync (G2).
      if (options.shouldTry && !options.shouldTry(item)) continue;
      await markQueueStatus(item.operationId, 'SYNCING');
      try {
        if (!apiRequestFn) throw new Error('offline');
        var body = {
          schoolId: item.schoolId,
          operationId: item.operationId,
          localId: item.localId,
          deviceId: item.deviceId,
          version: item.version || 0,
          payload: Object.assign({}, item.payload || {}, {
            studentId: item.payload && item.payload.studentId,
            grade: item.payload && item.payload.grade,
            session: item.payload && item.payload.session,
            term: item.payload && item.payload.term,
            subjectCode: item.payload && item.payload.subjectCode
          })
        };

        // Behaviour path
        if (item.collection === 'academicRecordBehaviour') {
          await apiRequestFn('/academic-records/behaviour', {
            method: 'PUT',
            body: Object.assign({ schoolId: item.schoolId }, item.payload)
          });
          await markQueueStatus(item.operationId, 'SYNCED', { syncedAt: Date.now() });
          results.push({ operationId: item.operationId, ok: true });
          continue;
        }

        // Marks: expand per-student drafts when scores map present.
        // Each student has their own result_records row and their own
        // version server-side, so each PUT below carries that student's
        // own last-known version (from ar_items), not the shared grid
        // version — a stale one now comes back as an explicit conflict
        // (handled below) instead of silently overwriting another write.
        if (item.collection === 'academicRecordMarks' && item.payload && item.payload.scores) {
          var scores = item.payload.scores;
          var sids = Object.keys(scores);
          var studentConflicts = [];
          var studentRejections = [];
          for (var j = 0; j < sids.length; j++) {
            var studentId = sids[j];
            var itemLocalId = item.localId + '|' + studentId;
            var itemRow = await get('ar_items', itemLocalId);
            var studentVersion = itemRow && itemRow.version != null ? Number(itemRow.version) : Number(item.version || 0);
            var studentOpId = item.operationId + '|' + studentId;
            var pRes;
            try {
              pRes = await apiRequestFn('/academic-records/draft', {
                method: 'PUT',
                body: {
                  schoolId: item.schoolId,
                  studentId: studentId,
                  grade: item.payload.grade,
                  session: item.payload.session,
                  term: item.payload.term,
                  subjectCode: item.payload.subjectCode,
                  metadata: { subjectScores: scores[studentId], subjectCode: item.payload.subjectCode },
                  localId: itemLocalId,
                  deviceId: item.deviceId,
                  operationId: studentOpId,
                  version: studentVersion
                }
              });
            } catch (pe) {
              // This student's record was approved/submitted: it can never be written by retrying.
              // Record it and CONTINUE, so the other students in the grid are still delivered.
              var pc = classifyFlushError(pe);
              if (pc.permanent) {
                studentRejections.push({ studentId: studentId, code: pc.code, message: pc.message });
                continue;
              }
              throw pe;
            }
            var pData = pRes && (pRes.data || pRes);
            if (pData && pData.conflict) {
              var pConflict = await saveConflict({
                conflictId: pData.conflictId || uuid(),
                operationId: studentOpId,
                schoolId: item.schoolId,
                localId: itemLocalId,
                collection: item.collection,
                version: studentVersion,
                serverVersion: pData.serverVersion,
                serverPayload: pData,
                localPayload: Object.assign({ studentId: studentId }, scores[studentId]),
                status: 'OPEN'
              });
              studentConflicts.push({ studentId: studentId, conflictId: pConflict.conflictId });
              continue;
            }
            // Advance this student's local baseline so the next save uses
            // the version the server actually ended up at.
            if (itemRow && pData && pData.version != null) {
              itemRow.version = pData.version;
              await put('ar_items', itemRow);
            }
          }
          if (studentConflicts.length) {
            var conflictExtra = { conflictId: studentConflicts[0].conflictId, studentConflicts: studentConflicts };
            if (studentRejections.length) conflictExtra.rejections = studentRejections; // kept, not lost
            await markQueueStatus(item.operationId, 'CONFLICT', conflictExtra);
            results.push({ operationId: item.operationId, ok: false, conflict: true, studentConflicts: studentConflicts });
          } else if (studentRejections.length) {
            await markQueueStatus(item.operationId, REJECTED_STATUS, {
              rejections: studentRejections,
              rejectedAt: Date.now(),
              rejectedCode: studentRejections[0].code,
              rejectedReason: 'SERVER_REFUSED',
              lastError: studentRejections[0].message,
              lastErrorStatus: 409,
              lastErrorCode: studentRejections[0].code
            });
            results.push({ operationId: item.operationId, ok: false, rejected: true, rejections: studentRejections });
          } else {
            await markQueueStatus(item.operationId, 'SYNCED', { syncedAt: Date.now() });
            results.push({ operationId: item.operationId, ok: true });
          }
          continue;
        }

        // Generic sync endpoint
        var res = await apiRequestFn('/academic-records/sync', { method: 'POST', body: body });
        if (res && ((res.data && res.data.conflict) || res.conflict)) {
          var cdata = (res.data && res.data.conflict) ? res.data : (res.data || res);
          await saveConflict({
            conflictId: cdata.conflictId || uuid(),
            operationId: item.operationId,
            schoolId: item.schoolId,
            localId: item.localId,
            collection: item.collection,
            version: item.version,
            serverVersion: cdata.serverVersion,
            serverPayload: cdata,
            localPayload: item.payload,
            status: 'OPEN'
          });
          await markQueueStatus(item.operationId, 'CONFLICT', { conflictId: cdata.conflictId });
          results.push({ operationId: item.operationId, ok: false, conflict: true, conflictId: cdata.conflictId });
        } else {
          await markQueueStatus(item.operationId, 'SYNCED', { syncedAt: Date.now(), serverResponse: res && res.data });
          results.push({ operationId: item.operationId, ok: true });
        }
      } catch (e) {
        var cls = classifyFlushError(e);
        var attempts = (item.attempts || 0) + 1;
        var failExtra = {
          attempts: attempts,
          lastError: cls.message,
          lastErrorStatus: cls.status || null,
          lastErrorCode: cls.code
        };
        if (cls.permanent || (cls.clientError && attempts >= CLIENT_ERROR_RETRY_CAP)) {
          failExtra.rejectedAt = Date.now();
          failExtra.rejectedCode = cls.code || ('HTTP_' + cls.status);
          failExtra.rejectedReason = cls.permanent ? 'SERVER_REFUSED' : 'RETRY_CAP';
          await markQueueStatus(item.operationId, REJECTED_STATUS, failExtra);
          results.push({ operationId: item.operationId, ok: false, rejected: true, error: cls.message, code: cls.code });
        } else {
          await markQueueStatus(item.operationId, 'SYNC_FAILED', failExtra);
          results.push({ operationId: item.operationId, ok: false, error: cls.message });
        }
        if (options.stopOnError) break;
      }
    }
    return results;
  }

  async function queueSummary() {
    var all = await getAll('ar_queue');
    var summary = { pending: 0, syncing: 0, failed: 0, conflict: 0, rejected: 0, synced: 0, total: all.length };
    all.forEach(function (q) {
      if (q.status === 'PENDING_SYNC') summary.pending++;
      else if (q.status === 'SYNCING') summary.syncing++;
      else if (q.status === 'SYNC_FAILED') summary.failed++;
      else if (q.status === 'CONFLICT') summary.conflict++;
      else if (q.status === REJECTED_STATUS) summary.rejected++;
      else if (q.status === 'SYNCED') summary.synced++;
    });
    return summary;
  }

  /** Clear school-scoped AR caches on logout (keep deviceId). */
  async function clearSchoolData(schoolId) {
    if (!schoolId) return;
    var drafts = await getAll('ar_drafts');
    for (var i = 0; i < drafts.length; i++) {
      if (drafts[i].schoolId === schoolId) await del('ar_drafts', drafts[i].localId);
    }
    var items = await getAll('ar_items');
    for (var j = 0; j < items.length; j++) {
      if (items[j].schoolId === schoolId) await del('ar_items', items[j].id);
    }
  }


  /**
   * Resolve an open conflict.
   * strategy: KEEP_LOCAL | KEEP_SERVER | MERGE
   * For KEEP_LOCAL / MERGE: re-queues with version = max(local, server) + 1
   * For KEEP_SERVER: drops queue item, updates local draft from server payload when present
   * Optionally notifies server POST /results/conflicts/:id/resolve when conflict has server conflictId
   */
  async function resolveConflict(conflictId, strategy, apiRequestFn) {
    var conflict = await get('ar_conflicts', conflictId);
    if (!conflict || conflict.status !== 'OPEN') {
      throw new Error('Conflict not found or already resolved');
    }
    strategy = String(strategy || '').toUpperCase();
    if (['KEEP_LOCAL', 'KEEP_SERVER', 'MERGE'].indexOf(strategy) < 0) {
      throw new Error('strategy must be KEEP_LOCAL, KEEP_SERVER, or MERGE');
    }

    var localPayload = conflict.localPayload || {};
    var serverPayload = conflict.serverPayload || {};
    var serverData = serverPayload.data || serverPayload;
    var serverVersion = Number(
      (serverData && (serverData.serverVersion || serverData.version)) ||
      (conflict.serverVersion) || 0
    );
    var localVersion = Number(conflict.version || (localPayload && localPayload.version) || 0);

    if (strategy === 'KEEP_SERVER') {
      if (conflict.operationId) {
        await markQueueStatus(conflict.operationId, 'SYNCED', {
          resolvedBy: 'KEEP_SERVER',
          resolvedAt: Date.now()
        });
      }
      if (conflict.localId) {
        var draft = await get('ar_drafts', conflict.localId);
        if (draft) {
          // Prefer server subject scores if present on server row
          var serverSubjects = (serverData && serverData.subjects) ||
            (serverData && serverData.record && serverData.record.subjects) || null;
          if (serverSubjects && Array.isArray(serverSubjects)) {
            // leave scores as-is structurally; mark synced
          }
          draft.syncStatus = 'SYNCED';
          draft.version = Math.max(serverVersion, localVersion);
          draft.updatedAt = Date.now();
          await put('ar_drafts', draft);
        }
      }
    } else {
      // KEEP_LOCAL or MERGE → build new payload and re-queue
      var mergedPayload = Object.assign({}, localPayload);
      if (strategy === 'MERGE') {
        var localScores = (localPayload && localPayload.scores) || {};
        var serverScores = (serverData && serverData.scores) || {};
        // Prefer non-empty local component values; fill gaps from server
        var outScores = Object.assign({}, serverScores);
        Object.keys(localScores).forEach(function (stu) {
          outScores[stu] = Object.assign({}, serverScores[stu] || {}, localScores[stu] || {});
        });
        mergedPayload.scores = outScores;
        if (localPayload.ratings || (serverData && serverData.ratings)) {
          mergedPayload.ratings = Object.assign({}, (serverData && serverData.ratings) || {}, localPayload.ratings || {});
        }
        if (localPayload.comments || (serverData && serverData.comments)) {
          mergedPayload.comments = Object.assign({}, (serverData && serverData.comments) || {}, localPayload.comments || {});
        }
      }
      var newVersion = Math.max(serverVersion, localVersion) + 1;
      var newOpId = uuid();
      var now = Date.now();
      if (conflict.localId) {
        var d2 = await get('ar_drafts', conflict.localId);
        if (d2) {
          if (mergedPayload.scores) d2.scores = mergedPayload.scores;
          if (mergedPayload.ratings) d2.ratings = mergedPayload.ratings;
          if (mergedPayload.comments) d2.comments = mergedPayload.comments;
          d2.version = newVersion;
          d2.syncStatus = 'PENDING_SYNC';
          d2.operationId = newOpId;
          d2.updatedAt = now;
          await put('ar_drafts', d2);
          if (d2.kind === 'marks') {
            mirrorToLocalStorage('marks', d2.schoolId, d2.grade, d2.session, d2.term, d2.subjectCode, d2);
          } else if (d2.kind === 'behaviour') {
            mirrorToLocalStorage('behaviour', d2.schoolId, d2.grade, d2.session, d2.term, '_', d2);
          }
        }
      }
      // Close old queue item
      if (conflict.operationId) {
        await markQueueStatus(conflict.operationId, 'SYNCED', {
          resolvedBy: strategy,
          resolvedAt: now,
          supersededBy: newOpId
        });
      }
      await enqueue({
        operationId: newOpId,
        collection: conflict.collection ||
          (localPayload.kind === 'behaviour' ? 'academicRecordBehaviour' : 'academicRecordMarks'),
        op: 'UPSERT',
        schoolId: conflict.schoolId || localPayload.schoolId,
        localId: conflict.localId,
        logicalKey: conflict.localId, // COALESCING: keep indexed consistently with normal saves
        deviceId: deviceId(),
        version: newVersion,
        payload: Object.assign({}, mergedPayload, { version: newVersion }),
        status: 'PENDING_SYNC',
        attempts: 0,
        createdAt: now,
        updatedAt: now,
        resolvedFromConflict: conflictId
      });
    }

    conflict.status = 'RESOLVED';
    conflict.resolvedAt = Date.now();
    conflict.resolution = strategy;
    conflict.resolvedByDevice = deviceId();
    await put('ar_conflicts', conflict);

    // Notify server if this conflict was registered there
    var serverConflictId = conflict.conflictId || conflictId;
    if (apiRequestFn && serverConflictId && !String(serverConflictId).startsWith('id-')) {
      try {
        await apiRequestFn('/results/conflicts/' + encodeURIComponent(serverConflictId) + '/resolve', {
          method: 'POST',
          body: {
            schoolId: conflict.schoolId,
            strategy: strategy,
            merged: strategy === 'MERGE' ? (conflict.localPayload || {}) : undefined
          }
        });
      } catch (_e) {
        // Local resolution still stands; server resolve is best-effort
      }
    }

    return { conflictId: conflictId, strategy: strategy, status: 'RESOLVED' };
  }

  async function listAllConflicts() {
    return getAll('ar_conflicts');
  }


  global.AcademicRecordOffline = {
    openDb: openDb,
    deviceId: deviceId,
    saveMarksDraft: saveMarksDraft,
    loadMarksDraft: loadMarksDraft,
    saveBehaviourDraft: saveBehaviourDraft,
    loadBehaviourDraft: loadBehaviourDraft,
    listPendingQueue: listPendingQueue,
    listUnsyncedQueue: listUnsyncedQueue, // read-only; used by the global offline bar counter
    flushQueue: flushQueue,
    markQueueStatus: markQueueStatus,     // exported for testability (no behaviour change)
    setCurrentUser: setCurrentUser,       // FIX G2
    currentUser: currentUser,             // FIX G2
    checkForeignPendingUser: checkForeignPendingUser, // FIX G2
    queueSummary: queueSummary,
    listRejectedQueue: listRejectedQueue,
    requeueRejected: requeueRejected,
    discardRejected: discardRejected,
    quarantineLegacyFailures: quarantineLegacyFailures,
    classifyFlushError: classifyFlushError,
    saveConflict: saveConflict,
    listOpenConflicts: listOpenConflicts,
    listAllConflicts: listAllConflicts,
    resolveConflict: resolveConflict,
    cacheAuthContext: cacheAuthContext,
    getCachedAuth: getCachedAuth,
    putRefCache: putRefCache,
    getRefCache: getRefCache,
    setMetadata: setMetadata,
    getMetadata: getMetadata,
    marksLocalId: marksLocalId,
    behaviourLocalId: behaviourLocalId,
    studentRecordLocalId: studentRecordLocalId,
    STORES: STORES,
    DB_NAME: AR_DB_NAME,
    DB_VERSION: AR_DB_VERSION
  };
})(typeof window !== 'undefined' ? window : this);
