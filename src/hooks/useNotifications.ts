import { useEffect, useCallback } from 'react';
import { Settings } from '../types';
import { NotificationManager } from '../utils/helpers';

interface UseNotificationsProps {
    settings: Settings;
}

export const useNotifications = ({ settings }: UseNotificationsProps) => {
    useEffect(() => {
        if (settings.notificationsEnabled && settings.reminderTime) {
            NotificationManager.requestPermission().then(hasPermission => {
                if (hasPermission) {
                    NotificationManager.scheduleDaily(settings.reminderTime!);
                }
            });
        } else {
            NotificationManager.clearScheduled();
        }
    }, [settings.notificationsEnabled, settings.reminderTime]);

    const sendTestNotification = useCallback(async () => {
        await NotificationManager.sendDailyReminder();
    }, []);

    const getNotificationStatus = useCallback(() => {
        return NotificationManager.getNotificationStatus();
    }, []);

    const clearNotifications = useCallback(() => {
        NotificationManager.clearScheduled();
    }, []);

    return {
        sendTestNotification,
        getNotificationStatus,
        clearNotifications
    };
};
