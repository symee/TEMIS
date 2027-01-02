/**
 * TEMIS Storage Reliability — shared by the generic sync engine (index.html)
 * and the Academic Record offline engine (academic-record-offline.js).
 *
 * Fixes G1 from TEMIS_Platform_Reliability_Addendum.md:
 *   - Nothing previously asked the browser to protect TEMIS's local data
 *     from storage-pressure eviction (navigator.storage.persist()).
 *   - Nothing previously warned the user when the device is critically
 *     low on free storage, which is exactly the condition under which
 *     eviction happens.
 *
 * This file is deliberately small and dependency-free so it can be
 * <script>-included once and called from both engines without either
 * one depending on the other.
 */
(function (global) {
  'use strict';

  var LOW_STORAGE_RATIO = 0.90; // usage/quota above this triggers a warning
  var _lastWarning = null;      // avoid re-toasting on every save

  function supported() {
    return !!(global.navigator && navigator.storage &&
      typeof navigator.storage.estimate === 'function');
  }

  /**
   * Call once, early (app boot / first login). Best-effort: browsers that
   * don't support the API, or that silently deny persistence, are not
   * treated as errors -- there is nothing more we can do from script.
   * Returns { supported, persisted } for callers that want to log it.
   */
  async function requestPersistentStorage() {
    if (!supported() || typeof navigator.storage.persist !== 'function') {
      return { supported: false, persisted: false };
    }
    try {
      var already = (typeof navigator.storage.persisted === 'function')
        ? await navigator.storage.persisted() : false;
      var granted = already || await navigator.storage.persist();
      try {
        localStorage.setItem('temis.storagePersisted', granted ? '1' : '0');
      } catch (_e) {}
      return { supported: true, persisted: !!granted };
    } catch (_e) {
      return { supported: true, persisted: false };
    }
  }

  /**
   * Call periodically (e.g. after each local save, debounced, or on an
   * interval) -- cheap when supported, a no-op otherwise.
   * Returns null when everything is fine and there is nothing to show,
   * or { message } when the user should be warned in plain language.
   */
  async function checkStorageHealth() {
    if (!supported()) return null;
    try {
      var est = await navigator.storage.estimate();
      var usage = est.usage || 0;
      var quota = est.quota || 0;
      if (!quota) return null;
      var ratio = usage / quota;
      var persistedRaw = null;
      try { persistedRaw = localStorage.getItem('temis.storagePersisted'); } catch (_e) {}
      var deniedPersistence = persistedRaw === '0';

      if (ratio >= LOW_STORAGE_RATIO) {
        var msg = 'This device is low on storage — recent records may not be saved reliably. Free up space or sync now.';
        if (_lastWarning === msg) return null; // already shown, don't repeat every call
        _lastWarning = msg;
        return { message: msg, ratio: ratio, deniedPersistence: deniedPersistence };
      }
      if (deniedPersistence) {
        var msg2 = 'This device did not grant TEMIS permanent storage — data could be cleared automatically if the phone runs low on space.';
        if (_lastWarning === msg2) return null;
        _lastWarning = msg2;
        return { message: msg2, ratio: ratio, deniedPersistence: true };
      }
      _lastWarning = null;
      return null;
    } catch (_e) {
      return null;
    }
  }

  global.TemisStorageReliability = {
    requestPersistentStorage: requestPersistentStorage,
    checkStorageHealth: checkStorageHealth
  };
})(typeof window !== 'undefined' ? window : this);
