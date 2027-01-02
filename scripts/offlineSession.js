/**
 * TEMIS Offline Session Manager
 * 
 * - Verifies offline tickets cryptographically (no network).
 * - Tracks days remaining before forced re-authentication.
 * - Enforces 30-day offline window with escalating warnings.
 * 
 * LOAD ORDER: After cryptoVault.js, before syncEngine.js
 */

(function (global) {
  'use strict';

  const OFFLINE_TICKET_KEY = 'temis.offlineTicket';
  const OFFLINE_VERIFY_KEY = 'temis.offlineVerifyKey';
  const OFFLINE_LOGGED_IN_AT = 'temis.offlineLoggedInAt';
  const WARNING_DAYS = [25, 28, 29];

  function getDeviceId() {
    return global.TEMIS_DEVICE_ID || localStorage.getItem('temis.deviceId') || 'unknown-device';
  }

  function getOfflineTicket() {
    return localStorage.getItem(OFFLINE_TICKET_KEY);
  }

  function getOfflineVerifyKey() {
    return localStorage.getItem(OFFLINE_VERIFY_KEY);
  }

  function b64ToBuf(str) {
    let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const binary = atob(s);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  async function deriveVerifyKey() {
    const verifyKeyB64 = getOfflineVerifyKey();
    if (!verifyKeyB64) return null;
    return crypto.subtle.importKey(
      'raw', b64ToBuf(verifyKeyB64),
      { name: 'HMAC', hash: 'SHA-256' },
      false, ['verify']
    );
  }

  function parseJwtPayload(token) {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(base64));
      return payload;
    } catch { return null; }
  }

  async function verifyOfflineTicketSignature(token) {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return false;
      const key = await deriveVerifyKey();
      if (!key) return false;
      const signingInput = parts[0] + '.' + parts[1];
      const signature = b64ToBuf(parts[2]);
      return await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(signingInput));
    } catch (e) {
      console.error('[OfflineSession] Signature verification failed:', e);
      return false;
    }
  }

  function storeOfflineCredentials(ticket, verifyKey) {
    if (!ticket || !verifyKey) {
      console.error('[OfflineSession] Missing ticket or verifyKey');
      return false;
    }
    localStorage.setItem(OFFLINE_TICKET_KEY, ticket);
    localStorage.setItem(OFFLINE_VERIFY_KEY, verifyKey);
    localStorage.setItem(OFFLINE_LOGGED_IN_AT, Date.now().toString());
    if (typeof CryptoVault !== 'undefined') {
      CryptoVault.rewrapMasterKey().catch(() => {});
    }
    return true;
  }

  function clearOfflineCredentials() {
    localStorage.removeItem(OFFLINE_TICKET_KEY);
    localStorage.removeItem(OFFLINE_VERIFY_KEY);
    localStorage.removeItem(OFFLINE_LOGGED_IN_AT);
    if (typeof CryptoVault !== 'undefined') {
      CryptoVault.openDb().then(db => {
        const tx = db.transaction(CryptoVault.STORE_META, 'readwrite');
        tx.objectStore(CryptoVault.STORE_META).delete('masterKey');
      }).catch(() => {});
    }
  }

  async function canUseOffline() {
    const ticket = getOfflineTicket();
    if (!ticket) {
      return { ok: false, days: 0, warning: false, expired: true, reason: 'no_ticket' };
    }

    const payload = parseJwtPayload(ticket);
    if (!payload) {
      return { ok: false, days: 0, warning: false, expired: true, reason: 'malformed_ticket' };
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && now >= payload.exp) {
      clearOfflineCredentials();
      return { ok: false, days: 0, warning: false, expired: true, reason: 'ticket_expired' };
    }

    const deviceId = getDeviceId();
    if (payload.deviceId && payload.deviceId !== deviceId) {
      return { ok: false, days: 0, warning: false, expired: true, reason: 'wrong_device' };
    }

    const sigValid = await verifyOfflineTicketSignature(ticket);
    if (!sigValid) {
      clearOfflineCredentials();
      return { ok: false, days: 0, warning: false, expired: true, reason: 'invalid_signature' };
    }

    const daysLeft = payload.exp ? Math.floor((payload.exp - now) / 86400) : 0;
    if (daysLeft <= 0) {
      clearOfflineCredentials();
      return { ok: false, days: 0, warning: false, expired: true, reason: 'expired' };
    }

    return {
      ok: true, days: daysLeft, warning: WARNING_DAYS.includes(daysLeft),
      expired: false, reason: null, payload
    };
  }

  function getOfflineAuthHeader() {
    const ticket = getOfflineTicket();
    if (!ticket) return null;
    return 'OfflineTicket ' + ticket;
  }

  async function hasOfflineScope(requiredScope) {
    const status = await canUseOffline();
    if (!status.ok) return false;
    const scopes = status.payload.scopes || [];
    return scopes.some(s => s === requiredScope || s === '*' ||
      (requiredScope.endsWith(':read') && s === requiredScope.replace(':read', '')));
  }

  async function requireOfflineAuth() {
    const status = await canUseOffline();
    if (!status.ok) {
      const params = new URLSearchParams({ offlineExpired: '1', reason: status.reason });
      window.location.href = '/?' + params.toString();
      throw new Error('Offline session ' + status.reason);
    }
    return status;
  }

  function daysRemaining() {
    const ticket = getOfflineTicket();
    if (!ticket) return 0;
    const payload = parseJwtPayload(ticket);
    if (!payload || !payload.exp) return 0;
    return Math.max(0, Math.floor((payload.exp - Math.floor(Date.now() / 1000)) / 86400));
  }

  function isOfflineTicketExpired() {
    const ticket = getOfflineTicket();
    if (!ticket) return true;
    const payload = parseJwtPayload(ticket);
    if (!payload || !payload.exp) return true;
    return Math.floor(Date.now() / 1000) >= payload.exp;
  }

  const OfflineSession = {
    storeOfflineCredentials,
    clearOfflineCredentials,
    canUseOffline,
    getOfflineAuthHeader,
    hasOfflineScope,
    requireOfflineAuth,
    daysRemaining,
    isOfflineTicketExpired
  };

  global.OfflineSession = OfflineSession;

})(typeof window !== 'undefined' ? window : global);
