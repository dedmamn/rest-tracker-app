import { Settings } from '../types';
import { ALL_DAYS_OF_WEEK, NotificationDB } from './notificationDB';

export interface PushSyncResult {
    mode: 'web-push' | 'local-only';
    subscribed: boolean;
    synced: boolean;
    subscriptionId?: string;
    vapidPublicKey?: string;
    endpoint?: string;
    error?: string;
}

const DEFAULT_TIMEOUT_MS = 8000;

const normalizeBaseUrl = (rawUrl?: string | null): string | null => {
    if (!rawUrl) return null;
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    if (trimmed.length === 0) return null;

    try {
        const parsed = new URL(trimmed);
        if (
            parsed.hostname.toLowerCase().endsWith('.supabase.co') &&
            (parsed.pathname === '' || parsed.pathname === '/')
        ) {
            return `${parsed.origin}/functions/v1/push-relay`;
        }
    } catch (error) {
        // Оставляем исходное значение, если URL относительный или нестандартный
    }

    return trimmed;
};

const fetchWithTimeout = async (
    url: string,
    init: RequestInit = {},
    timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<Response> => {
    if (typeof AbortController === 'undefined') {
        return fetch(url, init);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...init,
            signal: controller.signal
        });
    } finally {
        clearTimeout(timer);
    }
};

export const getLocalTimezone = (): string => {
    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return tz || 'UTC';
    } catch (error) {
        return 'UTC';
    }
};

export const getPushRelayUrl = (settings?: Settings): string | null => {
    const fromSettings = normalizeBaseUrl(settings?.pushSettings?.pushRelayUrl);
    if (fromSettings) return fromSettings;
    return normalizeBaseUrl(process.env.REACT_APP_PUSH_RELAY_URL);
};

/**
 * Конвертирует base64url VAPID public key в Uint8Array (совместимо с ES5).
 */
export const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; i++) {
        outputArray[i] = rawData.charCodeAt(i);
    }

    return outputArray;
};

export const resolveVapidPublicKey = async (
    relayUrl: string,
    settings?: Settings
): Promise<string> => {
    const envRelayUrl = normalizeBaseUrl(process.env.REACT_APP_PUSH_RELAY_URL);
    const envVapidKey = process.env.REACT_APP_VAPID_PUBLIC_KEY?.trim();

    if (envVapidKey && (!envRelayUrl || envRelayUrl === relayUrl)) {
        return envVapidKey;
    }

    try {
        const response = await fetchWithTimeout(`${relayUrl}/api/vapid-public-key`, {
            method: 'GET',
            headers: { Accept: 'application/json' }
        });

        if (!response.ok) {
            throw new Error(`Push-сервер вернул HTTP ${response.status}`);
        }

        const data = await response.json();
        if (!data || typeof data.publicKey !== 'string' || !data.publicKey.trim()) {
            throw new Error('Push-сервер не вернул публичный VAPID-ключ');
        }

        return data.publicKey.trim();
    } catch (error) {
        const cachedKey = settings?.pushSettings?.vapidPublicKey?.trim();
        if (cachedKey) {
            return cachedKey;
        }
        throw error;
    }
};

export const getActiveServiceWorkerRegistration = async (
    timeoutMs: number = 5000
): Promise<ServiceWorkerRegistration | null> => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return null;
    }

    const basePath = process.env.PUBLIC_URL || '';
    const swUrl = `${basePath}/service-worker.js`;

    let registration = (await navigator.serviceWorker.getRegistration()) || null;
    if (!registration) {
        try {
            registration = await navigator.serviceWorker.register(swUrl);
        } catch (error) {
            console.warn('Не удалось зарегистрировать Service Worker:', error);
            return null;
        }
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        const readyRegistration = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<ServiceWorkerRegistration | null>((resolve) => {
                timer = setTimeout(() => resolve(registration), timeoutMs);
            })
        ]);
        return readyRegistration || registration;
    } catch (error) {
        return registration;
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
};

const serializePushSubscription = (
    subscription: PushSubscription
): { endpoint: string; expirationTime: number | null; keys: { p256dh: string; auth: string } } => {
    const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
    const endpoint = json?.endpoint || subscription.endpoint;
    const p256dh = json?.keys?.p256dh || '';
    const auth = json?.keys?.auth || '';

    if (!endpoint || !p256dh || !auth) {
        throw new Error('Браузер вернул неполные ключи PushSubscription');
    }

    return {
        endpoint,
        expirationTime: json?.expirationTime ?? subscription.expirationTime ?? null,
        keys: { p256dh, auth }
    };
};

export class PushRelayClient {
    static async subscribeAndSyncSchedule(settings: Settings): Promise<PushSyncResult> {
        const relayUrl = getPushRelayUrl(settings);
        if (!relayUrl) {
            await NotificationDB.savePushMeta(null);
            return {
                mode: 'local-only',
                subscribed: false,
                synced: false
            };
        }

        if (
            typeof window === 'undefined' ||
            typeof navigator === 'undefined' ||
            !('serviceWorker' in navigator) ||
            !('PushManager' in window)
        ) {
            return {
                mode: 'local-only',
                subscribed: false,
                synced: false,
                error: 'Push API не поддерживается в текущем браузере'
            };
        }

        if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
            return {
                mode: 'local-only',
                subscribed: false,
                synced: false,
                error: 'Разрешение на уведомления ещё не выдано'
            };
        }

        const registration = await getActiveServiceWorkerRegistration();
        if (!registration || !registration.pushManager) {
            return {
                mode: 'local-only',
                subscribed: false,
                synced: false,
                error: 'Service Worker не активен для подписки на Push'
            };
        }

        const vapidPublicKey = await resolveVapidPublicKey(relayUrl, settings);
        const keyBytes = urlBase64ToUint8Array(vapidPublicKey);

        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
            try {
                subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: keyBytes.buffer as ArrayBuffer
                });
            } catch (error: any) {
                const isKeyMismatch =
                    error?.name === 'InvalidStateError' ||
                    String(error?.message || '').indexOf('applicationServerKey') !== -1;

                if (!isKeyMismatch) {
                    throw error;
                }

                const staleSub = await registration.pushManager.getSubscription();
                if (staleSub) {
                    await staleSub.unsubscribe();
                }
                subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: keyBytes.buffer as ArrayBuffer
                });
            }
        }

        const serializedSub = serializePushSubscription(subscription);
        const reminderTime = settings.reminderTime || '09:00';
        const daysOfWeek =
            settings.reminderDays && settings.reminderDays.length > 0
                ? settings.reminderDays.slice()
                : ALL_DAYS_OF_WEEK.slice();
        const timezone = getLocalTimezone();

        const response = await fetchWithTimeout(`${relayUrl}/api/subscriptions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                subscription: serializedSub,
                reminderTime,
                timezone,
                daysOfWeek,
                enabled: Boolean(settings.notificationsEnabled)
            })
        });

        if (!response.ok) {
            const errText = await response.text().catch(() => '');
            throw new Error(
                `Не удалось синхронизировать расписание (HTTP ${response.status})${errText ? `: ${errText}` : ''}`
            );
        }

        const responseData = await response.json().catch(() => ({}));

        await NotificationDB.savePushMeta({
            relayUrl,
            vapidPublicKey,
            reminderTime,
            reminderDays: daysOfWeek,
            timezone,
            enabled: Boolean(settings.notificationsEnabled)
        });

        return {
            mode: 'web-push',
            subscribed: true,
            synced: true,
            subscriptionId: responseData?.subscriptionId,
            vapidPublicKey,
            endpoint: serializedSub.endpoint
        };
    }

    static async unsubscribeAndDeleteSchedule(settings?: Settings): Promise<void> {
        let subscription: PushSubscription | null = null;

        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            try {
                const registration = await navigator.serviceWorker.getRegistration();
                if (registration && registration.pushManager) {
                    subscription = await registration.pushManager.getSubscription();
                }
            } catch (error) {
                console.warn('Не удалось получить Push-подписку при отписке:', error);
            }
        }

        const storedMeta = await NotificationDB.getPushMeta();
        const relayUrl = getPushRelayUrl(settings) || storedMeta?.relayUrl || null;

        if (relayUrl && subscription) {
            try {
                await fetchWithTimeout(`${relayUrl}/api/subscriptions`, {
                    method: 'DELETE',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        endpoint: subscription.endpoint
                    })
                });
            } catch (error) {
                console.warn('Не удалось удалить подписку на Push-сервере:', error);
            }
        }

        if (subscription) {
            try {
                await subscription.unsubscribe();
            } catch (error) {
                console.warn('Ошибка локальной отписки от PushManager:', error);
            }
        }

        await NotificationDB.savePushMeta(null);
    }

    static async sendRemoteTestPush(settings: Settings, delayMs: number = 5000): Promise<void> {
        const relayUrl = getPushRelayUrl(settings);
        if (!relayUrl) {
            throw new Error('URL Push-сервера не настроен');
        }

        const registration = await getActiveServiceWorkerRegistration();
        if (!registration || !registration.pushManager) {
            throw new Error('Service Worker или PushManager недоступен');
        }

        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
            const syncResult = await this.subscribeAndSyncSchedule(settings);
            if (!syncResult.subscribed) {
                throw new Error(syncResult.error || 'Не удалось создать Push-подписку');
            }
            subscription = await registration.pushManager.getSubscription();
        }

        if (!subscription) {
            throw new Error('Push-подписка не найдена');
        }

        const serializedSub = serializePushSubscription(subscription);
        const response = await fetchWithTimeout(`${relayUrl}/api/test-push`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                subscription: serializedSub,
                delayMs
            })
        });

        if (!response.ok) {
            const errText = await response.text().catch(() => '');
            throw new Error(
                `Ошибка запуска фонового теста (HTTP ${response.status})${errText ? `: ${errText}` : ''}`
            );
        }
    }
}
