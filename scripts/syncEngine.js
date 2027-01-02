/**
 * TEMIS Unified Sync Engine
 * 
 * - Outbox queue (IndexedDB via CryptoVault)
 * - Automatic sync on network reconnect
 * - Manual "Sync Now" with progress
 * - Exponential backoff for failures
 * - Delta sync (only PENDING records)
 * - Conflict detection and user-prompted resolution
 * 
 * LOAD ORDER: After offlineSession.js
 */

(function (global) {
  'use strict';

  const SYNC_ENDPOINT = (window.__TEMIS_CONFIG__ && window.__TEMIS_CONFIG__.syncUrl) || '/api/v1/sync';
  const MAX_RETRY = 5;
  const BACKOFF_MS = [5000, 15000, 60000, 300000, 600000];

  let _syncInProgress = false;
  let _lastSyncResult = null;

  function getDeviceId() {
    return global.TEMIS_DEVICE_ID || localStorage.getItem('temis.deviceId') || 'unknown-device';
  }

  function getAccessToken() {
    return localStorage.getItem('temis.accessToken') || '';
  }

  async function getAuthHeader() {
    const token = getAccessToken();
    if (token) return 'Bearer ' + token;
    if (typeof OfflineSession !== 'undefined') {
      return OfflineSession.getOfflineAuthHeader();
    }
    return null;
  }

  function dispatchEvent(name, detail) {
    window.dispatchEvent(new CustomEvent('temis:' + name, { detail }));
  }

  async function performSync(manual) {
    if (_syncInProgress) {
      return { status: 'already_running', inProgress: true };
    }

    if (typeof OfflineSession !== 'undefined') {
      const offlineStatus = await OfflineSession.canUseOffline();
      if (!offlineStatus.ok && !navigator.onLine) {
        return { status: 'offline_unauthorized', reason: offlineStatus.reason };
      }
    }

    _syncInProgress = true;
    dispatchEvent('syncStart', { manual: !!manual });

    try {
      const vault = global.CryptoVault;
      if (!vault) {
        throw new Error('CryptoVault not initialized');
      }

      const pending = await vault.getPendingChanges(50);
      if (!pending.length && !manual) {
        return { status: 'nothing_to_sync', acked: 0, updates: 0 };
      }

      const changes = [];
      for (const p of pending) {
        const change = { collection: p.collection, recordId: p.recordId, payload: p.payload };
        if (typeof CryptoVault !== 'undefined') {
          try {
            const recordToSign = {
              collection: p.collection, recordId: p.recordId, payload: p.payload,
              modifiedAt: p.payload && p.payload._modifiedAt ? p.payload._modifiedAt : new Date().toISOString(),
              deviceId: getDeviceId()
            };
            change.payload._integrity = await CryptoVault.signRecord(recordToSign);
          } catch (e) {
            console.warn('[SyncEngine] Could not sign record:', e);
          }
        }
        changes.push(change);
      }

      const authHeader = await getAuthHeader();
      if (!authHeader) {
        throw new Error('No authentication available for sync');
      }

      const since = localStorage.getItem('temis.lastSyncRev') || null;

      const res = await fetch(SYNC_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': authHeader,
          'X-Device-Id': getDeviceId()
        },
        body: JSON.stringify({ deviceId: getDeviceId(), changes: changes, since: since })
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body.message && (body.message.includes('tokenVersion') || body.message.includes('invalidated'))) {
          if (typeof OfflineSession !== 'undefined') {
            OfflineSession.clearOfflineCredentials();
          }
          window.location.href = '/?sessionRevoked=1';
          return { status: 'session_revoked' };
        }
        throw new Error(body.message || 'Sync HTTP ' + res.status);
      }

      const data = await res.json();
      if (!data.ok) throw new Error('Sync returned ok:false');

      const ackedIds = (data.acked || []).map(a => a.recordId);
      for (const p of pending) {
        if (ackedIds.includes(p.recordId)) {
          await vault.markAcked(p.queueId);
        }
      }

      for (const upd of (data.updates || [])) {
        await vault.writeRecord(upd.collection, upd.recordId, upd.payload, 'SYNCED');
      }

      if (data.serverRev) {
        localStorage.setItem('temis.lastSyncRev', String(data.serverRev));
      }
      localStorage.setItem('temis.lastSyncAt', new Date().toISOString());

      const conflicts = data.conflicts || [];
      if (conflicts.length) {
        dispatchEvent('syncConflicts', conflicts);
        const existing = JSON.parse(localStorage.getItem('temis.conflicts') || '[]');
        localStorage.setItem('temis.conflicts', JSON.stringify([...existing, ...conflicts]));
      }

      _lastSyncResult = {
        status: 'success',
        acked: (data.acked || []).length,
        updates: (data.updates || []).length,
        conflicts: conflicts.length,
        serverRev: data.serverRev,
        truncated: data.truncated
      };

      dispatchEvent('syncComplete', _lastSyncResult);
      return _lastSyncResult;

    } catch (err) {
      try {
        const vault = global.CryptoVault;
        if (vault) {
          const allPending = await vault.getPendingChanges(1000);
          for (const p of allPending) {
            await vault.markFailed(p.queueId, p.retryCount || 0);
          }
        }
      } catch (e) {
        console.error('[SyncEngine] Backoff failed:', e);
      }

      _lastSyncResult = { status: 'error', message: err.message };
      dispatchEvent('syncError', _lastSyncResult);
      return _lastSyncResult;

    } finally {
      _syncInProgress = false;
      dispatchEvent('syncEnd', _lastSyncResult);
    }
  }

  window.addEventListener('online', () => {
    console.log('[SyncEngine] Network online — auto-syncing');
    performSync(false);
  });

  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    navigator.serviceWorker.ready.then(reg => {
      reg.sync.register('temis-sync').catch(() => {});
    });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'TRIGGER_SYNC') {
        performSync(false);
      }
    });
  }

  setInterval(() => {
    if (navigator.onLine && document.visibilityState === 'visible') {
      performSync(false);
    }
  }, 300000);

  async function resolveConflict(collection, recordId, choice, mergePayload) {
    const vault = global.CryptoVault;
    if (!vault) return false;

    if (choice === 'server') {
      await vault.writeRecord(collection, recordId, mergePayload, 'SYNCED');
    } else if (choice === 'mine' || choice === 'merge') {
      await vault.writeRecord(collection, recordId, mergePayload, 'PENDING');
      await vault.enqueueChange(collection, recordId, mergePayload);
    }

    const conflicts = JSON.parse(localStorage.getItem('temis.conflicts') || '[]');
    const filtered = conflicts.filter(c => !(c.collection === collection && c.recordId === recordId));
    localStorage.setItem('temis.conflicts', JSON.stringify(filtered));

    dispatchEvent('conflictResolved', { collection, recordId, choice });
    return true;
  }

  async function queueChange(collection, recordId, payload) {
    const vault = global.CryptoVault;
    if (!vault) throw new Error('CryptoVault not initialized');
    await vault.writeRecord(collection, recordId, payload, 'PENDING');
    await vault.enqueueChange(collection, recordId, payload);
    if (navigator.onLine) {
      performSync(false);
    }
  }

  async function getQueueSummary() {
    const vault = global.CryptoVault;
    if (!vault) return { total: 0, pending: 0 };
    return vault.queueSummary();
  }

  const SyncEngine = {
    performSync,
    queueChange,
    resolveConflict,
    getQueueSummary,
    get lastResult() { return _lastSyncResult; },
    get inProgress() { return _syncInProgress; }
  };

  global.SyncEngine = SyncEngine;

})(typeof window !== 'undefined' ? window : global);
