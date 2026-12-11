// Утилита для миграции данных из старых ключей localStorage
import { Activity, ActivityType, Settings } from '../types';
import { StorageManager, getDefaultSettings, mergeWithDefaultSettings } from './storage';

const VALID_ACTIVITY_TYPES = new Set<string>(Object.values(ActivityType));

export class DataMigration {
    // Список всех возможных старых ключей
    private static readonly OLD_KEYS = [
        'restTracker',
        'restTracker_backup',
        'rest-tracker-activities',
        'rest-tracker-settings'
    ];

    // Проверяем, есть ли данные в старых ключах
    static hasOldData(): boolean {
        return this.OLD_KEYS.some(key => localStorage.getItem(key) !== null);
    }

    // Миграция всех старых данных
    static migrateAllData(): { activities: Activity[]; settings: Settings } | null {
        let bestData: { activities: Activity[]; settings: Settings } | null = null;
        let bestScore = 0;

        // Проверяем каждый старый ключ
        for (const key of this.OLD_KEYS) {
            const data = this.extractDataFromKey(key);
            if (data) {
                const score = this.calculateDataScore(data);
                if (score > bestScore) {
                    bestData = data;
                    bestScore = score;
                }
            }
        }

        if (bestData) {
            // Сохраняем в новом формате
            StorageManager.saveData(bestData.activities, bestData.settings);

            // Очищаем старые ключи
            this.cleanupOldKeys();

            return bestData;
        }

        return null;
    }

    // Извлечение данных из конкретного ключа
    private static extractDataFromKey(key: string): { activities: Activity[]; settings: Settings } | null {
        try {
            const dataString = localStorage.getItem(key);
            if (!dataString) return null;

            const data = JSON.parse(dataString);

            switch (key) {
                case 'restTracker':
                case 'restTracker_backup':
                    return this.extractFromRestTracker(data);

                case 'rest-tracker-activities': {
                    const settings = this.extractSettings();
                    return {
                        activities: this.normalizeActivities(data),
                        settings: mergeWithDefaultSettings(settings)
                    };
                }

                case 'rest-tracker-settings':
                    // Если активностей нет, но есть настройки — не теряем их
                    return {
                        activities: [],
                        settings: mergeWithDefaultSettings(data)
                    };

                default:
                    return null;
            }
        } catch (error) {
            console.error(`❌ Ошибка извлечения данных из ${key}:`, error);
            return null;
        }
    }

    // Извлечение из restTracker формата
    private static extractFromRestTracker(data: any): { activities: Activity[]; settings: Settings } | null {
        if (!data || typeof data !== 'object') return null;

        return {
            activities: this.normalizeActivities(data.activities || []),
            settings: mergeWithDefaultSettings(data.settings)
        };
    }

    // Извлечение настроек из отдельного ключа
    private static extractSettings(): Partial<Settings> | null {
        try {
            const settingsString = localStorage.getItem('rest-tracker-settings');
            if (settingsString) {
                return JSON.parse(settingsString);
            }
        } catch (error) {
            console.error('❌ Ошибка извлечения настроек:', error);
        }
        return null;
    }

    // Нормализация активностей (приведение к правильному формату)
    private static normalizeActivities(activities: any[]): Activity[] {
        if (!Array.isArray(activities)) return [];

        return activities.map((activity, index) => {
            const rawType = typeof activity.type === 'string' ? activity.type : '';
            const type = VALID_ACTIVITY_TYPES.has(rawType)
                ? (rawType as ActivityType)
                : ActivityType.PASSIVE;

            return {
                id: activity.id || `${Date.now()}-${index}`,
                name: activity.name || activity.title || 'Активность',
                type,
                description: activity.description,
                duration: activity.duration || 30,
                createdAt: activity.createdAt ? new Date(activity.createdAt) : new Date(),
                completedDates: Array.isArray(activity.completedDates)
                    ? activity.completedDates.map((date: unknown) =>
                        date instanceof Date ? date : new Date(date as string)
                    )
                    : [],
                isActive: activity.isActive !== false,
                recurrence: activity.recurrence
                    ? {
                        ...activity.recurrence,
                        endDate: activity.recurrence.endDate
                            ? new Date(activity.recurrence.endDate)
                            : undefined
                    }
                    : undefined
            };
        });
    }

    // Подсчет "качества" данных для выбора лучших
    private static calculateDataScore(data: { activities: Activity[]; settings: Settings }): number {
        let score = 0;

        score += data.activities.length * 10;

        data.activities.forEach(activity => {
            score += activity.completedDates.length * 5;
        });

        if (data.settings) {
            score += 1;
        }

        return score;
    }

    // Очистка старых ключей после миграции
    private static cleanupOldKeys(): void {
        this.OLD_KEYS.forEach(key => {
            if (localStorage.getItem(key)) {
                localStorage.removeItem(key);
            }
        });

        localStorage.removeItem('lastBackupTime');
    }

    // Показать информацию о найденных старых данных
    static showOldDataInfo(): void {
        if (process.env.NODE_ENV !== 'development') return;

        console.log('🔍 Проверка старых данных...');
        this.OLD_KEYS.forEach(key => {
            const dataString = localStorage.getItem(key);
            if (dataString) {
                try {
                    const data = JSON.parse(dataString);
                    console.log(`📦 ${key}: ${dataString.length} байт`, data);
                } catch {
                    console.log(`📦 ${key}: некорректные данные`);
                }
            }
        });
    }

    static getDefaultSettings(): Settings {
        return getDefaultSettings();
    }
}
