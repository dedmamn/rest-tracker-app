import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { generateSecrets } from '../scripts/generate-vapid.mjs';
import {
  extractSubPath,
  getLocalPartsInTimezone,
  isAllowedPushEndpoint,
  isSubscriptionDueNow,
  validateSubscriptionPayload,
} from '../functions/push-relay/scheduler.ts';
import { handlePushRelayRequest } from '../functions/push-relay/handler.ts';

function createMemoryStore(initialRows = []) {
  const map = new Map(initialRows.map((row) => [row.id, { ...row }]));

  return {
    map,
    async upsert(record) {
      let existing = null;
      for (const row of map.values()) {
        if (row.endpoint === record.endpoint) {
          existing = row;
          break;
        }
      }

      const id = existing ? existing.id : record.id;
      const reminderChanged = existing && existing.reminder_time !== record.reminderTime;
      map.set(id, {
        id,
        endpoint: record.endpoint,
        p256dh: record.p256dh,
        auth: record.auth,
        reminder_time: record.reminderTime,
        timezone: record.timezone,
        days_of_week: record.daysOfWeek,
        enabled: record.enabled,
        last_sent_local_date: reminderChanged || !existing ? null : existing.last_sent_local_date,
        fail_count: 0,
      });
      return id;
    },
    async deleteByEndpoint(endpoint) {
      for (const [id, row] of map.entries()) {
        if (row.endpoint === endpoint) {
          map.delete(id);
        }
      }
    },
    async listEnabled() {
      return Array.from(map.values()).filter((row) => row.enabled === true || row.enabled === 1);
    },
    async markSent(id, localDate) {
      const row = map.get(id);
      if (row) {
        row.last_sent_local_date = localDate;
        row.fail_count = 0;
      }
    },
    async recordFailure(id, nextFailCount) {
      if (nextFailCount >= 10) {
        map.delete(id);
        return true;
      }
      const row = map.get(id);
      if (row) {
        row.fail_count = nextFailCount;
      }
      return false;
    },
    async deleteById(id) {
      map.delete(id);
    },
  };
}

async function createClientSubscriptionKeys() {
  const clientKeys = await webcrypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const clientPublicRaw = new Uint8Array(
    await webcrypto.subtle.exportKey('raw', clientKeys.publicKey),
  );
  const authSecret = webcrypto.getRandomValues(new Uint8Array(16));

  return {
    p256dh: Buffer.from(clientPublicRaw).toString('base64url'),
    auth: Buffer.from(authSecret).toString('base64url'),
  };
}

test('generateSecrets + buildPushPayload encrypts RFC 8291 Web Push payload', async () => {
  const secrets = await generateSecrets();
  assert.equal(Buffer.from(secrets.publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(secrets.privateKey, 'base64url').length, 32);
  assert.equal(secrets.cronSecret.length, 64);

  const clientKeys = await createClientSubscriptionKeys();
  const payload = await buildPushPayload(
    {
      data: JSON.stringify({ type: 'daily-reminder', ts: 1700000000000 }),
      options: { ttl: 14400, urgency: 'high' },
    },
    {
      endpoint: 'https://web.push.apple.com/QHJ49-test-endpoint',
      expirationTime: null,
      keys: clientKeys,
    },
    {
      subject: 'https://rest.vsoznanie.ru',
      publicKey: secrets.publicKey,
      privateKey: secrets.privateKey,
    },
  );

  assert.equal(payload.method.toLowerCase(), 'post');
  assert.equal(payload.headers['content-encoding'], 'aes128gcm');
  assert.ok(payload.headers.authorization.startsWith('vapid t='));
  assert.ok(payload.body instanceof Uint8Array);
  assert.ok(payload.body.byteLength > 0);
});

test('extractSubPath normalizes Supabase Edge Function URL prefixes', () => {
  assert.equal(
    extractSubPath('/functions/v1/push-relay/api/subscriptions'),
    '/api/subscriptions',
  );
  assert.equal(extractSubPath('/push-relay/api/subscriptions/'), '/api/subscriptions');
  assert.equal(extractSubPath('/api/vapid-public-key'), '/api/vapid-public-key');
  assert.equal(extractSubPath('/functions/v1/push-relay'), '/');
});

test('isAllowedPushEndpoint blocks SSRF and allows official push providers', () => {
  assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/abc123'), true);
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/token'), true);
  assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);
  assert.equal(isAllowedPushEndpoint('https://wns2-bl2p.notify.windows.com/w/?token=1'), true);

  assert.equal(isAllowedPushEndpoint('http://web.push.apple.com/abc123'), false);
  assert.equal(isAllowedPushEndpoint('https://localhost:54321/push'), false);
  assert.equal(isAllowedPushEndpoint('https://127.0.0.1/push'), false);
  assert.equal(isAllowedPushEndpoint('https://evil-fcm.googleapis.com.attacker.com/send'), false);
  assert.equal(isAllowedPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/token'), false);
});

test('isSubscriptionDueNow handles JSONB arrays, boolean enabled, timezones, and deduplication', () => {
  const baseRow = {
    id: 'sub-1',
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    p256dh: 'key',
    auth: 'auth',
    reminder_time: '09:00',
    timezone: 'Europe/Moscow', // UTC+3 (2026-12-12 is Saturday -> dayOfWeek 6)
    days_of_week: [6], // Postgres JSONB array
    enabled: true, // Postgres BOOLEAN
    last_sent_local_date: null,
    fail_count: 0,
  };

  const exactUtc = new Date('2026-12-12T06:00:00Z');
  const exactRes = isSubscriptionDueNow(baseRow, exactUtc);
  assert.equal(exactRes.due, true);
  assert.equal(exactRes.localDate, '2026-12-12');

  assert.equal(isSubscriptionDueNow(baseRow, new Date('2026-12-12T06:12:00Z')).due, true);
  assert.equal(isSubscriptionDueNow(baseRow, new Date('2026-12-12T06:16:00Z')).due, false);
  assert.equal(isSubscriptionDueNow(baseRow, new Date('2026-12-12T05:59:00Z')).due, false);
  assert.equal(
    isSubscriptionDueNow({ ...baseRow, last_sent_local_date: '2026-12-12' }, exactUtc).due,
    false,
  );
  assert.equal(isSubscriptionDueNow({ ...baseRow, days_of_week: [0] }, exactUtc).due, false);

  const nyParts = getLocalPartsInTimezone(new Date('2026-12-12T01:30:00Z'), 'America/New_York');
  assert.equal(nyParts.localDate, '2026-12-11');
  assert.equal(nyParts.dayOfWeek, 5);
  assert.equal(nyParts.minutesOfDay, 20 * 60 + 30);
});

test('validateSubscriptionPayload validates reminderTime, timezone, daysOfWeek, and endpoint', () => {
  const valid = validateSubscriptionPayload({
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
      expirationTime: null,
      keys: { p256dh: 'abc', auth: 'def' },
    },
    reminderTime: '09:30',
    timezone: 'Europe/Moscow',
    daysOfWeek: [5, 1, 1],
    enabled: true,
  });

  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.data.daysOfWeek, [1, 5]);
  }

  assert.equal(
    validateSubscriptionPayload({
      subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
        keys: { p256dh: 'abc', auth: 'def' },
      },
      reminderTime: '25:00',
      timezone: 'Europe/Moscow',
    }).ok,
    false,
  );
});

test('handlePushRelayRequest end-to-end: subscribe, cron auth, dispatch, dedup, and 410 cleanup', async () => {
  const secrets = await generateSecrets();
  const clientKeys = await createClientSubscriptionKeys();
  const store = createMemoryStore();
  const env = {
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    VAPID_PUBLIC_KEY: secrets.publicKey,
    VAPID_PRIVATE_KEY: secrets.privateKey,
    VAPID_SUBJECT: 'https://rest.vsoznanie.ru',
    CRON_SECRET: secrets.cronSecret,
  };

  let pushStatusToReturn = 201;
  const pushedRequests = [];
  const mockFetch = async (url, init) => {
    pushedRequests.push({ url, init });
    return new Response(null, { status: pushStatusToReturn });
  };
  const fixedNow = () => new Date('2026-12-12T06:05:00Z'); // 09:05 Europe/Moscow, Saturday (6)

  // 1. Public VAPID key
  const keyRes = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/vapid-public-key'),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  assert.equal(keyRes.status, 200);
  const keyJson = await keyRes.json();
  assert.equal(keyJson.publicKey, secrets.publicKey);

  // 2. Subscribe
  const subRes = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: {
          endpoint: 'https://web.push.apple.com/sub-active',
          expirationTime: null,
          keys: clientKeys,
        },
        reminderTime: '09:00',
        timezone: 'Europe/Moscow',
        daysOfWeek: [6],
        enabled: true,
      }),
    }),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  assert.equal(subRes.status, 200);
  const subJson = await subRes.json();
  assert.equal(subJson.ok, true);
  assert.equal(store.map.size, 1);

  // 3. Unauthorized dispatch rejected (401)
  const unauthRes = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/dispatch', {
      method: 'POST',
    }),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  assert.equal(unauthRes.status, 401);
  assert.equal(pushedRequests.length, 0);

  // 4. Authorized dispatch delivers once
  const dispatchRes1 = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/dispatch', {
      method: 'POST',
      headers: { 'x-cron-secret': secrets.cronSecret },
    }),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  assert.equal(dispatchRes1.status, 200);
  const dispatchJson1 = await dispatchRes1.json();
  assert.deepEqual(dispatchJson1, {
    ok: true,
    checked: 1,
    due: 1,
    sent: 1,
    deleted: 0,
    failed: 0,
  });
  assert.equal(pushedRequests.length, 1);
  assert.equal(pushedRequests[0].init.headers['content-encoding'], 'aes128gcm');

  // 5. Repeat dispatch on same local day deduplicates
  const dispatchRes2 = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/dispatch', {
      method: 'POST',
      headers: { 'x-cron-secret': secrets.cronSecret },
    }),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  const dispatchJson2 = await dispatchRes2.json();
  assert.deepEqual(dispatchJson2, {
    ok: true,
    checked: 1,
    due: 0,
    sent: 0,
    deleted: 0,
    failed: 0,
  });

  // 6. Dead subscription (410 Gone) is deleted automatically
  pushStatusToReturn = 410;
  for (const row of store.map.values()) {
    row.last_sent_local_date = null;
  }
  const dispatchRes3 = await handlePushRelayRequest(
    new Request('https://demo-project.supabase.co/functions/v1/push-relay/api/dispatch', {
      method: 'POST',
      headers: { 'x-cron-secret': secrets.cronSecret },
    }),
    env,
    { store, fetchImpl: mockFetch, now: fixedNow },
  );
  const dispatchJson3 = await dispatchRes3.json();
  assert.equal(dispatchJson3.deleted, 1);
  assert.equal(store.map.size, 0);
});
