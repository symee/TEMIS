/**
 * TEMIS CryptoVault — Encrypted IndexedDB with Web Crypto API
 * 
 * All sensitive local data encrypted at rest using device-bound AES-GCM-256.
 * Master key is non-extractable and wrapped with offline-ticket-derived key.
 * 
 * LOAD ORDER: After deviceIdentity.js, before offlineSession.js and syncEngine.js
 */

(function (global) {
  'use strict';

  const DB_NAME = 'temis-crypto-vault';
  const DB_VERSION = 1;
  const STORE_DATA = 'encryptedData';
  const STORE_QUEUE = 'syncQueue';
  const STORE_META = 'vaultMeta';

  let _db = null;
  let _masterKey = null;
  let _masterKeyPromise = null;

  function bufToB64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function b64ToBuf(str) {
    const binary = atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function getDeviceId() {
    return global.TEMIS_DEVICE_ID || localStorage.getItem('temis.deviceId') || 'unknown-device';
  }

  function getOfflineTicket() {
    return localStorage.getItem('temis.offlineTicket') || '';
  }

  async function deriveUnwrappingKey() {
    const deviceId = getDeviceId();
    const ticket = getOfflineTicket();
    const salt = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(deviceId + '::' + ticket));
    return crypto.subtle.importKey('raw', salt, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
  }

  async function openDb() {
    if (_db) return _db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => { _db = req.result; resolve(_db); };
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_DATA)) db.createObjectStore(STORE_DATA, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          const q = db.createObjectStore(STORE_QUEUE, { keyPath: 'queueId', autoIncrement: true });
          q.createIndex('status', 'status', { unique: false });
          q.createIndex('nextRetryAt', 'nextRetryAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'key' });
      };
    });
  }

  async function getMasterKey() {
    if (_masterKey) return _masterKey;
    if (_masterKeyPromise) return _masterKeyPromise;

    _masterKeyPromise = (async () => {
      const db = await openDb();
      const meta = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_META, 'readonly');
        const store = tx.objectStore(STORE_META);
        const req = store.get('masterKey');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      if (meta && meta.wrappedKey) {
        const unwrappingKey = await deriveUnwrappingKey();
        _masterKey = await crypto.subtle.unwrapKey(
          'raw', b64ToBuf(meta.wrappedKey), unwrappingKey,
          { name: 'AES-GCM', iv: new Uint8Array(b64ToBuf(meta.wrapIv)) },
          { name: 'AES-GCM', length: 256 },
          false, ['encrypt', 'decrypt']
        );
      } else {
        _masterKey = await crypto.subtle.generateKey(
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const unwrappingKey = await deriveUnwrappingKey();
        const wrapped = await crypto.subtle.wrapKey('raw', _masterKey, unwrappingKey, { name: 'AES-GCM', iv });
        const tx = db.transaction(STORE_META, 'readwrite');
        const store = tx.objectStore(STORE_META);
        store.put({ key: 'masterKey', wrappedKey: bufToB64(wrapped), wrapIv: bufToB64(iv), createdAt: Date.now() });
      }
      return _masterKey;
    })();

    return _masterKeyPromise;
  }

  async function rewrapMasterKey() {
    if (!_masterKey) {
      _masterKey = null;
      _masterKeyPromise = null;
      await getMasterKey();
      return;
    }
    const db = await openDb();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const unwrappingKey = await deriveUnwrappingKey();
    const wrapped = await crypto.subtle.wrapKey('raw', _masterKey, unwrappingKey, { name: 'AES-GCM', iv });
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    store.put({ key: 'masterKey', wrappedKey: bufToB64(wrapped), wrapIv: bufToB64(iv), rewrappedAt: Date.now() });
  }

  async function encrypt(plaintext) {
    const key = await getMasterKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(typeof plaintext === 'string' ? plaintext : JSON.stringify(plaintext));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return { iv: bufToB64(iv), ciphertext: bufToB64(ciphertext), alg: 'AES-GCM-256' };
  }

  async function decrypt(wrapper) {
    if (!wrapper || !wrapper.ciphertext) return null;
    const key = await getMasterKey();
    const iv = new Uint8Array(b64ToBuf(wrapper.iv));
    const ciphertext = b64ToBuf(wrapper.ciphertext);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const text = new TextDecoder().decode(plaintext);
    try { return JSON.parse(text); } catch { return text; }
  }

  async function getHmacKey() {
    const deviceId = getDeviceId();
    const ticket = getOfflineTicket();
    const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(deviceId + '::hmac::' + ticket));
    return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }

  async function signRecord(record) {
    const key = await getHmacKey();
    const canonical = JSON.stringify(record, Object.keys(record).sort());
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonical));
    return bufToB64(sig);
  }

  async function verifyRecord(record, expectedHmac) {
    if (!expectedHmac) return { ok: true, legacy: true };
    const computed = await signRecord(record);
    return { ok: computed === expectedHmac, legacy: false };
  }

  async function writeRecord(collection, recordId, payload, syncStatus) {
    const db = await openDb();
    const id = collection + ':' + recordId;
    const meta = { collection, recordId, syncStatus, modifiedAt: new Date().toISOString(), deviceId: getDeviceId() };
    const recordToSign = { ...meta, payload };
    const integrityHmac = await signRecord(recordToSign);
    const encryptedPayload = await encrypt(payload);
    const entry = { id, ...meta, payload: encryptedPayload, integrityHmac };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATA, 'readwrite');
      const store = tx.objectStore(STORE_DATA);
      const req = store.put(entry);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function readRecord(collection, recordId) {
    const db = await openDb();
    const id = collection + ':' + recordId;

    const entry = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATA, 'readonly');
      const store = tx.objectStore(STORE_DATA);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    if (!entry) return null;

    const recordToVerify = {
      collection: entry.collection, recordId: entry.recordId,
      syncStatus: entry.syncStatus, modifiedAt: entry.modifiedAt,
      deviceId: entry.deviceId, payload: await decrypt(entry.payload)
    };
    const integrity = await verifyRecord(recordToVerify, entry.integrityHmac);
    if (!integrity.ok) {
      throw new Error('TAMPER_DETECTED: Record ' + id + ' has been modified locally. Sync rejected.');
    }
    return recordToVerify;
  }

  async function deleteRecord(collection, recordId) {
    const db = await openDb();
    const id = collection + ':' + recordId;
    const payload = { deleted: true };
    const meta = { collection, recordId, syncStatus: 'PENDING', modifiedAt: new Date().toISOString(), deviceId: getDeviceId(), tombstone: true };
    const recordToSign = { ...meta, payload };
    const integrityHmac = await signRecord(recordToSign);
    const encryptedPayload = await encrypt(payload);
    const entry = { id, ...meta, payload: encryptedPayload, integrityHmac };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATA, 'readwrite');
      const store = tx.objectStore(STORE_DATA);
      const req = store.put(entry);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function listRecords(collection, options) {
    options = options || {};
    const db = await openDb();
    const results = [];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATA, 'readonly');
      const store = tx.objectStore(STORE_DATA);
      const req = store.openCursor();
      req.onsuccess = async (e) => {
        const cursor = e.target.result;
        if (!cursor) { resolve(results); return; }
        const entry = cursor.value;
        if (entry.collection === collection) {
          if (options.syncStatus && entry.syncStatus !== options.syncStatus) { cursor.continue(); return; }
          if (entry.tombstone && !options.includeTombstones) { cursor.continue(); return; }
          try {
            const decrypted = await readRecord(entry.collection, entry.recordId);
            if (decrypted) results.push(decrypted);
          } catch (err) {
            console.error('[CryptoVault] Tampered record skipped:', entry.id, err.message);
          }
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function enqueueChange(collection, recordId, payload) {
    const db = await openDb();
    const encryptedPayload = await encrypt(payload);
    const entry = {
      collection, recordId, payload: encryptedPayload,
      status: 'PENDING', retryCount: 0, nextRetryAt: Date.now(), createdAt: Date.now()
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      const req = store.add(entry);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getPendingChanges(limit) {
    limit = limit || 50;
    const db = await openDb();
    const now = Date.now();
    const results = [];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const store = tx.objectStore(STORE_QUEUE);
      const index = store.index('nextRetryAt');
      const req = index.openCursor();
      req.onsuccess = async (e) => {
        const cursor = e.target.result;
        if (!cursor || results.length >= limit) { resolve(results); return; }
        const entry = cursor.value;
        if (entry.status === 'PENDING' && entry.nextRetryAt <= now) {
          const decrypted = await decrypt(entry.payload);
          results.push({ ...entry, payload: decrypted });
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function markAcked(queueId) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      const req = store.delete(queueId);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async function markFailed(queueId, retryCount) {
    const backoff = [5000, 15000, 60000, 300000, 600000];
    const nextRetry = Date.now() + (backoff[Math.min(retryCount, backoff.length - 1)] || 600000);
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      const getReq = store.get(queueId);
      getReq.onsuccess = () => {
        const entry = getReq.result;
        if (!entry) { resolve(false); return; }
        entry.status = 'PENDING';
        entry.retryCount = retryCount + 1;
        entry.nextRetryAt = nextRetry;
        entry.lastError = new Date().toISOString();
        const putReq = store.put(entry);
        putReq.onsuccess = () => resolve(true);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  }

  async function queueSummary() {
    const db = await openDb();
    const counts = { PENDING: 0, total: 0 };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const store = tx.objectStore(STORE_QUEUE);
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) { resolve(counts); return; }
        counts.total++;
        if (cursor.value.status === 'PENDING') counts.PENDING++;
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function migrateFromLegacy(legacyDbName, legacyStoreName, collection) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(legacyDbName);
      req.onerror = () => reject(req.error);
      req.onsuccess = async () => {
        const legacyDb = req.result;
        if (!legacyDb.objectStoreNames.contains(legacyStoreName)) { resolve(0); return; }
        const tx = legacyDb.transaction(legacyStoreName, 'readonly');
        const store = tx.objectStore(legacyStoreName);
        const cursorReq = store.openCursor();
        let migrated = 0;
        cursorReq.onsuccess = async (e) => {
          const cursor = e.target.result;
          if (!cursor) { resolve(migrated); return; }
          const record = cursor.value;
          try {
            const recordId = record.id || record.recordId || record.key || migrated;
            await writeRecord(collection, String(recordId), record, 'SYNCED');
            migrated++;
          } catch (err) {
            console.error('[CryptoVault] Migration failed for record:', record, err);
          }
          cursor.continue();
        };
        cursorReq.onerror = () => reject(cursorReq.error);
      };
    });
  }

  const CryptoVault = {
    openDb, getMasterKey, rewrapMasterKey,
    encrypt, decrypt, signRecord, verifyRecord,
    writeRecord, readRecord, deleteRecord, listRecords,
    enqueueChange, getPendingChanges, markAcked, markFailed, queueSummary,
    migrateFromLegacy,
    STORE_DATA, STORE_QUEUE, STORE_META
  };

  global.CryptoVault = CryptoVault;

})(typeof window !== 'undefined' ? window : global);
