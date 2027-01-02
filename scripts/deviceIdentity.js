/**
 * TEMIS Unified Device Identity
 * 
 * Consolidates three separate device ID mechanisms into ONE canonical ID:
 *   1. Login/auth: TRN-DEV-XXXXXXXXXXXX in localStorage
 *   2. Academic Record: same localStorage key (usually)
 *   3. Results subsystem: separate IndexedDB UUID
 * 
 * LOAD ORDER: FIRST script in <head>, before everything else.
 */

(function (global) {
  'use strict';

  const DEVICE_KEY = 'temis.deviceId';
  const DEVICE_PREFIX = 'TRN-DEV-';

  function syncRandomHex(len) {
    try {
      const arr = new Uint8Array(Math.ceil(len / 2));
      crypto.getRandomValues(arr);
      return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('').slice(0, len);
    } catch (e) {
      let hex = '';
      for (let i = 0; i < len; i++) {
        hex += Math.floor(Math.random() * 16).toString(16);
      }
      return hex;
    }
  }

  function generateDeviceId() {
    return DEVICE_PREFIX + syncRandomHex(12).toUpperCase();
  }

  function getOrCreateDeviceId() {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !id.startsWith(DEVICE_PREFIX)) {
      id = generateDeviceId();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  function resetDeviceId() {
    const newId = generateDeviceId();
    localStorage.setItem(DEVICE_KEY, newId);
    return newId;
  }

  function migrateExistingIds() {
    const canonicalId = getOrCreateDeviceId();

    // Migrate Results subsystem
    try {
      const resultsReq = indexedDB.open('temis-results-db');
      resultsReq.onsuccess = () => {
        const db = resultsReq.result;
        if (db.objectStoreNames.contains('meta')) {
          const tx = db.transaction('meta', 'readonly');
          const store = tx.objectStore('meta');
          const getReq = store.get('deviceId');
          getReq.onsuccess = () => {
            if (getReq.result && getReq.result.value !== canonicalId) {
              const wtx = db.transaction('meta', 'readwrite');
              wtx.objectStore('meta').put({ key: 'deviceId', value: canonicalId });
              console.log('[DeviceIdentity] Migrated Results deviceId to canonical:', canonicalId);
            }
          };
        }
      };
    } catch (e) {}

    // Migrate Academic Record module
    try {
      const arReq = indexedDB.open('temis-academic-record');
      arReq.onsuccess = () => {
        const db = arReq.result;
        if (db.objectStoreNames.contains('ar_metadata')) {
          const tx = db.transaction('ar_metadata', 'readonly');
          const store = tx.objectStore('ar_metadata');
          const getReq = store.get('deviceId');
          getReq.onsuccess = () => {
            if (getReq.result && getReq.result.value !== canonicalId) {
              const wtx = db.transaction('ar_metadata', 'readwrite');
              wtx.objectStore('ar_metadata').put({ key: 'deviceId', value: canonicalId });
              console.log('[DeviceIdentity] Migrated Academic Record deviceId to canonical:', canonicalId);
            }
          };
        }
      };
    } catch (e) {}
  }

  const TEMIS_DEVICE_ID = getOrCreateDeviceId();
  global.TEMIS_DEVICE_ID = TEMIS_DEVICE_ID;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', migrateExistingIds);
  } else {
    migrateExistingIds();
  }

  global.DeviceIdentity = {
    getId: () => TEMIS_DEVICE_ID,
    reset: resetDeviceId,
    migrateExistingIds
  };

})(typeof window !== 'undefined' ? window : global);
