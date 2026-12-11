import { Activity, Settings, TestResult } from '../types';

export interface AppData {
    activities: Activity[];
    settings: Settings;
    version: string;
    lastBackup: string;
}

const STORAGE_KEY = 'rest-tracker-data';
const BACKUP_KEY = 'rest-tracker-backup';
const LAST_BACKUP_TIME_KEY = 'lastBackupTime';
const LAST_BACKUP_DISMISSED_KEY = 'lastBackupReminderDismissed';
const VERSION = '1.0.0';

const toValidDate = (value: unknown, fallback: Date = new Date()): Date => {
    if (value instanceof Date) {
        return isNaN(value.getTime()) ? fallback : value;
    }
    if (typeof value === 'string' || typeof value === 'number') {
        const parsed = new Date(value);
        return isNaN(parsed.getTime()) ? fallback : parsed;
    }
    return fallback;
};

const toIsoString = (value: unknown): string => {
    return toValidDate(value).toISOString();
};

export const getDefaultSettings = (): Settings => ({
    notificationsEnabled: true,
    theme: 'light',
    defaultActivityDuration: 30,
    reminderTime: '09:00',
    testSettings: {
        hasCompletedFirstTest: false,
        showTestReminderPopup: true,
        testHistory: []
    }
});

export const mergeWithDefaultSettings = (rawSettings?: Partial<Settings> | null): Settings => {
    const defaults = getDefaultSettings();
    const rawTestSettings = rawSettings?.testSettings;

    const testHistory: TestResult[] = Array.isArray(rawTestSettings?.testHistory)
        ? rawTestSettings!.testHistory.map((item) => ({
            ...item,
            completedAt: toValidDate(item.completedAt)
        }))
        : [];

    return {
        ...defaults,
        ...(rawSettings || {}),
        testSettings: {
            ...defaults.testSettings,
            ...(rawTestSettings || {}),
            testHistory
        }
    };
};

export class StorageManager {
    // Сохранение данных
    static saveData(activities: Activity[], settings: Settings): void {
        const data: AppData = {
            activities: this.serializeActivities(activities),
            settings: this.serializeSettings(settings),
            version: VERSION,
            lastBackup: new Date().toISOString()
        };

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
            if (process.env.NODE_ENV === 'development') {
                console.log('✅ Данные сохранены:', {
                    activities: activities.length,
                    settings: settings.theme,
                    key: STORAGE_KEY
                });
            }
        } catch (error) {
            console.error('❌ Ошибка сохранения данных:', error);
            throw new Error('Не удалось сохранить данные');
        }
    }

    // Загрузка данных
    static loadData(): { activities: Activity[]; settings: Settings } | null {
        try {
            const dataString = localStorage.getItem(STORAGE_KEY);

            // Если основных данных нет, пытаемся восстановить из backup
            if (!dataString) {
                const backupData = this.loadBackup();
                if (backupData) {
                    this.saveData(backupData.activities, backupData.settings);
                    return backupData;
                }
                return null;
            }

            const data: AppData = JSON.parse(dataString);

            // Проверка версии и миграция данных при необходимости
            if (data.version !== VERSION) {
                const migratedData = this.migrateData(data);
                this.saveData(migratedData.activities, migratedData.settings);
                return migratedData;
            }

            return {
                activities: this.deserializeActivities(data.activities || []),
                settings: mergeWithDefaultSettings(data.settings)
            };
        } catch (error) {
            console.error('❌ Ошибка загрузки данных:', error);
            const backupData = this.loadBackup();
            if (backupData) {
                return backupData;
            }
            return null;
        }
    }

    // Создание резервной копии
    static createBackup(activities: Activity[], settings: Settings): void {
        const backupData: AppData = {
            activities: this.serializeActivities(activities),
            settings: this.serializeSettings(settings),
            version: VERSION,
            lastBackup: new Date().toISOString()
        };

        try {
            localStorage.setItem(BACKUP_KEY, JSON.stringify(backupData));
        } catch (error) {
            console.error('❌ Ошибка создания резервной копии:', error);
        }
    }

    // Умное создание резервной копии (раз в день вечером)
    static createSmartBackup(activities: Activity[], settings: Settings): void {
        const now = new Date();
        const hour = now.getHours();

        // Backup только вечером (22:00-23:59)
        if (hour < 22) {
            return;
        }

        const lastBackupTime = localStorage.getItem(LAST_BACKUP_TIME_KEY);

        // Проверяем, прошло ли больше 20 часов с последнего backup
        if (lastBackupTime) {
            const timeDiff = now.getTime() - new Date(lastBackupTime).getTime();
            const hoursDiff = timeDiff / (1000 * 60 * 60);

            if (hoursDiff < 20) {
                return;
            }
        }

        this.createBackup(activities, settings);
        localStorage.setItem(LAST_BACKUP_TIME_KEY, now.toISOString());
    }

    // Восстановление из резервной копии
    static loadBackup(): { activities: Activity[]; settings: Settings } | null {
        try {
            const backupString = localStorage.getItem(BACKUP_KEY);
            if (!backupString) {
                return null;
            }

            const backup: AppData = JSON.parse(backupString);

            return {
                activities: this.deserializeActivities(backup.activities || []),
                settings: mergeWithDefaultSettings(backup.settings)
            };
        } catch (error) {
            console.error('❌ Ошибка восстановления из резервной копии:', error);
            return null;
        }
    }

    // Экспорт данных в JSON
    static exportData(activities: Activity[], settings: Settings): string {
        const exportData: AppData = {
            activities: this.serializeActivities(activities),
            settings: this.serializeSettings(settings),
            version: VERSION,
            lastBackup: new Date().toISOString()
        };

        return JSON.stringify(exportData, null, 2);
    }

    // Импорт данных из JSON
    static importData(jsonString: string): { activities: Activity[]; settings: Settings } {
        try {
            const importedData: AppData = JSON.parse(jsonString);

            if (!this.validateImportedData(importedData)) {
                throw new Error('Неверный формат данных');
            }

            if (importedData.version !== VERSION) {
                return this.migrateData(importedData);
            }

            return {
                activities: this.deserializeActivities(importedData.activities || []),
                settings: mergeWithDefaultSettings(importedData.settings)
            };
        } catch (error) {
            console.error('Ошибка импорта данных:', error);
            throw new Error('Не удалось импортировать данные');
        }
    }

    // Сериализация активностей (преобразование Date в строки)
    private static serializeActivities(activities: Activity[]): any[] {
        return activities.map(activity => ({
            ...activity,
            createdAt: toIsoString(activity.createdAt),
            completedDates: (activity.completedDates || []).map(date => toIsoString(date)),
            recurrence: activity.recurrence ? {
                ...activity.recurrence,
                endDate: activity.recurrence.endDate ? toIsoString(activity.recurrence.endDate) : undefined
            } : undefined
        }));
    }

    // Сериализация настроек (преобразование Date в истории тестов в строки)
    private static serializeSettings(settings: Settings): any {
        return {
            ...settings,
            testSettings: settings.testSettings ? {
                ...settings.testSettings,
                testHistory: (settings.testSettings.testHistory || []).map(item => ({
                    ...item,
                    completedAt: toIsoString(item.completedAt)
                }))
            } : undefined
        };
    }

    // Десериализация активностей (преобразование строк в Date)
    private static deserializeActivities(activities: any[]): Activity[] {
        if (!Array.isArray(activities)) return [];
        return activities.map(activity => ({
            ...activity,
            createdAt: toValidDate(activity.createdAt),
            completedDates: Array.isArray(activity.completedDates)
                ? activity.completedDates.map((dateStr: unknown) => toValidDate(dateStr))
                : [],
            recurrence: activity.recurrence ? {
                ...activity.recurrence,
                endDate: activity.recurrence.endDate ? toValidDate(activity.recurrence.endDate) : undefined
            } : undefined
        }));
    }

    // Валидация импортированных данных
    private static validateImportedData(data: any): boolean {
        if (!data || typeof data !== 'object') {
            return false;
        }

        if (data.activities !== undefined && !Array.isArray(data.activities)) {
            return false;
        }

        if (Array.isArray(data.activities)) {
            for (const activity of data.activities) {
                if (!activity || !activity.id || !activity.name || !activity.type) {
                    return false;
                }
            }
        }

        if (data.settings && typeof data.settings === 'object') {
            const requiredSettingsFields = ['theme', 'notificationsEnabled'];
            for (const field of requiredSettingsFields) {
                if (!(field in data.settings)) {
                    return false;
                }
            }
        }

        return true;
    }

    // Миграция данных между версиями
    private static migrateData(oldData: any): { activities: Activity[]; settings: Settings } {
        const activities = oldData.activities
            ? this.deserializeActivities(oldData.activities)
            : [];

        return {
            activities,
            settings: mergeWithDefaultSettings(oldData.settings)
        };
    }

    // Очистка всех данных
    static clearAllData(): void {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(BACKUP_KEY);
        localStorage.removeItem(LAST_BACKUP_TIME_KEY);
        localStorage.removeItem(LAST_BACKUP_DISMISSED_KEY);
    }

    // Получение информации о размере хранилища
    static getStorageInfo(): { used: number; total: number; percentage: number } {
        let used = 0;
        for (const key in localStorage) {
            if (Object.prototype.hasOwnProperty.call(localStorage, key)) {
                used += localStorage[key].length;
            }
        }

        // Примерный лимит localStorage (5MB для большинства браузеров)
        const total = 5 * 1024 * 1024;
        const percentage = (used / total) * 100;

        return { used, total, percentage };
    }
}
