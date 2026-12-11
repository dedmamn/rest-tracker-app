import { describe, it, expect, beforeEach } from '@jest/globals';
import { ActivityType } from '../types';
import { DataMigration } from './dataMigration';
import { StorageManager } from './storage';

describe('DataMigration', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('detects legacy keys and migrates the highest-scoring dataset', () => {
        localStorage.setItem(
            'restTracker',
            JSON.stringify({
                activities: [
                    {
                        id: 'old-1',
                        title: 'Старая активность',
                        type: 'unknown-type',
                        createdAt: '2025-12-01T00:00:00.000Z',
                        completedDates: ['2025-12-02T00:00:00.000Z']
                    }
                ]
            })
        );

        localStorage.setItem(
            'restTracker_backup',
            JSON.stringify({
                activities: [
                    {
                        id: 'b-1',
                        name: 'Прогулка',
                        type: 'outdoor',
                        completedDates: ['2025-12-03T00:00:00.000Z', '2025-12-04T00:00:00.000Z']
                    },
                    {
                        id: 'b-2',
                        name: 'Чтение',
                        type: 'mental',
                        completedDates: []
                    }
                ],
                settings: { theme: 'dark' }
            })
        );

        expect(DataMigration.hasOldData()).toBe(true);

        const migrated = DataMigration.migrateAllData();
        expect(migrated).not.toBeNull();
        expect(migrated!.activities).toHaveLength(2);
        expect(migrated!.activities[0].type).toBe(ActivityType.OUTDOOR);
        expect(migrated!.activities[0].createdAt).toBeInstanceOf(Date);
        expect(migrated!.settings.theme).toBe('dark');
        expect(migrated!.settings.testSettings.testHistory).toEqual([]);

        // Старые ключи должны быть удалены после миграции
        expect(DataMigration.hasOldData()).toBe(false);
        expect(StorageManager.loadData()?.activities).toHaveLength(2);
    });

    it('normalizes unknown activity types to passive', () => {
        localStorage.setItem(
            'rest-tracker-activities',
            JSON.stringify([{ id: '1', name: 'Неизвестный тип', type: 'legacy_type' }])
        );

        const migrated = DataMigration.migrateAllData();
        expect(migrated).not.toBeNull();
        expect(migrated!.activities[0].type).toBe(ActivityType.PASSIVE);
    });
});
