// Утилиты для работы с уведомлениями и PWA
import { ActivityType, NotificationCapabilities, Settings } from '../types';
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
        day: 'numeric',
    });
};

export const validateActivityInput = (name: string, description: string): boolean => {
    return name.trim().length > 0 && description.trim().length > 0;
};

export const getActivityTypeByName = (activityName: string): ActivityType => {
    // Поиск активности в предопределенных активностях
    for (const [type, activities] of Object.entries(PREDEFINED_ACTIVITIES)) {
        if (activities.some(activity => activity.name === activityName)) {
            return type as ActivityType;
        }
    }

    // Если не найдено, возвращаем значение по умолчанию
    return ActivityType.PASSIVE;
};

export const generateRecurrenceOptions = (frequency: string): string[] => {
    const options = [];
    if (frequency === 'daily') {
        options.push('Каждый день');
    } else if (frequency === 'weekly') {
        options.push('Каждую неделю');
    } else if (frequency === 'monthly') {
        options.push('Каждый месяц');
    }
    return options;
};

export class NotificationManager {
    // Система автоматических напоминаний
    private static notificationIntervals: { [key: string]: number } = {};
    private static nextReminderTimestamp: number | null = null;

    // Запрос разрешения на уведомления (вызывать только по действию пользователя)
    static async requestPermission(): Promise<boolean> {
        if (typeof window === 'undefined' || !('Notification' in window)) {
            console.log('Этот браузер не поддерживает уведомления');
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
        if (typeof window === 'undefined' || !('Notification' in window)) {
            return false;
        }

        let hasPermission = Notification.permission === 'granted';
        if (!hasPermission && allowPermissionPrompt && Notification.permission !== 'denied') {
            hasPermission = await this.requestPermission();
        }

        if (!hasPermission) {
            return false;
        }

        const basePath = process.env.PUBLIC_URL || '';
        const defaultIcon = `${basePath}/icon-192x192.png`;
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

    // Планирование ежедневных страховочных уведомлений (когда вкладка/PWA открыта)
    static scheduleDaily(
        reminderTime: string,
        reminderDays?: number[],
        hasWebPush: boolean = false
    ): void {
        this.clearScheduled();

        if (!reminderTime) return;

        const parts = reminderTime.split(':');
        const hours = Number(parts[0]);
        const minutes = Number(parts[1]);
        if (isNaN(hours) || isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
            return;
        }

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
        console.log('🧹 Запланированные уведомления очищены');
    }

    // Проверка статуса уведомлений
    static getNotificationStatus(): { 
        permission: NotificationPermission;
        scheduled: boolean;
        nextReminder?: string;
        activeReminders: string[];
    } {
        const permission: NotificationPermission =
            typeof window !== 'undefined' && 'Notification' in window
                ? Notification.permission
                : 'default';
        const hasScheduled = Object.keys(this.notificationIntervals).length > 0;
        const activeReminders = Object.keys(this.notificationIntervals);
        
        return {
            permission,
            scheduled: hasScheduled,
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
        if (!reminderTime) return null;

        const [hours, minutes] = reminderTime.split(':').map(Number);
        const now = new Date();
        const reminderDate = new Date();
        reminderDate.setHours(hours, minutes, 0, 0);

        // Если время уже прошло сегодня, планируем на завтра
        if (reminderDate <= now) {
            reminderDate.setDate(reminderDate.getDate() + 1);
        }

        const timeUntilNext = reminderDate.getTime() - now.getTime();
        
        return {
            nextReminder: reminderDate.toLocaleString('ru-RU'),
            timeUntilNext
        };
    }
}

export class PWAManager {
    // Проверка, является ли приложение PWA
    static isPWA(): boolean {
        if (typeof window === 'undefined') return false;
        return window.matchMedia('(display-mode: standalone)').matches ||
               (window.navigator as any).standalone === true ||
               document.referrer.includes('android-app://');
    }

    // Проверка поддержки Service Worker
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
            console.log('Service Worker не поддерживается');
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
            const basePath = process.env.PUBLIC_URL || '';
            const registration = await navigator.serviceWorker.register(`${basePath}/service-worker.js`);
            console.log('Service Worker зарегистрирован:', registration);
            return registration;
        } catch (error) {
            console.error('Ошибка регистрации Service Worker:', error);
            return null;
        }
    }

    // Проверка, можно ли установить приложение
    static canInstall(): boolean {
        return typeof window !== 'undefined' && 'beforeinstallprompt' in window;
    }
}

export class DataFormatter {
    // Форматирование размера файла
    static formatBytes(bytes: number): string {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    // Форматирование даты для отображения
    static formatDateRelative(date: Date | string): string {
        const d = typeof date === 'string' ? new Date(date) : date;
        const now = new Date();
        const diffTime = now.getTime() - d.getTime();
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 0) {
            return 'Сегодня';
        } else if (diffDays === 1) {
            return 'Вчера';
        } else if (diffDays < 7) {
            return `${diffDays} дней назад`;
        } else {
            return d.toLocaleDateString('ru-RU');
        }
    }

    // Форматирование времени выполнения активности
    static formatDuration(minutes: number): string {
        if (minutes < 60) {
            return `${minutes} мин`;
        } else {
            const hours = Math.floor(minutes / 60);
            const remainingMinutes = minutes % 60;
            return remainingMinutes > 0 ? `${hours}ч ${remainingMinutes}м` : `${hours}ч`;
        }
    }

    // Получение приветствия в зависимости от времени дня
    static getGreeting(): string {
        const hour = new Date().getHours();
        if (hour < 6) return 'Доброй ночи';
        if (hour < 12) return 'Доброе утро';
        if (hour < 18) return 'Добрый день';
        return 'Добрый вечер';
    }
}
