import { Activity, ActivityType, Settings } from '../../types';
import {
    ALL_DAYS_OF_WEEK,
    NotificationDB,
    SnapshotActivity,
    buildReminderPayload,
    formatLocalDateKey,
    pickReminderActivity
} from '../notificationDB';
import { CalendarReminderExporter } from '../calendarExport';
import { PushRelayClient, getPushRelayUrl, urlBase64ToUint8Array } from '../pushRelayClient';
import { NotificationManager } from '../helpers';

declare const describe: (name: string, fn: () => void) => void;
declare const test: (name: string, fn: () => void | Promise<void>) => void;
declare const beforeEach: (fn: () => void | Promise<void>) => void;
declare const afterEach: (fn: () => void | Promise<void>) => void;
declare const expect: (actual: any) => any;
declare const jest: { fn: (impl?: (...args: any[]) => any) => any };

const createSettings = (overrides: Partial<Settings> = {}): Settings => ({
    notificationsEnabled: true,
    theme: 'light',
    defaultActivityDuration: 30,
    reminderTime: '09:00',
    reminderDays: ALL_DAYS_OF_WEEK.slice(),
    testSettings: {
        hasCompletedFirstTest: false,
        showTestReminderPopup: false,
        testHistory: []
    },
    ...overrides
});

describe('PWA Notification Delivery System', () => {
    const originalFetch = global.fetch;
    const originalNotification = (window as any).Notification;
    const originalPushManager = (window as any).PushManager;
    const originalServiceWorker = navigator.serviceWorker;

    beforeEach(async () => {
        localStorage.clear();
        await NotificationDB.clear();
        NotificationManager.clearScheduled();
    });

    afterEach(async () => {
        NotificationManager.clearScheduled();
        await NotificationDB.clear();
        global.fetch = originalFetch;

        if (originalNotification === undefined) {
            delete (window as any).Notification;
        } else {
            Object.defineProperty(window, 'Notification', {
                configurable: true,
                writable: true,
                value: originalNotification
            });
        }

        if (originalPushManager === undefined) {
            delete (window as any).PushManager;
        } else {
            Object.defineProperty(window, 'PushManager', {
                configurable: true,
                writable: true,
                value: originalPushManager
            });
        }

        Object.defineProperty(navigator, 'serviceWorker', {
            configurable: true,
            writable: true,
            value: originalServiceWorker
        });
    });

    describe('notificationDB helpers', () => {
        test('formatLocalDateKey uses local calendar date without UTC shift', () => {
            const localEarlyMorning = new Date(2026, 11, 12, 0, 15, 0);
            expect(formatLocalDateKey(localEarlyMorning)).toBe('2026-12-12');
        });

        test('pickReminderActivity skips completed today and expired activities, prioritizes dueToday', () => {
            // 2026-12-12 is Saturday (getDay() === 6)
            const now = new Date(2026, 11, 12, 9, 5, 0);
            const activities: SnapshotActivity[] = [
                {
                    id: 'completed-daily',
                    name: 'Утренняя зарядка',
                    type: ActivityType.PHYSICAL,
                    duration: 15,
                    isActive: true,
                    createdAtISO: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
                    completedDatesISO: [new Date(2026, 11, 12, 8, 0, 0).toISOString()],
                    recurrence: { frequency: 'daily', interval: 1 }
                },
                {
                    id: 'expired',
                    name: 'Истёкшая активность',
                    type: ActivityType.MENTAL,
                    isActive: true,
                    createdAtISO: new Date(2026, 10, 1, 9, 0, 0).toISOString(),
                    completedDatesISO: [],
                    recurrence: {
                        frequency: 'daily',
                        interval: 1,
                        endDateISO: new Date(2026, 11, 10, 23, 59, 59).toISOString()
                    }
                },
                {
                    id: 'other-weekday',
                    name: 'Прогулка по понедельникам',
                    type: ActivityType.OUTDOOR,
                    isActive: true,
                    createdAtISO: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
                    completedDatesISO: [],
                    recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1] }
                },
                {
                    id: 'due-saturday',
                    name: 'Медитация в субботу',
                    type: ActivityType.SPIRITUAL,
                    duration: 20,
                    isActive: true,
                    createdAtISO: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
                    completedDatesISO: [],
                    recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [6] }
                }
            ];

            const result = pickReminderActivity(activities, now);
            expect(result.chosen?.id).toBe('due-saturday');
            expect(result.dueCount).toBe(1);
            expect(result.allCompletedToday).toBe(false);

            const payload = buildReminderPayload(
                {
                    updatedAt: now.getTime(),
                    notificationsEnabled: true,
                    reminderTime: '09:00',
                    reminderDays: ALL_DAYS_OF_WEEK,
                    activities
                },
                now
            );
            expect(payload.title).toBe('Время отдыха! 🌿');
            expect(payload.body).toContain('Медитация в субботу');
            expect(payload.body).toContain('20 мин');
        });

        test('buildReminderPayload celebrates when all active activities are completed today', () => {
            const now = new Date(2026, 11, 12, 18, 0, 0);
            const payload = buildReminderPayload(
                {
                    updatedAt: now.getTime(),
                    notificationsEnabled: true,
                    reminderTime: '09:00',
                    reminderDays: ALL_DAYS_OF_WEEK,
                    activities: [
                        {
                            id: 'done-1',
                            name: 'Чтение',
                            type: ActivityType.MENTAL,
                            isActive: true,
                            createdAtISO: new Date(2026, 11, 1).toISOString(),
                            completedDatesISO: [new Date(2026, 11, 12, 10, 0, 0).toISOString()],
                            recurrence: { frequency: 'daily', interval: 1 }
                        }
                    ]
                },
                now
            );

            expect(payload.title).toBe('Отличный ритм отдыха! ✨');
            expect(payload.activityId).toBeNull();
        });
    });

    describe('CalendarReminderExporter', () => {
        test('generates valid ICS with VALARM and daily or weekly RRULE', () => {
            const now = new Date(2026, 11, 12, 8, 0, 0);
            const activities: Activity[] = [
                {
                    id: 'a1',
                    type: ActivityType.OUTDOOR,
                    name: 'Прогулка в парке',
                    createdAt: now,
                    completedDates: [],
                    isActive: true
                }
            ];

            const dailyIcs = CalendarReminderExporter.generateICS(
                createSettings({ reminderTime: '09:30', reminderDays: ALL_DAYS_OF_WEEK }),
                activities,
                now
            );

            expect(dailyIcs).toContain('BEGIN:VCALENDAR');
            expect(dailyIcs).toContain('BEGIN:VEVENT');
            expect(dailyIcs).toContain('BEGIN:VALARM');
            expect(dailyIcs).toContain('TRIGGER:-PT0M');
            expect(dailyIcs).toContain('ACTION:DISPLAY');
            expect(dailyIcs).toContain('DTSTART:20261212T093000');
            expect(dailyIcs).toContain('RRULE:FREQ=DAILY');
            expect(dailyIcs).toContain('URL:https://rest.vsoznanie.ru/');
            expect(dailyIcs).toContain('Прогулка в парке');

            const weeklyIcs = CalendarReminderExporter.generateICS(
                createSettings({ reminderTime: '20:15', reminderDays: [1, 3, 5] }),
                activities,
                now
            );
            expect(weeklyIcs).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
        });
    });

    describe('PushRelayClient', () => {
        test('urlBase64ToUint8Array decodes base64url bytes accurately', () => {
            const bytes = urlBase64ToUint8Array('AQID_w');
            expect(Array.from(bytes)).toEqual([1, 2, 3, 255]);
        });

        test('getPushRelayUrl expands root Supabase project URL without duplicating function path', () => {
            expect(
                getPushRelayUrl(
                    createSettings({
                        pushSettings: { pushRelayUrl: 'https://demo-project.supabase.co/' }
                    })
                )
            ).toBe('https://demo-project.supabase.co/functions/v1/push-relay');

            expect(
                getPushRelayUrl(
                    createSettings({
                        pushSettings: {
                            pushRelayUrl: 'https://demo-project.supabase.co/functions/v1/push-relay/'
                        }
                    })
                )
            ).toBe('https://demo-project.supabase.co/functions/v1/push-relay');
        });

        test('subscribeAndSyncSchedule sends strictly anonymized payload without user activities', async () => {
            const fakePublicKey = Buffer.from(new Uint8Array(65).fill(4)).toString('base64url');
            const fakeSubscription = {
                endpoint: 'https://fcm.googleapis.com/fcm/send/anon-device-token',
                expirationTime: null,
                toJSON: () => ({
                    endpoint: 'https://fcm.googleapis.com/fcm/send/anon-device-token',
                    expirationTime: null,
                    keys: {
                        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
                        auth: 'tBHItJI5svbpez7KI4CCXg'
                    }
                })
            };

            const mockRegistration = {
                pushManager: {
                    getSubscription: jest.fn().mockResolvedValue(fakeSubscription),
                    subscribe: jest.fn()
                }
            };

            Object.defineProperty(window, 'Notification', {
                configurable: true,
                writable: true,
                value: { permission: 'granted' }
            });
            Object.defineProperty(window, 'PushManager', {
                configurable: true,
                writable: true,
                value: function PushManager() {}
            });
            Object.defineProperty(navigator, 'serviceWorker', {
                configurable: true,
                writable: true,
                value: {
                    getRegistration: jest.fn().mockResolvedValue(mockRegistration),
                    ready: Promise.resolve(mockRegistration)
                }
            });

            const fetchMock = jest.fn().mockImplementation(async (url: string) => {
                if (url.endsWith('/api/vapid-public-key')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ publicKey: fakePublicKey })
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ ok: true, subscriptionId: 'sub-123' })
                };
            });
            global.fetch = fetchMock as any;

            // Populate NotificationDB with private activity data to verify it is NEVER sent
            const settings = createSettings({
                reminderTime: '10:30',
                reminderDays: [1, 2, 3],
                pushSettings: {
                    pushRelayUrl: 'https://demo-project.supabase.co'
                }
            });
            await NotificationDB.syncSnapshot(
                [
                    {
                        id: 'secret-id',
                        type: ActivityType.EMOTIONAL,
                        name: 'Очень личная запись пользователя',
                        createdAt: new Date(),
                        completedDates: [],
                        isActive: true
                    }
                ],
                settings
            );

            const result = await PushRelayClient.subscribeAndSyncSchedule(settings);
            expect(result.subscribed).toBe(true);
            expect(result.synced).toBe(true);
            expect(result.subscriptionId).toBe('sub-123');

            const postCall = fetchMock.mock.calls.find((call: any[]) =>
                String(call[0]).endsWith('/api/subscriptions')
            );
            expect(postCall).toBeDefined();
            expect(String(postCall![0])).toBe(
                'https://demo-project.supabase.co/functions/v1/push-relay/api/subscriptions'
            );

            const sentBodyString = String(postCall![1].body);
            const sentBody = JSON.parse(sentBodyString);
            expect(Object.keys(sentBody).sort()).toEqual([
                'daysOfWeek',
                'enabled',
                'reminderTime',
                'subscription',
                'timezone'
            ]);
            expect(sentBodyString).not.toContain('Очень личная запись');
            expect(sentBodyString).not.toContain('activities');
            expect(sentBodyString).not.toContain('testHistory');
        });
    });

    describe('NotificationManager', () => {
        test('uses ServiceWorkerRegistration.showNotification and deduplicates daily delivery', async () => {
            const showNotificationMock = jest.fn().mockResolvedValue(undefined);
            const mockRegistration = {
                showNotification: showNotificationMock
            };

            Object.defineProperty(window, 'Notification', {
                configurable: true,
                writable: true,
                value: {
                    permission: 'granted',
                    requestPermission: jest.fn().mockResolvedValue('granted')
                }
            });
            Object.defineProperty(navigator, 'serviceWorker', {
                configurable: true,
                writable: true,
                value: {
                    getRegistration: jest.fn().mockResolvedValue(mockRegistration),
                    ready: Promise.resolve(mockRegistration)
                }
            });

            const settings = createSettings({ reminderTime: '09:00' });
            await NotificationDB.syncSnapshot(
                [
                    {
                        id: 'act-1',
                        type: ActivityType.PHYSICAL,
                        name: 'Йога',
                        duration: 15,
                        createdAt: new Date(2026, 11, 1),
                        completedDates: [],
                        isActive: true,
                        recurrence: { frequency: 'daily', interval: 1 }
                    }
                ],
                settings
            );

            const firstSent = await NotificationManager.sendDailyReminder('foreground-timer');
            expect(firstSent).toBe(true);
            expect(showNotificationMock).toHaveBeenCalledTimes(1);
            expect(showNotificationMock.mock.calls[0][1].body).toContain('Йога');

            // Повторная отправка в тот же локальный день должна быть подавлена
            const secondSent = await NotificationManager.sendDailyReminder('foreground-timer');
            expect(secondSent).toBe(false);
            expect(showNotificationMock).toHaveBeenCalledTimes(1);
        });

        test('checkMissedReminder delivers catch-up notification only when missed and not completed today', async () => {
            const showNotificationMock = jest.fn().mockResolvedValue(undefined);
            const mockRegistration = { showNotification: showNotificationMock };

            Object.defineProperty(window, 'Notification', {
                configurable: true,
                writable: true,
                value: { permission: 'granted' }
            });
            Object.defineProperty(navigator, 'serviceWorker', {
                configurable: true,
                writable: true,
                value: {
                    getRegistration: jest.fn().mockResolvedValue(mockRegistration),
                    ready: Promise.resolve(mockRegistration)
                }
            });

            const settings = createSettings({
                reminderTime: '09:00',
                reminderDays: ALL_DAYS_OF_WEEK
            });
            const lateMorning = new Date(2026, 11, 12, 11, 30, 0);

            const delivered = await NotificationManager.checkMissedReminder(settings, lateMorning);
            expect(delivered).toBe(true);
            expect(showNotificationMock).toHaveBeenCalledTimes(1);

            // Второй вызов в тот же день не должен дублировать
            const duplicate = await NotificationManager.checkMissedReminder(settings, lateMorning);
            expect(duplicate).toBe(false);
            expect(showNotificationMock).toHaveBeenCalledTimes(1);
        });
    });
});
