import { Activity, ActivityType, Settings } from '../types';

export const NOTIFICATION_DB_NAME = 'rest-tracker-notifications-db';
export const NOTIFICATION_DB_VERSION = 1;
export const NOTIFICATION_STORE_NAME = 'state';

const SNAPSHOT_KEY = 'snapshot';
const DELIVERY_LOG_KEY = 'deliveryLog';
const PUSH_META_KEY = 'pushMeta';

export const ALL_DAYS_OF_WEEK = [0, 1, 2, 3, 4, 5, 6];

export interface SnapshotRecurrence {
    frequency: 'daily' | 'weekly' | 'monthly';
    interval: number;
    daysOfWeek?: number[];
    endDateISO?: string;
}

export interface SnapshotActivity {
    id: string;
    name: string;
    type: ActivityType;
    duration?: number;
    isActive: boolean;
    createdAtISO: string;
    completedDatesISO: string[];
    recurrence?: SnapshotRecurrence;
}

export interface NotificationSnapshot {
    updatedAt: number;
    notificationsEnabled: boolean;
    reminderTime?: string;
    reminderDays: number[];
    activities: SnapshotActivity[];
}

export type NotificationDeliverySource = 'web-push' | 'foreground-timer' | 'catch-up' | 'test';

export interface NotificationDeliveryLog {
    lastDeliveredDate: string;
    lastDeliveredAt: number;
    lastSource: NotificationDeliverySource;
    lastActivityId?: string | null;
}

export interface PushMetaRecord {
    relayUrl: string;
    vapidPublicKey: string;
    reminderTime: string;
    reminderDays: number[];
    timezone: string;
    enabled: boolean;
}

export interface PickedReminderResult {
    chosen: SnapshotActivity | null;
    dueCount: number;
    allCompletedToday: boolean;
    totalActive: number;
}

export interface ReminderPayload {
    title: string;
    body: string;
    activityId: string | null;
}

const memoryFallbackStore: Record<string, any> = {};

const pad2 = (value: number): string => {
    return value < 10 ? `0${value}` : String(value);
};

const toValidISO = (value: Date | string | undefined): string | undefined => {
    if (!value) return undefined;
    const date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return undefined;
    return date.toISOString();
};

/**
 * Возвращает локальную дату в формате YYYY-MM-DD без смещения в UTC.
 */
export const formatLocalDateKey = (date: Date = new Date()): string => {
    const year = date.getFullYear();
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    return `${year}-${month}-${day}`;
};

export const serializeActivitiesForSnapshot = (activities: Activity[]): SnapshotActivity[] => {
    return activities.map((activity) => {
        const completedDatesISO: string[] = [];
        if (Array.isArray(activity.completedDates)) {
            for (let i = 0; i < activity.completedDates.length; i++) {
                const iso = toValidISO(activity.completedDates[i]);
                if (iso) {
                    completedDatesISO.push(iso);
                }
            }
        }

        const snapshotActivity: SnapshotActivity = {
            id: activity.id,
            name: activity.name,
            type: activity.type,
            duration: activity.duration,
            isActive: Boolean(activity.isActive),
            createdAtISO: toValidISO(activity.createdAt) || new Date().toISOString(),
            completedDatesISO
        };

        if (activity.recurrence) {
            snapshotActivity.recurrence = {
                frequency: activity.recurrence.frequency,
                interval: activity.recurrence.interval || 1,
                daysOfWeek: activity.recurrence.daysOfWeek
                    ? activity.recurrence.daysOfWeek.slice()
                    : undefined,
                endDateISO: toValidISO(activity.recurrence.endDate)
            };
        }

        return snapshotActivity;
    });
};

const isActivityCompletedOnDate = (activity: SnapshotActivity, dateKey: string): boolean => {
    if (!Array.isArray(activity.completedDatesISO)) return false;
    for (let i = 0; i < activity.completedDatesISO.length; i++) {
        const parsed = new Date(activity.completedDatesISO[i]);
        if (!isNaN(parsed.getTime()) && formatLocalDateKey(parsed) === dateKey) {
            return true;
        }
    }
    return false;
};

const isActivityDueToday = (activity: SnapshotActivity, now: Date, startOfToday: Date): boolean => {
    const rec = activity.recurrence;
    if (!rec) return false;

    const interval = rec.interval && rec.interval >= 1 ? rec.interval : 1;

    if (rec.frequency === 'daily') {
        if (interval === 1) return true;
        const created = new Date(activity.createdAtISO);
        if (isNaN(created.getTime())) return true;
        const startOfCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate());
        const diffDays = Math.round(
            (startOfToday.getTime() - startOfCreated.getTime()) / (24 * 60 * 60 * 1000)
        );
        return diffDays >= 0 && diffDays % interval === 0;
    }

    if (rec.frequency === 'weekly') {
        const days = rec.daysOfWeek;
        if (!days || days.length === 0) return true;
        return days.indexOf(now.getDay()) !== -1;
    }

    if (rec.frequency === 'monthly') {
        const created = new Date(activity.createdAtISO);
        if (!isNaN(created.getTime())) {
            return created.getDate() === now.getDate();
        }
        return now.getDate() === 1;
    }

    return false;
};

/**
 * Выбирает наиболее подходящую на сегодня невыполненную активность отдыха.
 */
export const pickReminderActivity = (
    activities: SnapshotActivity[],
    now: Date = new Date()
): PickedReminderResult => {
    const todayKey = formatLocalDateKey(now);
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const activeNotExpired: SnapshotActivity[] = [];
    for (let i = 0; i < activities.length; i++) {
        const activity = activities[i];
        if (!activity || !activity.isActive) continue;

        if (activity.recurrence && activity.recurrence.endDateISO) {
            const endDate = new Date(activity.recurrence.endDateISO);
            if (!isNaN(endDate.getTime()) && endDate < startOfToday) {
                continue;
            }
        }
        activeNotExpired.push(activity);
    }

    const dueToday: SnapshotActivity[] = [];
    const otherActive: SnapshotActivity[] = [];

    for (let i = 0; i < activeNotExpired.length; i++) {
        const activity = activeNotExpired[i];
        if (isActivityCompletedOnDate(activity, todayKey)) {
            continue;
        }
        if (isActivityDueToday(activity, now, startOfToday)) {
            dueToday.push(activity);
        } else {
            otherActive.push(activity);
        }
    }

    const pool = dueToday.length > 0 ? dueToday : otherActive;
    const daySeed = now.getFullYear() * 366 + now.getMonth() * 31 + now.getDate();
    const chosen = pool.length > 0 ? pool[daySeed % pool.length] : null;

    return {
        chosen,
        dueCount: dueToday.length,
        allCompletedToday: activeNotExpired.length > 0 && dueToday.length === 0 && otherActive.length === 0,
        totalActive: activeNotExpired.length
    };
};

/**
 * Собирает заголовок и текст локального уведомления из снимка состояния.
 */
export const buildReminderPayload = (
    snapshot: NotificationSnapshot | null,
    now: Date = new Date()
): ReminderPayload => {
    if (!snapshot) {
        return {
            title: 'Время отдыха! 🌿',
            body: 'Не забудьте запланировать короткую паузу для отдыха сегодня',
            activityId: null
        };
    }

    const picked = pickReminderActivity(snapshot.activities || [], now);

    if (picked.chosen) {
        const durationPart = picked.chosen.duration ? ` (${picked.chosen.duration} мин)` : '';
        const extraDuePart = picked.dueCount > 1 ? ` • Ещё на сегодня: ${picked.dueCount - 1}` : '';
        return {
            title: 'Время отдыха! 🌿',
            body: `Рекомендуемая активность: «${picked.chosen.name}»${durationPart}${extraDuePart}`,
            activityId: picked.chosen.id
        };
    }

    if (picked.allCompletedToday && picked.totalActive > 0) {
        return {
            title: 'Отличный ритм отдыха! ✨',
            body: 'Все запланированные активности на сегодня выполнены — сделайте приятную паузу.',
            activityId: null
        };
    }

    return {
        title: 'Время отдыха! 🌿',
        body: 'Не забудьте запланировать короткую паузу для отдыха сегодня',
        activityId: null
    };
};

const openDatabase = (): Promise<IDBDatabase> => {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB is unavailable'));
            return;
        }

        const request = indexedDB.open(NOTIFICATION_DB_NAME, NOTIFICATION_DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(NOTIFICATION_STORE_NAME)) {
                db.createObjectStore(NOTIFICATION_STORE_NAME);
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
    });
};

const readValue = async <T>(key: string): Promise<T | null> => {
    if (typeof indexedDB === 'undefined') {
        return key in memoryFallbackStore ? (memoryFallbackStore[key] as T) : null;
    }

    try {
        const db = await openDatabase();
        return await new Promise<T | null>((resolve, reject) => {
            const tx = db.transaction(NOTIFICATION_STORE_NAME, 'readonly');
            const store = tx.objectStore(NOTIFICATION_STORE_NAME);
            const request = store.get(key);

            request.onsuccess = () => {
                resolve(request.result !== undefined ? (request.result as T) : null);
            };
            request.onerror = () => reject(request.error || new Error('IndexedDB read error'));
            tx.oncomplete = () => db.close();
        });
    } catch (error) {
        return key in memoryFallbackStore ? (memoryFallbackStore[key] as T) : null;
    }
};

const writeValue = async (key: string, value: any): Promise<void> => {
    memoryFallbackStore[key] = value;
    if (typeof indexedDB === 'undefined') {
        return;
    }

    try {
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(NOTIFICATION_STORE_NAME, 'readwrite');
            const store = tx.objectStore(NOTIFICATION_STORE_NAME);
            store.put(value, key);

            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                reject(tx.error || new Error('IndexedDB write error'));
            };
        });
    } catch (error) {
        // Если IndexedDB недоступна (например, приватный режим), остается memoryFallbackStore
        console.warn('Не удалось записать в IndexedDB:', error);
    }
};

const deleteValue = async (key: string): Promise<void> => {
    delete memoryFallbackStore[key];
    if (typeof indexedDB === 'undefined') {
        return;
    }

    try {
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(NOTIFICATION_STORE_NAME, 'readwrite');
            const store = tx.objectStore(NOTIFICATION_STORE_NAME);
            store.delete(key);

            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                reject(tx.error || new Error('IndexedDB delete error'));
            };
        });
    } catch (error) {
        console.warn('Не удалось удалить ключ из IndexedDB:', error);
    }
};

export class NotificationDB {
    static async syncSnapshot(activities: Activity[], settings: Settings): Promise<void> {
        const reminderDays =
            settings.reminderDays && settings.reminderDays.length > 0
                ? settings.reminderDays.slice()
                : ALL_DAYS_OF_WEEK.slice();

        const snapshot: NotificationSnapshot = {
            updatedAt: Date.now(),
            notificationsEnabled: Boolean(settings.notificationsEnabled),
            reminderTime: settings.reminderTime,
            reminderDays,
            activities: serializeActivitiesForSnapshot(activities)
        };

        await writeValue(SNAPSHOT_KEY, snapshot);
    }

    static async getSnapshot(): Promise<NotificationSnapshot | null> {
        return readValue<NotificationSnapshot>(SNAPSHOT_KEY);
    }

    static async getDeliveryLog(): Promise<NotificationDeliveryLog | null> {
        return readValue<NotificationDeliveryLog>(DELIVERY_LOG_KEY);
    }

    static async markDelivered(
        source: NotificationDeliverySource,
        activityId: string | null = null,
        now: Date = new Date()
    ): Promise<void> {
        const log: NotificationDeliveryLog = {
            lastDeliveredDate: formatLocalDateKey(now),
            lastDeliveredAt: now.getTime(),
            lastSource: source,
            lastActivityId: activityId
        };
        await writeValue(DELIVERY_LOG_KEY, log);
    }

    static async savePushMeta(meta: PushMetaRecord | null): Promise<void> {
        if (!meta) {
            await deleteValue(PUSH_META_KEY);
            return;
        }
        await writeValue(PUSH_META_KEY, meta);
    }

    static async getPushMeta(): Promise<PushMetaRecord | null> {
        return readValue<PushMetaRecord>(PUSH_META_KEY);
    }

    static async clear(): Promise<void> {
        const keys = Object.keys(memoryFallbackStore);
        for (let i = 0; i < keys.length; i++) {
            delete memoryFallbackStore[keys[i]];
        }

        if (typeof indexedDB === 'undefined') {
            return;
        }

        try {
            const db = await openDatabase();
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(NOTIFICATION_STORE_NAME, 'readwrite');
                const store = tx.objectStore(NOTIFICATION_STORE_NAME);
                store.clear();

                tx.oncomplete = () => {
                    db.close();
                    resolve();
                };
                tx.onerror = () => {
                    db.close();
                    reject(tx.error || new Error('IndexedDB clear error'));
                };
            });
        } catch (error) {
            console.warn('Не удалось очистить IndexedDB:', error);
        }
    }
}
