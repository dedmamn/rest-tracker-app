import { buildPushPayload, type VapidKeys } from '@block65/webcrypto-web-push';
import {
  extractSubPath,
  isAllowedPushEndpoint,
  isSubscriptionDueNow,
  validateSubscriptionPayload,
  type PushSubscriptionInput,
  type SubscriptionScheduleRow,
} from './scheduler.ts';

export interface PushRelayEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT?: string;
  CRON_SECRET?: string;
  ALLOWED_ORIGIN?: string;
  EXTRA_PUSH_HOSTS?: string;
}

export interface UpsertSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  reminderTime: string;
  timezone: string;
  daysOfWeek: number[];
  enabled: boolean;
}

export interface SubscriptionStore {
  upsert(record: UpsertSubscriptionRecord): Promise<string>;
  deleteByEndpoint(endpoint: string): Promise<void>;
  listEnabled(): Promise<SubscriptionScheduleRow[]>;
  markSent(id: string, localDate: string): Promise<void>;
  recordFailure(id: string, nextFailCount: number): Promise<boolean>;
  deleteById(id: string): Promise<void>;
}

export interface PushRelayHandlerOptions {
  store?: SubscriptionStore;
  fetchImpl?: typeof fetch;
  waitUntil?: (promise: Promise<unknown>) => void;
  now?: () => Date;
}

export class PostgrestSubscriptionStore implements SubscriptionStore {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(supabaseUrl: string, serviceRoleKey: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = supabaseUrl.replace(/\/+$/, '');
    this.serviceRoleKey = serviceRoleKey;
    this.fetchImpl = fetchImpl;
  }

  private async restFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
    if (!this.baseUrl || !this.serviceRoleKey) {
      throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
    }

    const headers = new Headers(init.headers);
    headers.set('apikey', this.serviceRoleKey);
    headers.set('Authorization', `Bearer ${this.serviceRoleKey}`);
    if (!headers.has('Content-Type') && init.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await this.fetchImpl(`${this.baseUrl}/rest/v1${pathAndQuery}`, {
      ...init,
      headers,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Supabase REST error ${response.status}: ${text}`);
    }

    return response;
  }

  async upsert(record: UpsertSubscriptionRecord): Promise<string> {
    await this.restFetch('/rpc/upsert_push_subscription', {
      method: 'POST',
      body: JSON.stringify({
        p_id: record.id,
        p_endpoint: record.endpoint,
        p_p256dh: record.p256dh,
        p_auth: record.auth,
        p_reminder_time: record.reminderTime,
        p_timezone: record.timezone,
        p_days_of_week: record.daysOfWeek,
        p_enabled: record.enabled,
      }),
    });
    return record.id;
  }

  async deleteByEndpoint(endpoint: string): Promise<void> {
    await this.restFetch(
      `/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`,
      { method: 'DELETE' },
    );
  }

  async listEnabled(): Promise<SubscriptionScheduleRow[]> {
    const response = await this.restFetch(
      '/push_subscriptions?enabled=eq.true&select=id,endpoint,p256dh,auth,reminder_time,timezone,days_of_week,enabled,last_sent_local_date,fail_count',
      { method: 'GET' },
    );
    const rows = await response.json();
    return Array.isArray(rows) ? (rows as SubscriptionScheduleRow[]) : [];
  }

  async markSent(id: string, localDate: string): Promise<void> {
    await this.restFetch(`/push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        last_sent_local_date: localDate,
        fail_count: 0,
        updated_at: new Date().toISOString(),
      }),
    });
  }

  async recordFailure(id: string, nextFailCount: number): Promise<boolean> {
    if (nextFailCount >= 10) {
      await this.deleteById(id);
      return true;
    }

    await this.restFetch(`/push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        fail_count: nextFailCount,
        updated_at: new Date().toISOString(),
      }),
    });
    return false;
  }

  async deleteById(id: string): Promise<void> {
    await this.restFetch(`/push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }
}

function getCorsHeaders(env: PushRelayEnv): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, apikey, x-client-info, x-cron-secret',
  };
}

function jsonResponse(env: PushRelayEnv, data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(env),
    },
  });
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return new Uint8Array(digest);
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = await sha256Bytes(value);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyCronAuthorized(request: Request, env: PushRelayEnv): Promise<boolean> {
  const expectedSecret = (env.CRON_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!expectedSecret) {
    return false;
  }

  const headerSecret = request.headers.get('x-cron-secret')?.trim() || '';
  const authHeader = request.headers.get('authorization')?.trim() || '';
  const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const candidate = headerSecret || bearerSecret;

  if (!candidate) {
    return false;
  }

  const [expectedHash, candidateHash] = await Promise.all([
    sha256Bytes(expectedSecret),
    sha256Bytes(candidate),
  ]);

  let diff = 0;
  for (let i = 0; i < expectedHash.length; i++) {
    diff |= expectedHash[i] ^ candidateHash[i];
  }
  return diff === 0;
}

function getVapidKeys(env: PushRelayEnv): VapidKeys {
  return {
    subject: env.VAPID_SUBJECT || 'https://rest.vsoznanie.ru',
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
}

async function sendWebPush(
  env: PushRelayEnv,
  subscription: PushSubscriptionInput,
  data: { type: 'daily-reminder' | 'test-push'; ts: number },
  options: { ttl: number; urgency: 'high' | 'normal' | 'low' },
  fetchImpl: typeof fetch,
): Promise<Response> {
  const payload = await buildPushPayload(
    {
      data: JSON.stringify(data),
      options,
    },
    subscription,
    getVapidKeys(env),
  );

  return fetchImpl(subscription.endpoint, {
    method: payload.method,
    headers: payload.headers,
    body: payload.body as unknown as BodyInit,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function handleUpsertSubscription(
  request: Request,
  env: PushRelayEnv,
  store: SubscriptionStore,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(env, { ok: false, error: 'Malformed JSON body' }, 400);
  }

  const validation = validateSubscriptionPayload(body, env.EXTRA_PUSH_HOSTS);
  if (!validation.ok) {
    return jsonResponse(env, { ok: false, error: validation.error }, 400);
  }

  const { subscription, reminderTime, timezone, daysOfWeek, enabled } = validation.data;
  const id = await sha256Hex(subscription.endpoint);

  await store.upsert({
    id,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    reminderTime,
    timezone,
    daysOfWeek,
    enabled,
  });

  return jsonResponse(env, { ok: true, subscriptionId: id });
}

async function handleDeleteSubscription(
  request: Request,
  env: PushRelayEnv,
  store: SubscriptionStore,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(env, { ok: false, error: 'Malformed JSON body' }, 400);
  }

  const endpoint =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).endpoint
      : undefined;

  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return jsonResponse(env, { ok: false, error: 'Missing endpoint' }, 400);
  }

  await store.deleteByEndpoint(endpoint.trim());
  return jsonResponse(env, { ok: true });
}

async function handleTestPush(
  request: Request,
  env: PushRelayEnv,
  fetchImpl: typeof fetch,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return jsonResponse(env, { ok: false, error: 'VAPID keys are not configured' }, 500);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(env, { ok: false, error: 'Malformed JSON body' }, 400);
  }

  if (!body || typeof body !== 'object') {
    return jsonResponse(env, { ok: false, error: 'Invalid request body' }, 400);
  }

  const record = body as Record<string, unknown>;
  const sub = record.subscription as Record<string, unknown> | undefined;
  if (!sub || typeof sub !== 'object') {
    return jsonResponse(env, { ok: false, error: 'Missing subscription' }, 400);
  }

  const endpoint = sub.endpoint;
  if (typeof endpoint !== 'string' || !isAllowedPushEndpoint(endpoint, env.EXTRA_PUSH_HOSTS)) {
    return jsonResponse(env, { ok: false, error: 'Unsupported or unsafe push endpoint' }, 400);
  }

  const keys = sub.keys as Record<string, unknown> | undefined;
  if (
    !keys ||
    typeof keys !== 'object' ||
    typeof keys.p256dh !== 'string' ||
    !keys.p256dh.trim() ||
    typeof keys.auth !== 'string' ||
    !keys.auth.trim()
  ) {
    return jsonResponse(env, { ok: false, error: 'Missing subscription keys' }, 400);
  }

  const rawDelay = typeof record.delayMs === 'number' ? record.delayMs : 5000;
  const scheduledDelayMs = Math.min(15000, Math.max(0, Math.round(rawDelay)));

  const subscription: PushSubscriptionInput = {
    endpoint,
    expirationTime:
      typeof sub.expirationTime === 'number' && Number.isFinite(sub.expirationTime)
        ? sub.expirationTime
        : null,
    keys: {
      p256dh: keys.p256dh.trim(),
      auth: keys.auth.trim(),
    },
  };

  const task = (async () => {
    try {
      if (scheduledDelayMs > 0) {
        await sleep(scheduledDelayMs);
      }
      const response = await sendWebPush(
        env,
        subscription,
        { type: 'test-push', ts: Date.now() },
        { ttl: 60, urgency: 'high' },
        fetchImpl,
      );
      if (!response.ok) {
        console.error('Test push failed:', response.status, await response.text());
      }
    } catch (err) {
      console.error('Error delivering test push:', err);
    }
  })();

  if (waitUntil) {
    waitUntil(task);
  } else {
    await task;
  }

  return jsonResponse(env, { ok: true, scheduledDelayMs }, 202);
}

async function handleDispatch(
  request: Request,
  env: PushRelayEnv,
  store: SubscriptionStore,
  fetchImpl: typeof fetch,
  nowFn: () => Date,
): Promise<Response> {
  const authorized = await verifyCronAuthorized(request, env);
  if (!authorized) {
    return jsonResponse(env, { ok: false, error: 'Unauthorized' }, 401);
  }

  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return jsonResponse(env, { ok: false, error: 'VAPID keys are not configured' }, 500);
  }

  const now = nowFn();
  const nowMs = now.getTime();
  const rows = await store.listEnabled();
  const dueQueue: Array<{ row: SubscriptionScheduleRow; localDate: string }> = [];

  for (const row of rows) {
    const check = isSubscriptionDueNow(row, now);
    if (check.due) {
      dueQueue.push({ row, localDate: check.localDate });
    }
  }

  let sent = 0;
  let deleted = 0;
  let failed = 0;

  const batchSize = 20;
  for (let i = 0; i < dueQueue.length; i += batchSize) {
    const batch = dueQueue.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ row, localDate }) => {
        const subscription: PushSubscriptionInput = {
          endpoint: row.endpoint,
          expirationTime: null,
          keys: {
            p256dh: row.p256dh,
            auth: row.auth,
          },
        };

        try {
          const response = await sendWebPush(
            env,
            subscription,
            { type: 'daily-reminder', ts: nowMs },
            { ttl: 14400, urgency: 'high' },
            fetchImpl,
          );

          if (response.status >= 200 && response.status < 300) {
            await store.markSent(row.id, localDate);
            sent += 1;
            return;
          }

          if (response.status === 404 || response.status === 410) {
            await store.deleteById(row.id);
            deleted += 1;
            return;
          }

          const removed = await store.recordFailure(row.id, (row.fail_count || 0) + 1);
          if (removed) {
            deleted += 1;
          } else {
            failed += 1;
          }
        } catch (err) {
          console.error(`Failed sending push for ${row.id}:`, err);
          const removed = await store.recordFailure(row.id, (row.fail_count || 0) + 1);
          if (removed) {
            deleted += 1;
          } else {
            failed += 1;
          }
        }
      }),
    );
  }

  return jsonResponse(env, {
    ok: true,
    checked: rows.length,
    due: dueQueue.length,
    sent,
    deleted,
    failed,
  });
}

export async function handlePushRelayRequest(
  request: Request,
  env: PushRelayEnv,
  options: PushRelayHandlerOptions = {},
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: getCorsHeaders(env),
    });
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const store =
    options.store ??
    new PostgrestSubscriptionStore(
      env.SUPABASE_URL,
      env.SUPABASE_SERVICE_ROLE_KEY,
      fetchImpl,
    );
  const nowFn = options.now ?? (() => new Date());

  const url = new URL(request.url);
  const path = extractSubPath(url.pathname);

  if (request.method === 'GET' && path === '/api/health') {
    return jsonResponse(env, {
      ok: true,
      service: 'rest-tracker-supabase-push-relay',
      timestamp: nowFn().getTime(),
    });
  }

  if (request.method === 'GET' && path === '/api/vapid-public-key') {
    if (!env.VAPID_PUBLIC_KEY) {
      return jsonResponse(env, { ok: false, error: 'VAPID public key is not configured' }, 500);
    }
    return jsonResponse(env, { publicKey: env.VAPID_PUBLIC_KEY });
  }

  if (request.method === 'POST' && path === '/api/subscriptions') {
    return handleUpsertSubscription(request, env, store);
  }

  if (request.method === 'DELETE' && path === '/api/subscriptions') {
    return handleDeleteSubscription(request, env, store);
  }

  if (request.method === 'POST' && path === '/api/test-push') {
    return handleTestPush(request, env, fetchImpl, options.waitUntil);
  }

  if (request.method === 'POST' && path === '/api/dispatch') {
    return handleDispatch(request, env, store, fetchImpl, nowFn);
  }

  return jsonResponse(env, { ok: false, error: 'Not found' }, 404);
}
