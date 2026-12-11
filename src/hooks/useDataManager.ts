import { useState, useEffect, useCallback, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Activity, Settings } from '../types';
import { StorageManager, getDefaultSettings, mergeWithDefaultSettings } from '../utils/storage';
import { DataMigration } from '../utils/dataMigration';
import { ALL_DAYS_OF_WEEK, NotificationDB } from '../utils/notificationDB';

interface UseDataManagerReturn {
    activities: Activity[];
    settings: Settings;
    setActivities: React.Dispatch<React.SetStateAction<Activity[]>>;
    setSettings: React.Dispatch<React.SetStateAction<Settings>>;
    addActivity: (activity: Omit<Activity, 'id'>) => void;
    updateActivity: (id: string, updates: Partial<Activity>) => void;
    deleteActivity: (id: string) => void;
    exportData: () => string;
    importData: (jsonString: string) => void;
    clearAllData: () => void;
    createBackup: () => void;
    getStorageInfo: () => { used: number; total: number; percentage: number };
}

export const useDataManager = (): UseDataManagerReturn => {
    const [activities, setActivities] = useState<Activity[]>([]);
    const [settings, setSettings] = useState<Settings>(() => ({
        ...getDefaultSettings(),
        reminderDays: ALL_DAYS_OF_WEEK.slice()
    }));
    const [isInitialized, setIsInitialized] = useState(false);
    const skipNextSaveRef = useRef(false);

    // Загрузка данных при инициализации
    useEffect(() => {
        let loadedData = StorageManager.loadData();

        // Если данных нет, пытаемся мигрировать из старых ключей
        if (!loadedData && DataMigration.hasOldData()) {
            DataMigration.showOldDataInfo();
            loadedData = DataMigration.migrateAllData();
        }
        if (loadedData) {
            skipNextSaveRef.current = true;
            setActivities(loadedData.activities);
            const baseMerged = mergeWithDefaultSettings(loadedData.settings);
            const mergedSettings: Settings = {
                ...baseMerged,
                reminderDays:
                    baseMerged.reminderDays && baseMerged.reminderDays.length > 0
                        ? baseMerged.reminderDays
                        : ALL_DAYS_OF_WEEK.slice()
            };
            setSettings(mergedSettings);
            NotificationDB.syncSnapshot(loadedData.activities, mergedSettings).catch((error) => {
                console.warn('Не удалось синхронизировать IndexedDB при загрузке:', error);
            });
        }

        setIsInitialized(true);
    }, []);

    // Автоматическое сохранение при изменении данных
    useEffect(() => {
        if (!isInitialized) return;

        if (skipNextSaveRef.current) {
            skipNextSaveRef.current = false;
            return;
        }

        StorageManager.saveData(activities, settings);
        NotificationDB.syncSnapshot(activities, settings).catch((error) => {
            console.warn('Не удалось обновить снимок уведомлений в IndexedDB:', error);
        });
        StorageManager.createSmartBackup(activities, settings);
    }, [activities, settings, isInitialized]);

    // Добавление новой активности
    const addActivity = useCallback((activityData: Omit<Activity, 'id'>) => {
        const newActivity: Activity = {
            ...activityData,
            id: uuidv4()
        };
        setActivities(prev => [...prev, newActivity]);
    }, []);

    // Обновление активности
    const updateActivity = useCallback((id: string, updates: Partial<Activity>) => {
        setActivities(prev =>
            prev.map(activity =>
                activity.id === id
                    ? { ...activity, ...updates }
                    : activity
            )
        );
    }, []);

    // Удаление активности
    const deleteActivity = useCallback((id: string) => {
        setActivities(prev => prev.filter(activity => activity.id !== id));
    }, []);

    // Экспорт данных
    const exportData = useCallback(() => {
        return StorageManager.exportData(activities, settings);
    }, [activities, settings]);

    // Импорт данных
    const importData = useCallback((jsonString: string) => {
        const importedData = StorageManager.importData(jsonString);
        setActivities(importedData.activities);
        setSettings(mergeWithDefaultSettings(importedData.settings));
    }, []);

    // Очистка всех данных
    const clearAllData = useCallback(() => {
        StorageManager.clearAllData();
        NotificationDB.clear().catch((error) => {
            console.warn('Не удалось очистить IndexedDB:', error);
        });
        setActivities([]);
        setSettings(getDefaultSettings());
    }, []);

    // Создание резервной копии
    const createBackup = useCallback(() => {
        StorageManager.createBackup(activities, settings);
    }, [activities, settings]);

    // Получение информации о хранилище
    const getStorageInfo = useCallback(() => {
        return StorageManager.getStorageInfo();
    }, []);

    return {
        activities,
        settings,
        setActivities,
        setSettings,
        addActivity,
        updateActivity,
        deleteActivity,
        exportData,
        importData,
        clearAllData,
        createBackup,
        getStorageInfo
    };
};
