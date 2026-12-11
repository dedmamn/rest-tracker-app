export interface SubscriptionScheduleRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  reminder_time: string;
  timezone: string;
  days_of_week: number[] | string;
  enabled: boolean | number;
  last_sent_local_date: string | null;
  fail_count: number;
}

export interface PushSubscriptionInput {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface ValidatedSubscriptionPayload {
  subscription: PushSubscriptionInput;
  reminderTime: string;
  timezone: string;
  daysOfWeek: number[];
  enabled: boolean;
}

const DEFAULT_ALLOWED_PUSH_ROOTS = [
  'push.apple.com',
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.samsungosp.com',
];

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const REMINDER_TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Извлекает относительный маршрут API независимо от префикса Edge Function в Supabase.
 */
export function extractSubPath(pathname: string): string {
  const withoutFunctionPrefix = pathname
    .replace(/^\/functions\/v1\/push-relay(?=\/|$)/, '')
    .replace(/^\/push-relay(?=\/|$)/, '');

  const normalized = withoutFunctionPrefix.replace(/\/+$/, '');
  return normalized || '/';
}

export function isAllowedPushEndpoint(endpoint: string, extraPushHosts?: string): boolean {
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return false;
  }

  const allowedRoots = [...DEFAULT_ALLOWED_PUSH_ROOTS];
  if (typeof extraPushHosts === 'string' && extraPushHosts.trim()) {
    for (const part of extraPushHosts.split(',')) {
      const normalized = part.trim().toLowerCase();
      if (normalized) {
        allowedRoots.push(normalized);
      }
    }
  }

  return allowedRoots.some(
    (root) => hostname === root || hostname.endsWith(`.${root}`),
  );
}

export function isValidReminderTime(time: string): boolean {
  return typeof time === 'string' && REMINDER_TIME_RE.test(time);
}

export function isValidTimezone(timezone: string): boolean {
  if (typeof timezone !== 'string' || !timezone.trim()) {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeDaysOfWeek(days: unknown): number[] | null {
  if (!Array.isArray(days) || days.length === 0) {
    return null;
  }

  const unique = new Set<number>();
  for (const item of days) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6) {
      unique.add(item);
    }
  }

  if (unique.size === 0) {
    return null;
  }

  return Array.from(unique).sort((a, b) => a - b);
}

export function validateSubscriptionPayload(
  body: unknown,
  extraPushHosts?: string,
): { ok: true; data: ValidatedSubscriptionPayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid JSON body' };
  }

  const record = body as Record<string, unknown>;
  const sub = record.subscription as Record<string, unknown> | undefined;
  if (!sub || typeof sub !== 'object') {
    return { ok: false, error: 'Missing subscription object' };
  }

  const endpoint = sub.endpoint;
  if (typeof endpoint !== 'string' || !isAllowedPushEndpoint(endpoint, extraPushHosts)) {
    return { ok: false, error: 'Unsupported or unsafe push endpoint' };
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
    return { ok: false, error: 'Missing subscription keys (p256dh, auth)' };
  }

  const reminderTime = record.reminderTime;
  if (typeof reminderTime !== 'string' || !isValidReminderTime(reminderTime)) {
    return { ok: false, error: 'Invalid reminderTime (expected HH:MM)' };
  }

  const timezone = typeof record.timezone === 'string' ? record.timezone.trim() : '';
  if (!isValidTimezone(timezone)) {
    return { ok: false, error: 'Invalid IANA timezone' };
  }

  const daysOfWeek =
    record.daysOfWeek === undefined
      ? [0, 1, 2, 3, 4, 5, 6]
      : normalizeDaysOfWeek(record.daysOfWeek);

  if (!daysOfWeek) {
    return { ok: false, error: 'Invalid daysOfWeek array' };
  }

  const enabled = record.enabled === undefined ? true : Boolean(record.enabled);
  const expirationTime =
    typeof sub.expirationTime === 'number' && Number.isFinite(sub.expirationTime)
      ? sub.expirationTime
      : null;

  return {
    ok: true,
    data: {
      subscription: {
        endpoint,
        expirationTime,
        keys: {
          p256dh: keys.p256dh.trim(),
          auth: keys.auth.trim(),
        },
      },
      reminderTime,
      timezone,
      daysOfWeek,
      enabled,
    },
  };
}

export function getLocalPartsInTimezone(
  now: Date,
  timezone: string,
): { localDate: string; minutesOfDay: number; dayOfWeek: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const dayOfWeek = WEEKDAY_TO_INDEX[map.weekday] ?? now.getUTCDay();
  const localDate = `${map.year}-${map.month}-${map.day}`;

  return {
    localDate,
    minutesOfDay: hour * 60 + minute,
    dayOfWeek,
  };
}

export function isSubscriptionDueNow(
  row: SubscriptionScheduleRow,
  now: Date = new Date(),
): { due: boolean; localDate: string } {
  const isEnabled = row.enabled === true || row.enabled === 1;
  if (!isEnabled) {
    return { due: false, localDate: '' };
  }

  if (!isValidTimezone(row.timezone) || !isValidReminderTime(row.reminder_time)) {
    return { due: false, localDate: '' };
  }

  const { localDate, minutesOfDay, dayOfWeek } = getLocalPartsInTimezone(now, row.timezone);

  if (row.last_sent_local_date === localDate) {
    return { due: false, localDate };
  }

  let allowedDays: unknown;
  if (Array.isArray(row.days_of_week)) {
    allowedDays = row.days_of_week;
  } else if (typeof row.days_of_week === 'string') {
    try {
      allowedDays = JSON.parse(row.days_of_week);
    } catch {
      return { due: false, localDate };
    }
  } else {
    return { due: false, localDate };
  }

  if (!Array.isArray(allowedDays) || !allowedDays.includes(dayOfWeek)) {
    return { due: false, localDate };
  }

  const [targetHours, targetMinutes] = row.reminder_time.split(':').map(Number);
  const scheduledMinutes = targetHours * 60 + targetMinutes;
  const due = minutesOfDay >= scheduledMinutes && minutesOfDay <= scheduledMinutes + 15;

  return { due, localDate };
}
