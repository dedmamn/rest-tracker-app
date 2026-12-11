import { useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { NotificationCapabilities, Settings } from '../types';
import { NotificationManager, PWAManager } from '../utils/helpers';
import { ALL_DAYS_OF_WEEK, NotificationDB } from '../utils/notificationDB';
import { PushRelayClient, PushSyncResult, getPushRelayUrl } from '../utils/pushRelayClient';

export type NotificationDeliveryMode =
    | 'web-push'
    | 'local-fallback'
    | 'permission-needed'
    | 'ios-install-needed'
    | 'disabled';

interface UseNotificationsProps {
    settings: Settings;
    setSettings?: React.Dispatch<React.SetStateAction<Settings>>;
}

export interface UseNotificationsReturn {
    deliveryMode: NotificationDeliveryMode;
    permission: NotificationPermission;
    capabilities: NotificationCapabilities;
    relayUrl: string | null;
    isPushSubscribed: boolean;
    isSyncing: boolean;
    syncError: string | null;
    enableNotifications: () => Promise<{ granted: boolean; syncResult: PushSyncResult | null }>;
    disableNotifications: () => Promise<void>;
    syncPushSchedule: (overrideSettings?: Settings) => Promise<PushSyncResult | null>;
    sendTestNotification: () => Promise<boolean>;
    sendBackgroundTestPush: () => Promise<void>;
    getNotificationStatus: () => ReturnType<typeof NotificationManager.getNotificationStatus>;
    clearNotifications: () => void;
}

const getCurrentPermission = (): NotificationPermission => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
        return 'default';
    }
    return Notification.permission;
};

const getScheduleSignature = (settings: Settings, relayUrl: string | null): string => {
    const days =
        settings.reminderDays && settings.reminderDays.length > 0
            ? settings.reminderDays.slice().sort((a, b) => a - b)
            : ALL_DAYS_OF_WEEK;
    return JSON.stringify({
        enabled: Boolean(settings.notificationsEnabled),
        reminderTime: settings.reminderTime || '09:00',
        days,
        relayUrl: relayUrl || ''
    });
};

export const useNotifications = ({
    settings,
    setSettings
}: UseNotificationsProps): UseNotificationsReturn => {
    const capabilities = useMemo(() => PWAManager.getCapabilities(), []);
    const [permission, setPermission] = useState<NotificationPermission>(getCurrentPermission);
    const [isPushSubscribed, setIsPushSubscribed] = useState<boolean>(
        Boolean(settings.pushSettings?.lastSyncedAt && getPushRelayUrl(settings))
    );
    const [isSyncing, setIsSyncing] = useState<boolean>(false);
    const [syncError, setSyncError] = useState<string | null>(null);

    const lastSyncedSignatureRef = useRef<string>('');
    const relayUrl = getPushRelayUrl(settings);
    const reminderDaysKey = (settings.reminderDays || ALL_DAYS_OF_WEEK).join(',');

    const syncPushSchedule = useCallback(
        async (overrideSettings?: Settings): Promise<PushSyncResult | null> => {
            const targetSettings = overrideSettings || settings;
            const currentPermission = getCurrentPermission();
            setPermission(currentPermission);

            if (!targetSettings.notificationsEnabled || currentPermission !== 'granted') {
                setIsPushSubscribed(false);
                return null;
            }

            const targetRelayUrl = getPushRelayUrl(targetSettings);
            if (!targetRelayUrl) {
                setIsPushSubscribed(false);
                setSyncError(null);
                await NotificationDB.savePushMeta(null).catch(() => undefined);
                return {
                    mode: 'local-only',
                    subscribed: false,
                    synced: false
                };
            }

            setIsSyncing(true);
            setSyncError(null);

            try {
                const result = await PushRelayClient.subscribeAndSyncSchedule(targetSettings);
                const subscribed = Boolean(result.subscribed && result.synced);
                setIsPushSubscribed(subscribed);

                if (result.error) {
                    setSyncError(result.error);
                }

                if (subscribed && setSettings) {
                    const nextVapid = result.vapidPublicKey;
                    const nextSubId = result.subscriptionId;
                    setSettings((prev) => {
                        const prevPush = prev.pushSettings || {};
                        if (
                            prevPush.vapidPublicKey === nextVapid &&
                            prevPush.subscriptionId === nextSubId &&
                            prevPush.lastSyncedAt
                        ) {
                            return prev;
                        }
                        return {
                            ...prev,
                            pushSettings: {
                                ...prevPush,
                                vapidPublicKey: nextVapid,
                                subscriptionId: nextSubId,
                                lastSyncedAt: new Date().toISOString()
                            }
                        };
                    });
                }

                return result;
            } catch (error: any) {
                const message = error?.message || 'Ошибка синхронизации с Push-сервером';
                setSyncError(message);
                setIsPushSubscribed(false);
                return null;
            } finally {
                setIsSyncing(false);
            }
        },
        [settings, setSettings]
    );

    // Реакция на изменение настроек уведомлений (НИКОГДА не запрашивает permission без клика!)
    useEffect(() => {
        const currentPermission = getCurrentPermission();
        setPermission(currentPermission);

        if (!settings.notificationsEnabled) {
            NotificationManager.clearScheduled();
            if (lastSyncedSignatureRef.current !== 'disabled') {
                lastSyncedSignatureRef.current = 'disabled';
                setIsPushSubscribed(false);
                setSyncError(null);
                PushRelayClient.unsubscribeAndDeleteSchedule(settings).catch((error) => {
                    console.warn('Не удалось отключить Push-подписку:', error);
                });
            }
            return;
        }

        if (currentPermission !== 'granted') {
            NotificationManager.clearScheduled();
            setIsPushSubscribed(false);
            return;
        }

        const signature = getScheduleSignature(settings, relayUrl);
        const reminderTime = settings.reminderTime || '09:00';

        // Локальный страховочный таймер (с задержкой +2 мин если настроен Web Push)
        NotificationManager.scheduleDaily(reminderTime, settings.reminderDays, Boolean(relayUrl));

        // Проверка пропущенного уведомления (если телефон был офлайн в момент пуша)
        NotificationManager.checkMissedReminder(settings).catch((error) => {
            console.warn('Ошибка проверки пропущенных уведомлений:', error);
        });

        if (!relayUrl) {
            lastSyncedSignatureRef.current = signature;
            setIsPushSubscribed(false);
            NotificationDB.savePushMeta(null).catch(() => undefined);
            return;
        }

        if (lastSyncedSignatureRef.current !== signature) {
            lastSyncedSignatureRef.current = signature;
            syncPushSchedule(settings);
        }
    }, [
        settings.notificationsEnabled,
        settings.reminderTime,
        reminderDaysKey,
        relayUrl,
        permission,
        settings,
        syncPushSchedule
    ]);

    // Проверка пропущенных уведомлений при возврате в приложение
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (typeof document === 'undefined' || document.visibilityState !== 'visible') {
                return;
            }

            const currentPermission = getCurrentPermission();
            setPermission(currentPermission);

            if (settings.notificationsEnabled && currentPermission === 'granted') {
                NotificationManager.checkMissedReminder(settings).catch((error) => {
                    console.warn('Ошибка catch-up уведомления при возврате во вкладку:', error);
                });
            }
        };

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
            return () => {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            };
        }
    }, [settings]);

    const enableNotifications = useCallback(async () => {
        const granted = await NotificationManager.requestPermission();
        const updatedPermission = getCurrentPermission();
        setPermission(updatedPermission);

        if (!granted) {
            return { granted: false, syncResult: null };
        }

        const updatedSettings: Settings = {
            ...settings,
            notificationsEnabled: true
        };

        if (setSettings) {
            setSettings((prev) => ({
                ...prev,
                notificationsEnabled: true
            }));
        }

        lastSyncedSignatureRef.current = getScheduleSignature(updatedSettings, getPushRelayUrl(updatedSettings));
        NotificationManager.scheduleDaily(
            updatedSettings.reminderTime || '09:00',
            updatedSettings.reminderDays,
            Boolean(getPushRelayUrl(updatedSettings))
        );

        const syncResult = await syncPushSchedule(updatedSettings);
        return { granted: true, syncResult };
    }, [settings, setSettings, syncPushSchedule]);

    const disableNotifications = useCallback(async () => {
        NotificationManager.clearScheduled();
        lastSyncedSignatureRef.current = 'disabled';
        setIsPushSubscribed(false);
        setSyncError(null);

        if (setSettings) {
            setSettings((prev) => ({
                ...prev,
                notificationsEnabled: false
            }));
        }

        await PushRelayClient.unsubscribeAndDeleteSchedule(settings);
    }, [settings, setSettings]);

    const sendTestNotification = useCallback(async () => {
        const sent = await NotificationManager.sendDailyReminder('test');
        setPermission(getCurrentPermission());
        return sent;
    }, []);

    const sendBackgroundTestPush = useCallback(async () => {
        await PushRelayClient.sendRemoteTestPush(settings, 5000);
    }, [settings]);

    const getNotificationStatus = useCallback(() => {
        return NotificationManager.getNotificationStatus();
    }, []);

    const clearNotifications = useCallback(() => {
        NotificationManager.clearScheduled();
    }, []);

    let deliveryMode: NotificationDeliveryMode = 'disabled';
    if (settings.notificationsEnabled) {
        if (capabilities.requiresHomeScreenForPush) {
            deliveryMode = 'ios-install-needed';
        } else if (permission !== 'granted') {
            deliveryMode = 'permission-needed';
        } else if (isPushSubscribed && relayUrl) {
            deliveryMode = 'web-push';
        } else {
            deliveryMode = 'local-fallback';
        }
    }

    return {
        deliveryMode,
        permission,
        capabilities,
        relayUrl,
        isPushSubscribed,
        isSyncing,
        syncError,
        enableNotifications,
        disableNotifications,
        syncPushSchedule,
        sendTestNotification,
        sendBackgroundTestPush,
        getNotificationStatus,
        clearNotifications
    };
};
