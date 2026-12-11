// Утилиты для работы с активностями, уведомлениями и PWA
import { Activity, ActivityType, NotificationCapabilities, Settings } from '../types';
import { PREDEFINED_ACTIVITIES } from '../data/predefinedActivities';
import {
    ALL_DAYS_OF_WEEK,
    NotificationDB,
    NotificationDeliverySource,
    buildReminderPayload,
    formatLocalDateKey,
    serializeActivitiesForSnapshot
} from './notificationDB';
import { StorageManager } from './storage';
import { getActiveServiceWorkerRegistration } from './pushRelayClient';

export const formatDate = (date: Date): string => {
    return date.toLocaleDateString('ru-RU', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
};

export const validateActivityInput = (name: string, description: string): boolean => {
    return name.trim().length > 0 && description.trim().length > 0;
};

export const toggleActivityCompletionToday = (
    activities: Activity[],
    activityId: string,
    today: Date = new Date()
): Activity[] => {
    const todayStr = today.toDateString();

    return activities.map(activity => {
        if (activity.id !== activityId) return activity;

        const isCompletedToday = activity.completedDates.some(date => {
            return new Date(date).toDateString() === todayStr;
        });

        if (isCompletedToday) {
            return {
                ...activity,
                completedDates: activity.completedDates.filter(date => {
                    return new Date(date).toDateString() !== todayStr;
                })
            };
        }

        return {
            ...activity,
            completedDates: [...activity.completedDates, today]
        };
    });
};

const startOfDay = (date: Date): Date => {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
};

export const isActivityScheduledForDate = (
    activity: Activity,
    targetDate: Date = new Date()
): boolean => {
    if (!activity.isActive || !activity.recurrence) return false;

    const target = startOfDay(targetDate);
    const created = startOfDay(new Date(activity.createdAt));
    const { frequency, interval = 1, daysOfWeek, endDate } = activity.recurrence;
    const safeInterval = Math.max(1, interval);

    if (endDate) {
        const end = startOfDay(new Date(endDate));
        if (target > end) return false;
    }

    if (frequency === 'daily') {
        const diffDays = Math.floor((target.getTime() - created.getTime()) / (1000 * 60 * 60 * 24));
        return diffDays >= 0 ? diffDays % safeInterval === 0 : true;
    }

    if (frequency === 'weekly') {
        const targetDay = target.getDay();
        const matchesDay = daysOfWeek && daysOfWeek.length > 0
            ? daysOfWeek.includes(targetDay)
            : targetDay === created.getDay();

        if (!matchesDay) return false;

        if (safeInterval === 1) return true;

        const targetWeekStart = startOfDay(target);
        targetWeekStart.setDate(targetWeekStart.getDate() - targetWeekStart.getDay());
        const createdWeekStart = startOfDay(created);
        createdWeekStart.setDate(createdWeekStart.getDate() - createdWeekStart.getDay());

        const diffWeeks = Math.floor(
            (targetWeekStart.getTime() - createdWeekStart.getTime()) / (7 * 1000 * 60 * 60 * 24)
        );
        return diffWeeks >= 0 ? diffWeeks % safeInterval === 0 : true;
    }

    if (frequency === 'monthly') {
        if (target.getDate() !== created.getDate()) return false;
        const diffMonths =
            (target.getFullYear() - created.getFullYear()) * 12 +
            (target.getMonth() - created.getMonth());
        return diffMonths >= 0 ? diffMonths % safeInterval === 0 : true;
    }

    return false;
};

const ACTIVITY_KEYWORD_FALLBACKS: Array<{ type: ActivityType; keywords: string[] }> = [
    { type: ActivityType.EMOTIONAL, keywords: ['дневник', 'терапия', 'эмоци', 'фильм', 'питомц', 'доброт', 'прощен', 'радость'] },
    { type: ActivityType.MENTAL, keywords: ['медитац', 'чтение', 'детокс', 'pomodoro', 'головолом', 'пазл', 'дыхан', 'ничегонеделан'] },
    { type: ActivityType.SOCIAL, keywords: ['общен', 'социальн', 'волонтер', 'соцсет', 'помощ', 'игр', 'гастротур', 'соло-актив'] },
    { type: ActivityType.CREATIVE, keywords: ['творч', 'арт', 'музыкальн', 'инструмент', 'выстав', 'рукодел', 'фотограф', 'хобби'] },
    { type: ActivityType.OUTDOOR, keywords: ['природ', 'прогулк', 'парк', 'лес', 'пикник', 'садовод'] },
    { type: ActivityType.SENSORY, keywords: ['asmr', 'тишин', 'музык', 'яркость', 'уведомлен', 'темнот', 'заземлен', 'монотонные'] },
    { type: ActivityType.SPIRITUAL, keywords: ['звезд', 'духовн', 'ретрит', 'благодарн', 'йога-нидра', 'уникальные места'] },
    { type: ActivityType.PHYSICAL, keywords: ['сон', 'ванн', 'массаж', 'йога', 'ходьб', 'плаван', 'бег', 'сауна', 'силовые', 'еда', 'грелка', 'self-care'] },
    { type: ActivityType.PASSIVE, keywords: ['бездействие', 'отдых лежа', 'расслабл'] }
];

export const getActivityTypeByName = (activityName: string): ActivityType => {
    const normalized = activityName.trim().toLowerCase();

    // 1. Точное совпадение среди предопределённых активностей
    for (const [type, activities] of Object.entries(PREDEFINED_ACTIVITIES)) {
        if (activities.some(activity => activity.name.trim().toLowerCase() === normalized)) {
            return type as ActivityType;
        }
    }

    // 2. Частичное совпадение (учитывает пояснения в скобках из рекомендаций теста)
    for (const [type, activities] of Object.entries(PREDEFINED_ACTIVITIES)) {
        if (
            activities.some(activity => {
                const candidate = activity.name.trim().toLowerCase();
                return normalized.startsWith(candidate) || candidate.startsWith(normalized);
            })
        ) {
            return type as ActivityType;
        }
    }

    // 3. Поиск по ключевым словам
    for (const { type, keywords } of ACTIVITY_KEYWORD_FALLBACKS) {
        if (keywords.some(keyword => normalized.includes(keyword))) {
            return type;
        }
    }

    return ActivityType.PASSIVE;
};

export const generateRecurrenceOptions = (frequency: string): string[] => {
    if (frequency === 'daily') return ['Каждый день'];
    if (frequency === 'weekly') return ['Каждую неделю'];
    if (frequency === 'monthly') return ['Каждый месяц'];
    return [];
};

const getPublicAssetPath = (assetName: string): string => {
    const base = process.env.PUBLIC_URL || '';
    return `${base}/${assetName}`;
};

export class NotificationManager {
    private static notificationIntervals: { [key: string]: number } = {};
    private static nextReminderTimestamp: number | null = null;

    static isSupported(): boolean {
        return typeof window !== 'undefined' && 'Notification' in window;
    }

    // Запрос разрешения на уведомления (вызывать только по действию пользователя)
    static async requestPermission(): Promise<boolean> {
        if (!this.isSupported()) {
            return false;
        }

        if (Notification.permission === 'granted') {
            return true;
        }

        if (Notification.permission !== 'denied') {
            const permission = await Notification.requestPermission();
            return permission === 'granted';
        }

        return false;
    }

    // Отправка уведомления через ServiceWorkerRegistration.showNotification с фолбэком
    static async sendNotification(
        title: string,
        options?: NotificationOptions,
        allowPermissionPrompt: boolean = false
    ): Promise<boolean> {
        if (!this.isSupported()) {
            return false;
        }

        let hasPermission = Notification.permission === 'granted';
        if (!hasPermission && allowPermissionPrompt && Notification.permission !== 'denied') {
            hasPermission = await this.requestPermission();
        }

        if (!hasPermission) {
            return false;
        }

        const defaultIcon = getPublicAssetPath('icon-192x192.png');
        const mergedOptions: NotificationOptions = {
            icon: defaultIcon,
            badge: defaultIcon,
            ...options
        };

        let registration: ServiceWorkerRegistration | null = null;
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            try {
                registration = (await navigator.serviceWorker.getRegistration()) || null;
                if (!registration) {
                    registration = await getActiveServiceWorkerRegistration(1500);
                }
            } catch (error) {
                registration = null;
            }
        }

        if (registration && typeof registration.showNotification === 'function') {
            try {
                await registration.showNotification(title, mergedOptions);
                return true;
            } catch (error) {
                console.warn('Не удалось показать уведомление через Service Worker:', error);
            }
        }

        try {
            new Notification(title, mergedOptions);
            return true;
        } catch (error) {
            console.error('Ошибка показа уведомления:', error);
            return false;
        }
    }

    // Напоминание об активности
    static async sendActivityReminder(activityTitle: string): Promise<void> {
        await this.sendNotification(
            'Напоминание о отдыхе',
            {
                body: `Время для: ${activityTitle}`,
                tag: 'activity-reminder'
            },
            true
        );
    }

    // Уведомление о резервной копии
    static async sendBackupReminder(): Promise<void> {
        await this.sendNotification(
            'Рекомендуется создать резервную копию',
            {
                body: 'Создайте резервную копию ваших данных для безопасности',
                tag: 'backup-reminder'
            },
            false
        );
    }

    private static parseReminderTime(reminderTime: string): { hours: number; minutes: number } | null {
        if (!reminderTime || !/^\d{1,2}:\d{2}$/.test(reminderTime)) {
            return null;
        }
        const [hours, minutes] = reminderTime.split(':').map(Number);
        if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
            return null;
        }
        return { hours, minutes };
    }

    // Планирование ежедневных страховочных уведомлений (когда вкладка/PWA открыта)
    static scheduleDaily(
        reminderTime: string,
        reminderDays?: number[],
        hasWebPush: boolean = false
    ): void {
        this.clearScheduled();

        const parsed = this.parseReminderTime(reminderTime);
        if (!parsed) return;

        const { hours, minutes } = parsed;

        const allowedDays =
            Array.isArray(reminderDays) && reminderDays.length > 0
                ? reminderDays.slice()
                : ALL_DAYS_OF_WEEK.slice();
        const graceMs = hasWebPush ? 2 * 60 * 1000 : 0;

        const getNextDelay = (): { delayMs: number; nextRunAt: number } => {
            const now = new Date();
            for (let offset = 0; offset <= 7; offset++) {
                const candidate = new Date(
                    now.getFullYear(),
                    now.getMonth(),
                    now.getDate() + offset,
                    hours,
                    minutes,
                    0,
                    0
                );

                if (allowedDays.indexOf(candidate.getDay()) === -1) {
                    continue;
                }

                const triggerAt = candidate.getTime() + graceMs;
                if (triggerAt > now.getTime()) {
                    return {
                        delayMs: triggerAt - now.getTime(),
                        nextRunAt: triggerAt
                    };
                }
            }

            const fallbackTime = now.getTime() + 24 * 60 * 60 * 1000;
            return {
                delayMs: 24 * 60 * 60 * 1000,
                nextRunAt: fallbackTime
            };
        };

        const scheduleNext = () => {
            const { delayMs, nextRunAt } = getNextDelay();
            this.nextReminderTimestamp = nextRunAt;

            this.notificationIntervals['daily'] = window.setTimeout(() => {
                this.sendDailyReminder('foreground-timer').finally(() => {
                    scheduleNext();
                });
            }, delayMs);
        };

        scheduleNext();
        console.log(`📅 Ежедневные напоминания запланированы на ${reminderTime}${hasWebPush ? ' (+2 мин страховка поверх Web Push)' : ''}`);
    }

    // Отправка ежедневного напоминания с дедупликацией по локальному дню
    static async sendDailyReminder(source: NotificationDeliverySource = 'test'): Promise<boolean> {
        if (typeof window === 'undefined' || !('Notification' in window)) {
            return false;
        }

        const isTest = source === 'test';
        if (isTest) {
            const hasPermission = await this.requestPermission();
            if (!hasPermission) return false;
        } else if (Notification.permission !== 'granted') {
            return false;
        }

        try {
            const now = new Date();
            const todayKey = formatLocalDateKey(now);

            if (!isTest) {
                const deliveryLog = await NotificationDB.getDeliveryLog();
                if (deliveryLog && deliveryLog.lastDeliveredDate === todayKey) {
                    return false;
                }
            }

            let snapshot = await NotificationDB.getSnapshot();
            if (!snapshot) {
                const localData = StorageManager.loadData();
                if (localData) {
                    snapshot = {
                        updatedAt: Date.now(),
                        notificationsEnabled: localData.settings.notificationsEnabled,
                        reminderTime: localData.settings.reminderTime,
                        reminderDays: localData.settings.reminderDays || ALL_DAYS_OF_WEEK.slice(),
                        activities: serializeActivitiesForSnapshot(localData.activities || [])
                    };
                }
            }

            const payload = buildReminderPayload(snapshot, now);
            const basePath = process.env.PUBLIC_URL || '';

            const shown = await this.sendNotification(
                payload.title,
                {
                    body: payload.body,
                    tag: isTest ? 'test-reminder' : 'daily-reminder',
                    requireInteraction: !isTest,
                    data: {
                        url: `${basePath}/`,
                        activityId: payload.activityId
                    }
                } as NotificationOptions,
                isTest
            );

            if (shown && !isTest) {
                await NotificationDB.markDelivered(source, payload.activityId, now);
            }

            return shown;
        } catch (error) {
            console.error('Ошибка при отправке ежедневного напоминания:', error);
            return false;
        }
    }

    // Догоняющее напоминание при открытии приложения, если устройство было офлайн/выключено в момент пуша
    static async checkMissedReminder(settings: Settings, now: Date = new Date()): Promise<boolean> {
        if (!settings.notificationsEnabled || !settings.reminderTime) {
            return false;
        }

        if (
            typeof window === 'undefined' ||
            !('Notification' in window) ||
            Notification.permission !== 'granted'
        ) {
            return false;
        }

        const allowedDays =
            Array.isArray(settings.reminderDays) && settings.reminderDays.length > 0
                ? settings.reminderDays
                : ALL_DAYS_OF_WEEK;

        if (allowedDays.indexOf(now.getDay()) === -1) {
            return false;
        }

        const parts = settings.reminderTime.split(':');
        const targetHours = Number(parts[0]);
        const targetMinutes = Number(parts[1]);
        if (isNaN(targetHours) || isNaN(targetMinutes)) {
            return false;
        }

        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        const scheduledMinutes = targetHours * 60 + targetMinutes;
        if (currentMinutes < scheduledMinutes) {
            return false;
        }

        const todayKey = formatLocalDateKey(now);
        const deliveryLog = await NotificationDB.getDeliveryLog();
        if (deliveryLog && deliveryLog.lastDeliveredDate === todayKey) {
            return false;
        }

        const snapshot = await NotificationDB.getSnapshot();
        if (snapshot && Array.isArray(snapshot.activities)) {
            const hasCompletedToday = snapshot.activities.some((activity) =>
                Array.isArray(activity.completedDatesISO) &&
                activity.completedDatesISO.some((iso) => {
                    const completedDate = new Date(iso);
                    return !isNaN(completedDate.getTime()) && formatLocalDateKey(completedDate) === todayKey;
                })
            );
            if (hasCompletedToday) {
                return false;
            }
        }

        return this.sendDailyReminder('catch-up');
    }

    // Очистка запланированных уведомлений
    static clearScheduled(): void {
        Object.values(this.notificationIntervals).forEach(intervalId => {
            if (intervalId) {
                clearTimeout(intervalId);
            }
        });
        this.notificationIntervals = {};
        this.nextReminderTimestamp = null;
    }

    // Проверка статуса уведомлений
    static getNotificationStatus(): {
        supported: boolean;
        permission: NotificationPermission;
        scheduled: boolean;
        nextReminder?: string;
        activeReminders: string[];
    } {
        const supported = this.isSupported();
        const activeReminders = Object.keys(this.notificationIntervals);

        return {
            supported,
            permission: supported ? Notification.permission : 'denied',
            scheduled: activeReminders.length > 0,
            nextReminder: this.nextReminderTimestamp
                ? new Date(this.nextReminderTimestamp).toLocaleString('ru-RU')
                : undefined,
            activeReminders
        };
    }

    // Получение информации о следующем напоминании
    static getNextReminderInfo(reminderTime: string): {
        nextReminder: string;
        timeUntilNext: number;
    } | null {
        const parsed = this.parseReminderTime(reminderTime);
        if (!parsed) return null;

        const now = new Date();
        const reminderDate = new Date();
        reminderDate.setHours(parsed.hours, parsed.minutes, 0, 0);

        if (reminderDate <= now) {
            reminderDate.setDate(reminderDate.getDate() + 1);
        }

        return {
            nextReminder: reminderDate.toLocaleString('ru-RU'),
            timeUntilNext: reminderDate.getTime() - now.getTime()
        };
    }
}

export class PWAManager {
    static isPWA(): boolean {
        if (typeof window === 'undefined') return false;
        return window.matchMedia('(display-mode: standalone)').matches ||
            (window.navigator as any).standalone === true ||
            document.referrer.includes('android-app://');
    }

    static isServiceWorkerSupported(): boolean {
        return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    }

    // Определение возможностей текущей платформы для уведомлений и Push
    static getCapabilities(): NotificationCapabilities {
        const notificationSupported = typeof window !== 'undefined' && 'Notification' in window;
        const serviceWorkerSupported = this.isServiceWorkerSupported();
        const pushSupported =
            serviceWorkerSupported && typeof window !== 'undefined' && 'PushManager' in window;

        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
        const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
        const maxTouchPoints =
            typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
        const isIOS =
            /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
        const isStandalone = this.isPWA();

        return {
            notificationSupported,
            serviceWorkerSupported,
            pushSupported,
            isIOS,
            isStandalone,
            requiresHomeScreenForPush: isIOS && !isStandalone
        };
    }

    // Регистрация Service Worker
    static async registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
        if (!this.isServiceWorkerSupported()) {
            return null;
        }

        const isAllowedProtocolOrHost =
            typeof window !== 'undefined' &&
            (window.location.protocol === 'https:' ||
                window.location.hostname === 'localhost' ||
                window.location.hostname === '127.0.0.1');

        if (!isAllowedProtocolOrHost) {
            return null;
        }

        try {
            return await navigator.serviceWorker.register(getPublicAssetPath('service-worker.js'));
        } catch (error) {
            console.error('Ошибка регистрации Service Worker:', error);
            return null;
        }
    }

    static canInstall(): boolean {
        return typeof window !== 'undefined' && 'beforeinstallprompt' in window;
    }
}

export class DataFormatter {
    static formatBytes(bytes: number): string {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    static formatDateRelative(date: Date | string): string {
        const d = typeof date === 'string' ? new Date(date) : date;
        const now = new Date();
        const diffTime = now.getTime() - d.getTime();
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 0) return 'Сегодня';
        if (diffDays === 1) return 'Вчера';
        if (diffDays < 7) return `${diffDays} дней назад`;
        return d.toLocaleDateString('ru-RU');
    }

    static formatDuration(minutes: number): string {
        if (minutes < 60) return `${minutes} мин`;
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes > 0 ? `${hours}ч ${remainingMinutes}м` : `${hours}ч`;
    }

    static getGreeting(): string {
        const hour = new Date().getHours();
        if (hour < 6) return 'Доброй ночи';
        if (hour < 12) return 'Доброе утро';
        if (hour < 18) return 'Добрый день';
        return 'Добрый вечер';
    }
}
