import { describe, it, expect } from '@jest/globals';
import { Activity, ActivityType } from '../types';
import {
    toggleActivityCompletionToday,
    isActivityScheduledForDate,
    getActivityTypeByName,
    NotificationManager
} from './helpers';

const makeActivity = (overrides: Partial<Activity> = {}): Activity => ({
    id: '1',
    type: ActivityType.PHYSICAL,
    name: 'Ходьба',
    createdAt: new Date('2026-01-05T09:00:00.000Z'), // понедельник
    completedDates: [],
    isActive: true,
    ...overrides
});

describe('activity and notification helpers', () => {
    it('toggles today completion on and off without losing previous days', () => {
        const yesterday = new Date('2026-04-01T10:00:00.000Z');
        const today = new Date('2026-04-02T10:00:00.000Z');
        const initial = [makeActivity({ completedDates: [yesterday] })];

        const afterComplete = toggleActivityCompletionToday(initial, '1', today);
        expect(afterComplete[0].completedDates).toHaveLength(2);

        const afterUncomplete = toggleActivityCompletionToday(afterComplete, '1', today);
        expect(afterUncomplete[0].completedDates).toHaveLength(1);
        expect(afterUncomplete[0].completedDates[0].toISOString()).toBe(yesterday.toISOString());
    });

    it('evaluates daily, weekly, monthly, endDate and inactive recurrence rules', () => {
        const dailyEveryTwo = makeActivity({
            createdAt: new Date(2026, 0, 1),
            recurrence: { frequency: 'daily', interval: 2 }
        });
        expect(isActivityScheduledForDate(dailyEveryTwo, new Date(2026, 0, 1))).toBe(true);
        expect(isActivityScheduledForDate(dailyEveryTwo, new Date(2026, 0, 2))).toBe(false);
        expect(isActivityScheduledForDate(dailyEveryTwo, new Date(2026, 0, 3))).toBe(true);

        const weekly = makeActivity({
            createdAt: new Date(2026, 0, 5),
            recurrence: {
                frequency: 'weekly',
                interval: 1,
                daysOfWeek: [1, 3], // Пн, Ср
                endDate: new Date(2026, 0, 10)
            }
        });
        expect(isActivityScheduledForDate(weekly, new Date(2026, 0, 7))).toBe(true); // Ср
        expect(isActivityScheduledForDate(weekly, new Date(2026, 0, 8))).toBe(false); // Чт
        expect(isActivityScheduledForDate(weekly, new Date(2026, 0, 12))).toBe(false); // После endDate

        const monthly = makeActivity({
            createdAt: new Date(2026, 0, 15),
            recurrence: { frequency: 'monthly', interval: 1 }
        });
        expect(isActivityScheduledForDate(monthly, new Date(2026, 1, 15))).toBe(true);
        expect(isActivityScheduledForDate(monthly, new Date(2026, 1, 16))).toBe(false);

        const archived = makeActivity({
            isActive: false,
            recurrence: { frequency: 'daily', interval: 1 }
        });
        expect(isActivityScheduledForDate(archived, new Date(2026, 0, 5))).toBe(false);
    });

    it('resolves predefined and parenthesized test recommendation names to accurate categories', () => {
        expect(getActivityTypeByName('Теплые ванны (с солью/маслами и простые)')).toBe(ActivityType.PHYSICAL);
        expect(getActivityTypeByName('Ведение дневника чувств')).toBe(ActivityType.EMOTIONAL);
        expect(getActivityTypeByName('Наблюдение за звездами')).toBe(ActivityType.SPIRITUAL);
        expect(getActivityTypeByName('Прогулка в парке')).toBe(ActivityType.OUTDOOR);
    });

    it('handles missing window.Notification safely without throwing', async () => {
        const originalNotification = (window as any).Notification;
        delete (window as any).Notification;

        try {
            const status = NotificationManager.getNotificationStatus();
            expect(status.supported).toBe(false);
            expect(status.permission).toBe('denied');
            await expect(NotificationManager.requestPermission()).resolves.toBe(false);
        } finally {
            (window as any).Notification = originalNotification;
        }
    });
});
