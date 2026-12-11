import { describe, it, expect, beforeEach } from '@jest/globals';
import { Activity, ActivityType, Settings } from '../types';
import { StorageManager, getDefaultSettings } from './storage';

const createSampleActivity = (overrides: Partial<Activity> = {}): Activity => ({
    id: 'act-1',
    type: ActivityType.OUTDOOR,
    name: 'Прогулка в парке',
    description: 'Вечерняя прогулка',
    duration: 45,
    createdAt: new Date('2026-01-10T10:00:00.000Z'),
    completedDates: [new Date('2026-01-11T18:00:00.000Z')],
    isActive: true,
    recurrence: {
        frequency: 'weekly',
        interval: 1,
        daysOfWeek: [1, 3, 5],
        endDate: new Date('2026-12-31T00:00:00.000Z')
    },
    ...overrides
});

const createSampleSettings = (): Settings => ({
    ...getDefaultSettings(),
    theme: 'dark',
    testSettings: {
        hasCompletedFirstTest: true,
        showTestReminderPopup: false,
        testHistory: [
            {
                id: 'test-1',
                completedAt: new Date('2026-02-01T12:30:00.000Z'),
                answers: [{ questionId: 1, score: 3 }],
                fatigueScores: {
                    physical: 12,
                    emotional: 4,
                    cognitive: 5,
                    social: 2,
                    achievement: 1,
                    caregiving: 0,
                    anxiety: 3,
                    hormonal: 0,
                    chronicFatigue: 8
                },
                dominantTypes: []
            }
        ]
    }
});

describe('StorageManager', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('saves and loads activities and testHistory with Date instances preserved', () => {
        const activity = createSampleActivity();
        const settings = createSampleSettings();

        StorageManager.saveData([activity], settings);
        const loaded = StorageManager.loadData();

        expect(loaded).not.toBeNull();
        expect(loaded!.activities).toHaveLength(1);
        expect(loaded!.activities[0].createdAt).toBeInstanceOf(Date);
        expect(loaded!.activities[0].completedDates[0]).toBeInstanceOf(Date);
        expect(loaded!.activities[0].recurrence?.endDate).toBeInstanceOf(Date);
        expect(loaded!.settings.theme).toBe('dark');
        expect(loaded!.settings.testSettings.testHistory[0].completedAt).toBeInstanceOf(Date);
        expect(loaded!.settings.testSettings.testHistory[0].completedAt.toISOString()).toBe(
            '2026-02-01T12:30:00.000Z'
        );
    });

    it('round-trips exportData and importData with Date instances and allows re-saving', () => {
        const activity = createSampleActivity();
        const settings = createSampleSettings();

        const json = StorageManager.exportData([activity], settings);
        const imported = StorageManager.importData(json);

        expect(imported.activities[0].createdAt).toBeInstanceOf(Date);
        expect(imported.activities[0].completedDates[0]).toBeInstanceOf(Date);
        expect(imported.settings.testSettings.testHistory[0].completedAt).toBeInstanceOf(Date);

        // Повторное сохранение после импорта не должно падать на .toISOString()
        expect(() => StorageManager.saveData(imported.activities, imported.settings)).not.toThrow();
    });

    it('rejects malformed import JSON', () => {
        expect(() => StorageManager.importData('{invalid')).toThrow();
        expect(() => StorageManager.importData(JSON.stringify({ activities: [{ id: '1' }] }))).toThrow();
    });

    it('restores from backup when primary storage is missing or corrupted', () => {
        const activity = createSampleActivity();
        const settings = createSampleSettings();

        StorageManager.createBackup([activity], settings);
        localStorage.setItem('rest-tracker-data', '{broken json');

        const loaded = StorageManager.loadData();
        expect(loaded).not.toBeNull();
        expect(loaded!.activities[0].name).toBe('Прогулка в парке');
    });

    it('clears all storage and backup keys on clearAllData', () => {
        StorageManager.saveData([createSampleActivity()], createSampleSettings());
        StorageManager.createBackup([createSampleActivity()], createSampleSettings());
        localStorage.setItem('lastBackupTime', new Date().toISOString());
        localStorage.setItem('lastBackupReminderDismissed', new Date().toISOString());

        StorageManager.clearAllData();

        expect(localStorage.getItem('rest-tracker-data')).toBeNull();
        expect(localStorage.getItem('rest-tracker-backup')).toBeNull();
        expect(localStorage.getItem('lastBackupTime')).toBeNull();
        expect(localStorage.getItem('lastBackupReminderDismissed')).toBeNull();
    });
});
