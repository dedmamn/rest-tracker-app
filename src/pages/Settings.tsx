import React, { useState, useEffect } from 'react';
import {
    Box,
    Typography,
    Card,
    CardContent,
    FormControlLabel,
    Switch,
    TextField,
    Select,
    MenuItem,
    FormControl,
    InputLabel,
    Button,
    Divider,
    Alert,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    List,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Slider,
    AppBar,
    Toolbar,
    LinearProgress,
    Chip,
    Accordion,
    AccordionSummary,
    AccordionDetails,
    Stack,
    CircularProgress
} from '@mui/material';
import {
    Notifications,
    DarkMode,
    Schedule,
    DataUsage,
    CloudDownload,
    CloudUpload,
    DeleteForever,
    Info,
    Storage,
    Backup,
    Psychology,
    History,
    CheckCircle,
    ExpandMore,
    CalendarMonth,
    CloudDone,
    NotificationsActive,
    WarningAmber
} from '@mui/icons-material';
import { Settings as SettingsType, Activity, TestResult } from '../types';
import { StorageManager, getDefaultSettings, mergeWithDefaultSettings } from '../utils/storage';
import { DataFormatter, NotificationManager, PWAManager } from '../utils/helpers';
import { ALL_DAYS_OF_WEEK, NotificationDB } from '../utils/notificationDB';
import { CalendarReminderExporter } from '../utils/calendarExport';
import { PushRelayClient, getPushRelayUrl } from '../utils/pushRelayClient';
import { UseNotificationsReturn } from '../hooks/useNotifications';
import PWAInstall from '../components/PWAInstall';

const WEEKDAY_OPTIONS = [
    { value: 1, label: 'Пн' },
    { value: 2, label: 'Вт' },
    { value: 3, label: 'Ср' },
    { value: 4, label: 'Чт' },
    { value: 5, label: 'Пт' },
    { value: 6, label: 'Сб' },
    { value: 0, label: 'Вс' }
];

interface SettingsProps {
    settings: SettingsType;
    setSettings: React.Dispatch<React.SetStateAction<SettingsType>>;
    activities?: Activity[];
    setActivities?: React.Dispatch<React.SetStateAction<Activity[]>>;
    testHistory?: TestResult[];
    onOpenTest?: () => void;
    onOpenTestResult?: (result: TestResult) => void;
    notificationControl?: UseNotificationsReturn;
}

const Settings: React.FC<SettingsProps> = ({
    settings,
    setSettings,
    activities = [],
    setActivities,
    testHistory = [],
    onOpenTest,
    onOpenTestResult,
    notificationControl
}) => {
    const [exportDialogOpen, setExportDialogOpen] = useState(false);
    const [importDialogOpen, setImportDialogOpen] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [importData, setImportData] = useState('');
    const [alertMessage, setAlertMessage] = useState<{ type: 'success' | 'error' | 'info' | 'warning'; message: string } | null>(null);
    const [storageInfo, setStorageInfo] = useState(() => StorageManager.getStorageInfo());
    const [relayInput, setRelayInput] = useState<string>(
        settings.pushSettings?.pushRelayUrl || process.env.REACT_APP_PUSH_RELAY_URL || ''
    );
    const [isTestingPush, setIsTestingPush] = useState(false);

    const capabilities = notificationControl?.capabilities || PWAManager.getCapabilities();
    const currentPermission: NotificationPermission =
        notificationControl?.permission ??
        (typeof window !== 'undefined' && 'Notification' in window
            ? Notification.permission
            : 'default');
    const activeRelayUrl = notificationControl?.relayUrl ?? getPushRelayUrl(settings);
    const isSyncingPush = notificationControl?.isSyncing ?? false;
    const syncError = notificationControl?.syncError ?? null;
    const deliveryMode = notificationControl?.deliveryMode ?? (
        !settings.notificationsEnabled
            ? 'disabled'
            : capabilities.requiresHomeScreenForPush
                ? 'ios-install-needed'
                : currentPermission !== 'granted'
                    ? 'permission-needed'
                    : activeRelayUrl && settings.pushSettings?.lastSyncedAt
                        ? 'web-push'
                        : 'local-fallback'
    );
    const selectedDays =
        settings.reminderDays && settings.reminderDays.length > 0
            ? settings.reminderDays
            : ALL_DAYS_OF_WEEK;

    useEffect(() => {
        setStorageInfo(StorageManager.getStorageInfo());
    }, [activities, settings]);

    const handleSettingChange = <K extends keyof SettingsType>(key: K, value: SettingsType[K]) => {
        setSettings(prev => ({
            ...prev,
            [key]: value
        }));
    };

    const handleExportData = () => {
        try {
            const exportString = StorageManager.exportData(activities, settings);
            const dataUri = 'data:application/json;charset=utf-8,' + encodeURIComponent(exportString);
            const exportFileDefaultName = `rest-tracker-backup-${new Date().toISOString().split('T')[0]}.json`;

            const linkElement = document.createElement('a');
            linkElement.setAttribute('href', dataUri);
            linkElement.setAttribute('download', exportFileDefaultName);
            linkElement.click();

            setExportDialogOpen(false);
            setAlertMessage({ type: 'success', message: 'Данные успешно экспортированы!' });
        } catch {
            setAlertMessage({ type: 'error', message: 'Ошибка при экспорте данных' });
        }
    };

    const handleImportData = () => {
        try {
            const importedData = StorageManager.importData(importData);
            const mergedSettings = mergeWithDefaultSettings(importedData.settings);

            if (setActivities) {
                setActivities(importedData.activities);
            }
            setSettings(mergedSettings);
            StorageManager.saveData(importedData.activities, mergedSettings);

            setImportDialogOpen(false);
            setImportData('');
            setStorageInfo(StorageManager.getStorageInfo());
            setAlertMessage({ type: 'success', message: 'Данные успешно импортированы!' });
        } catch {
            setAlertMessage({ type: 'error', message: 'Ошибка импорта: неверный формат данных' });
        }
    };

    const handleDeleteAllData = () => {
        PushRelayClient.unsubscribeAndDeleteSchedule(settings).catch((error) => {
            console.warn('Ошибка отписки от Push при удалении данных:', error);
        });
        NotificationDB.clear().catch((error) => {
            console.warn('Ошибка очистки IndexedDB при удалении данных:', error);
        });
        StorageManager.clearAllData();
        if (setActivities) {
            setActivities([]);
        }
        const hasGrantedPermission = NotificationManager.isSupported()
            ? Notification.permission === 'granted'
            : false;
        setSettings({
            ...getDefaultSettings(),
            notificationsEnabled: hasGrantedPermission,
            reminderDays: ALL_DAYS_OF_WEEK.slice()
        });
        setDeleteDialogOpen(false);
        setStorageInfo(StorageManager.getStorageInfo());
        setAlertMessage({ type: 'success', message: 'Все данные удалены!' });
    };

    const handleCreateBackup = () => {
        try {
            StorageManager.createBackup(activities, settings);
            setStorageInfo(StorageManager.getStorageInfo());
            setAlertMessage({ type: 'success', message: 'Резервная копия создана!' });
        } catch {
            setAlertMessage({ type: 'error', message: 'Ошибка создания резервной копии' });
        }
    };

    const handleNotificationToggle = async (enabled: boolean) => {
        if (enabled) {
            if (!NotificationManager.isSupported()) {
                setAlertMessage({
                    type: 'error',
                    message: 'Этот браузер не поддерживает уведомления (на iOS установите приложение на экран «Домой»).'
                });
                return;
            }
            const hasPermission = notificationControl
                ? (await notificationControl.enableNotifications()).granted
                : await NotificationManager.requestPermission();
            if (!hasPermission) {
                setAlertMessage({
                    type: 'error',
                    message: 'Разрешение на уведомления не получено. Проверьте настройки браузера.'
                });
                return;
            }
            if (!notificationControl) {
                handleSettingChange('notificationsEnabled', true);
            }
            setAlertMessage({
                type: 'success',
                message: 'Уведомления включены!'
            });
            return;
        }

        if (notificationControl) {
            await notificationControl.disableNotifications();
        } else {
            handleSettingChange('notificationsEnabled', false);
            PushRelayClient.unsubscribeAndDeleteSchedule(settings).catch(() => undefined);
        }
    };

    const handleGrantNotificationPermission = async () => {
        const result = notificationControl
            ? await notificationControl.enableNotifications()
            : { granted: await NotificationManager.requestPermission(), syncResult: null };

        if (result.granted) {
            if (!notificationControl) {
                handleSettingChange('notificationsEnabled', true);
            }
            setAlertMessage({
                type: 'success',
                message: result.syncResult?.synced
                    ? 'Разрешение выдано, фоновый Web Push синхронизирован!'
                    : 'Разрешение на уведомления выдано!'
            });
        } else {
            setAlertMessage({
                type: 'error',
                message: 'Доступ к уведомлениям отклонён. Разрешите уведомления в настройках браузера или ОС.'
            });
        }
    };

    const handleToggleReminderDay = (dayValue: number) => {
        const exists = selectedDays.indexOf(dayValue) !== -1;
        if (exists && selectedDays.length <= 1) {
            setAlertMessage({
                type: 'warning',
                message: 'Должен быть выбран хотя бы один день недели для напоминаний.'
            });
            return;
        }
        const updatedDays = exists
            ? selectedDays.filter((day) => day !== dayValue)
            : selectedDays.concat(dayValue);
        handleSettingChange('reminderDays', updatedDays);
    };
    const handleTestNotification = async () => {
        if (!NotificationManager.isSupported()) {
            setAlertMessage({
                type: 'error',
                message: 'Браузер не поддерживает Notification API.'
            });
            return;
        }
        try {
            const sent = notificationControl
                ? await notificationControl.sendTestNotification()
                : await NotificationManager.sendDailyReminder('test');
            if (sent) {
                setAlertMessage({
                    type: 'success',
                    message: 'Тестовое уведомление отправлено!'
                });
            } else {
                setAlertMessage({
                    type: 'error',
                    message: 'Не удалось отправить уведомление. Разрешите уведомления в браузере.'
                });
            }
        } catch {
            setAlertMessage({
                type: 'error',
                message: 'Ошибка отправки уведомления. Проверьте разрешения в браузере.'
            });
        }
    };

    const handleBackgroundTestPush = async () => {
        setIsTestingPush(true);
        try {
            if (notificationControl) {
                await notificationControl.sendBackgroundTestPush();
            } else {
                await PushRelayClient.sendRemoteTestPush(settings, 5000);
            }
            setAlertMessage({
                type: 'info',
                message: 'Тестовый Push запланирован! Заблокируйте экран или сверните браузер — уведомление придёт через 5 секунд.'
            });
        } catch (error: any) {
            setAlertMessage({
                type: 'error',
                message: error?.message || 'Не удалось отправить фоновый Push-тест.'
            });
        } finally {
            setIsTestingPush(false);
        }
    };

    const handleExportCalendarICS = () => {
        try {
            CalendarReminderExporter.downloadICS(settings, activities);
            setAlertMessage({
                type: 'success',
                message: 'Файл календаря .ics сохранён! Откройте его, чтобы добавить офлайн-напоминание.'
            });
        } catch (error) {
            setAlertMessage({
                type: 'error',
                message: 'Не удалось создать файл календаря .ics'
            });
        }
    };

    const handleSavePushRelay = async () => {
        const trimmedUrl = relayInput.trim().replace(/\/+$/, '');
        if (trimmedUrl) {
            const isValidUrl =
                trimmedUrl.indexOf('https://') === 0 ||
                trimmedUrl.indexOf('http://localhost') === 0 ||
                trimmedUrl.indexOf('http://127.0.0.1') === 0;
            if (!isValidUrl) {
                setAlertMessage({
                    type: 'error',
                    message: 'URL Push-сервера должен начинаться с https:// (или http://localhost для отладки).'
                });
                return;
            }
        }

        const nextSettings: SettingsType = {
            ...settings,
            pushSettings: {
                ...(settings.pushSettings || {}),
                pushRelayUrl: trimmedUrl || undefined,
                lastSyncedAt: undefined,
                subscriptionId: undefined,
                vapidPublicKey: undefined
            }
        };

        setSettings(nextSettings);
        setRelayInput(trimmedUrl);

        if (!trimmedUrl) {
            await PushRelayClient.unsubscribeAndDeleteSchedule(settings).catch(() => undefined);
            setAlertMessage({
                type: 'info',
                message: 'Push-сервер отключён. Используется локальный режим уведомлений.'
            });
            return;
        }

        if (nextSettings.notificationsEnabled && currentPermission === 'granted') {
            try {
                const result = notificationControl
                    ? await notificationControl.syncPushSchedule(nextSettings)
                    : await PushRelayClient.subscribeAndSyncSchedule(nextSettings);

                if (result && result.synced) {
                    setAlertMessage({
                        type: 'success',
                        message: 'Push-сервер подключён и расписание успешно синхронизировано!'
                    });
                } else {
                    setAlertMessage({
                        type: 'warning',
                        message: result?.error || 'Настройки сохранены, но синхронизация не завершена.'
                    });
                }
            } catch (error: any) {
                setAlertMessage({
                    type: 'error',
                    message: error?.message || 'Не удалось подключиться к Push-серверу.'
                });
            }
        } else {
            setAlertMessage({
                type: 'success',
                message: 'URL Push-сервера сохранён. Выдайте разрешение на уведомления для синхронизации.'
            });
        }
    };

    const handleCheckNotificationStatus = () => {
        const status = NotificationManager.getNotificationStatus();
        if (!status.supported) {
            setAlertMessage({
                type: 'error',
                message: '⚠️ Notification API не поддерживается в текущем браузере/режиме.'
            });
            return;
        }

        const nextInfo = settings.reminderTime
            ? NotificationManager.getNextReminderInfo(settings.reminderTime)
            : null;

        let message = '';
        const channelLabel =
            deliveryMode === 'web-push'
                ? 'канал: фоновый Web Push + локальный резерв'
                : 'канал: локальный таймер/при открытии';

        switch (status.permission) {
            case 'granted':
                if (status.scheduled && nextInfo) {
                    const hoursUntil = Math.round(nextInfo.timeUntilNext / (1000 * 60 * 60));
                    message = `✅ Уведомления разрешены (${channelLabel}). Напоминание в ${settings.reminderTime}, следующее через ~${hoursUntil}ч`;
                } else {
                    message = `✅ Уведомления разрешены (${channelLabel}), расписание активируется автоматически.`;
                }
                break;
            case 'denied':
                message = '❌ Уведомления заблокированы. Разрешите в настройках браузера.';
                break;
            case 'default':
                message = '⚠️ Разрешение на уведомления не запрошено. Нажмите «Разрешить уведомления».';
                break;
        }

        setAlertMessage({
            type: status.permission === 'granted' ? 'success' : 'error',
            message
        });
    };

    return (
        <Box sx={{ pb: 10 }}>
            <AppBar
                position="sticky"
                color="transparent"
                elevation={0}
                sx={{
                    backdropFilter: 'blur(8px)',
                    backgroundColor: (theme) => theme.palette.mode === 'dark'
                        ? 'rgba(18, 18, 18, 0.9)'
                        : 'rgba(255, 255, 255, 0.9)',
                    borderBottom: (theme) => `1px solid ${theme.palette.divider}`
                }}
            >
                <Toolbar>
                    <Typography variant="h5" component="h1" sx={{ fontWeight: 700, color: 'text.primary' }}>
                        Настройки
                    </Typography>
                </Toolbar>
            </AppBar>

            <Box sx={{ p: 2 }}>
                {alertMessage && (
                    <Alert
                        severity={alertMessage.type}
                        onClose={() => setAlertMessage(null)}
                        sx={{ mb: 2 }}
                    >
                        {alertMessage.message}
                    </Alert>
                )}

                {/* Основные настройки */}
                <Card sx={{ mb: 2 }}>
                    <CardContent>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                            <Typography variant="h6" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Notifications color="primary" />
                                Уведомления и напоминания
                            </Typography>

                            {isSyncingPush ? (
                                <Chip
                                    size="small"
                                    icon={<CircularProgress size={14} />}
                                    label="Синхронизация..."
                                    variant="outlined"
                                />
                            ) : deliveryMode === 'web-push' ? (
                                <Chip
                                    size="small"
                                    color="success"
                                    icon={<CloudDone />}
                                    label="Фоновый Web Push активен"
                                />
                            ) : deliveryMode === 'local-fallback' ? (
                                <Chip
                                    size="small"
                                    color="info"
                                    label="Локальный режим (без Push-сервера)"
                                />
                            ) : deliveryMode === 'permission-needed' ? (
                                <Chip
                                    size="small"
                                    color="warning"
                                    label="Требуется разрешение браузера"
                                />
                            ) : deliveryMode === 'ios-install-needed' ? (
                                <Chip
                                    size="small"
                                    color="warning"
                                    label="Установите PWA на экран «Домой»"
                                />
                            ) : (
                                <Chip
                                    size="small"
                                    label="Отключены"
                                    variant="outlined"
                                />
                            )}
                        </Box>

                        {capabilities.requiresHomeScreenForPush && (
                            <Alert
                                severity="warning"
                                icon={<WarningAmber />}
                                sx={{ mb: 2 }}
                                action={
                                    <Button
                                        color="inherit"
                                        size="small"
                                        onClick={handleExportCalendarICS}
                                    >
                                        В Календарь
                                    </Button>
                                }
                            >
                                На iPhone/iPad фоновые Push-уведомления работают только после установки приложения: нажмите «Поделиться» → «На экран „Домой“». Или добавьте напоминание в системный Календарь (.ics).
                            </Alert>
                        )}

                        {settings.notificationsEnabled && currentPermission !== 'granted' && (
                            <Alert
                                severity={currentPermission === 'denied' ? 'error' : 'info'}
                                sx={{ mb: 2 }}
                                action={
                                    currentPermission !== 'denied' ? (
                                        <Button
                                            color="primary"
                                            size="small"
                                            variant="contained"
                                            onClick={handleGrantNotificationPermission}
                                        >
                                            Разрешить уведомления
                                        </Button>
                                    ) : undefined
                                }
                            >
                                {currentPermission === 'denied'
                                    ? 'Уведомления заблокированы в браузере. Разрешите их в настройках сайта (иконка замка рядом с адресом), чтобы получать напоминания.'
                                    : 'Нажмите «Разрешить уведомления», чтобы браузер и телефон могли показывать напоминания об отдыхе.'}
                            </Alert>
                        )}

                        {syncError && settings.notificationsEnabled && (
                            <Alert severity="warning" sx={{ mb: 2 }}>
                                Фоновый Push-сервер временно недоступен ({syncError}). Локальные напоминания в открытом приложении продолжают работать.
                            </Alert>
                        )}
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={settings.notificationsEnabled}
                                    onChange={(e) => handleNotificationToggle(e.target.checked)}
                                />
                            }
                            label="Включить уведомления"
                            sx={{ mb: 2 }}
                        />

                        {settings.notificationsEnabled && (
                            <>
                                <TextField
                                    label="Время напоминаний"
                                    type="time"
                                    value={settings.reminderTime || '09:00'}
                                    onChange={(e) => handleSettingChange('reminderTime', e.target.value)}
                                    fullWidth
                                    InputLabelProps={{ shrink: true }}
                                    helperText="Ежедневное локальное напоминание (работает при открытом приложении)"
                                    sx={{ mb: 2 }}
                                />

                                <Box sx={{ mb: 2 }}>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                                        Дни недели для напоминаний
                                    </Typography>
                                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                        {WEEKDAY_OPTIONS.map((day) => {
                                            const isSelected = selectedDays.indexOf(day.value) !== -1;
                                            return (
                                                <Chip
                                                    key={day.value}
                                                    label={day.label}
                                                    size="small"
                                                    clickable
                                                    color={isSelected ? 'primary' : 'default'}
                                                    variant={isSelected ? 'filled' : 'outlined'}
                                                    onClick={() => handleToggleReminderDay(day.value)}
                                                />
                                            );
                                        })}
                                    </Stack>
                                </Box>

                                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        onClick={handleTestNotification}
                                        startIcon={<Notifications />}
                                    >
                                        Тест уведомления
                                    </Button>

                                    <Button
                                        size="small"
                                        variant="outlined"
                                        color="secondary"
                                        onClick={handleBackgroundTestPush}
                                        disabled={!activeRelayUrl || currentPermission !== 'granted' || isTestingPush}
                                        startIcon={<NotificationsActive />}
                                    >
                                        {isTestingPush ? 'Отправка...' : 'Тест в фоне (5 сек)'}
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        onClick={handleCheckNotificationStatus}
                                        startIcon={<Info />}
                                    >
                                        Статус
                                    </Button>

                                    <Button
                                        size="small"
                                        variant="outlined"
                                        onClick={handleExportCalendarICS}
                                        startIcon={<CalendarMonth />}
                                    >
                                        В Календарь (.ics)
                                    </Button>
                                </Box>

                                <Accordion variant="outlined">
                                    <AccordionSummary expandIcon={<ExpandMore />}>
                                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                                            Настройка Push-сервера (облачный будильник)
                                        </Typography>
                                    </AccordionSummary>
                                    <AccordionDetails>
                                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
                                            Сервер хранит только анонимный токен браузера и время будильника; все ваши активности остаются только на устройстве.
                                        </Typography>
                                        <TextField
                                            label="URL Push-сервера"
                                            placeholder="https://<project-ref>.supabase.co/functions/v1/push-relay"
                                            helperText="Можно указать URL Supabase проекта (https://<ref>.supabase.co) или полный адрес Edge Function"
                                            value={relayInput}
                                            onChange={(e) => setRelayInput(e.target.value)}
                                            fullWidth
                                            size="small"
                                            sx={{ mb: 1.5 }}
                                        />
                                        <Button
                                            size="small"
                                            variant="contained"
                                            onClick={handleSavePushRelay}
                                            disabled={isSyncingPush}
                                        >
                                            Сохранить и синхронизировать
                                        </Button>
                                    </AccordionDetails>
                                </Accordion>
                            </>
                        )}
                    </CardContent>
                </Card>

                {/* Настройки интерфейса */}
                <Card sx={{ mb: 2 }}>
                    <CardContent>
                        <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                            <DarkMode color="primary" />
                            Интерфейс
                        </Typography>

                        <FormControl fullWidth sx={{ mb: 2 }}>
                            <InputLabel>Тема оформления</InputLabel>
                            <Select
                                value={settings.theme}
                                onChange={(e) => handleSettingChange('theme', e.target.value as 'light' | 'dark')}
                                label="Тема оформления"
                            >
                                <MenuItem value="light">Светлая</MenuItem>
                                <MenuItem value="dark">Тёмная</MenuItem>
                            </Select>
                        </FormControl>
                    </CardContent>
                </Card>

                {/* Настройки активностей */}
                <Card sx={{ mb: 2 }}>
                    <CardContent>
                        <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Schedule color="primary" />
                            Активности
                        </Typography>

                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            Продолжительность активности по умолчанию: {settings.defaultActivityDuration} минут
                        </Typography>
                        <Slider
                            value={settings.defaultActivityDuration}
                            onChange={(_, value) => handleSettingChange('defaultActivityDuration', value as number)}
                            min={5}
                            max={120}
                            step={5}
                            marks={[
                                { value: 15, label: '15 мин' },
                                { value: 30, label: '30 мин' },
                                { value: 60, label: '1 час' },
                                { value: 120, label: '2 часа' }
                            ]}
                            valueLabelDisplay="auto"
                            sx={{ mt: 2 }}
                        />
                    </CardContent>
                </Card>

                {/* Данные и резервное копирование */}
                <Card sx={{ mb: 2 }}>
                    <CardContent>
                        <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                            <DataUsage color="primary" />
                            Данные и резервное копирование
                        </Typography>

                        <Box sx={{ mb: 3 }}>
                            <Typography variant="subtitle2" sx={{ mb: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Storage fontSize="small" />
                                Использование хранилища
                            </Typography>
                            <LinearProgress
                                variant="determinate"
                                value={Math.min(storageInfo.percentage, 100)}
                                sx={{ mb: 1, height: 8, borderRadius: 4 }}
                                color={storageInfo.percentage > 80 ? 'error' : storageInfo.percentage > 60 ? 'warning' : 'primary'}
                            />
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                                <Typography variant="caption">
                                    {DataFormatter.formatBytes(storageInfo.used)} использовано
                                </Typography>
                                <Typography variant="caption">
                                    {DataFormatter.formatBytes(storageInfo.total)} всего
                                </Typography>
                            </Box>
                            <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
                                <Chip
                                    label={`${activities.length} активностей`}
                                    size="small"
                                    color="primary"
                                    variant="outlined"
                                />
                                <Chip
                                    label={`${storageInfo.percentage.toFixed(1)}% заполнено`}
                                    size="small"
                                    color={storageInfo.percentage > 80 ? 'error' : 'default'}
                                    variant="outlined"
                                />
                            </Box>
                        </Box>

                        <List disablePadding>
                            <ListItem disablePadding sx={{ mb: 1 }}>
                                <ListItemButton onClick={handleCreateBackup} sx={{ borderRadius: 1 }}>
                                    <ListItemIcon>
                                        <Backup color="primary" />
                                    </ListItemIcon>
                                    <ListItemText
                                        primary="Создать резервную копию"
                                        secondary="Сохранить текущие данные локально"
                                    />
                                </ListItemButton>
                            </ListItem>

                            <ListItem disablePadding sx={{ mb: 1 }}>
                                <ListItemButton onClick={() => setExportDialogOpen(true)} sx={{ borderRadius: 1 }}>
                                    <ListItemIcon>
                                        <CloudDownload color="success" />
                                    </ListItemIcon>
                                    <ListItemText
                                        primary="Экспорт данных"
                                        secondary="Сохранить все данные в файл"
                                    />
                                </ListItemButton>
                            </ListItem>

                            <ListItem disablePadding sx={{ mb: 1 }}>
                                <ListItemButton onClick={() => setImportDialogOpen(true)} sx={{ borderRadius: 1 }}>
                                    <ListItemIcon>
                                        <CloudUpload color="info" />
                                    </ListItemIcon>
                                    <ListItemText
                                        primary="Импорт данных"
                                        secondary="Восстановить данные из файла"
                                    />
                                </ListItemButton>
                            </ListItem>

                            <Divider sx={{ my: 1 }} />

                            <ListItem disablePadding>
                                <ListItemButton onClick={() => setDeleteDialogOpen(true)} sx={{ borderRadius: 1 }}>
                                    <ListItemIcon>
                                        <DeleteForever color="error" />
                                    </ListItemIcon>
                                    <ListItemText
                                        primary="Удалить все данные"
                                        secondary="Очистить все активности и настройки"
                                    />
                                </ListItemButton>
                            </ListItem>
                        </List>
                    </CardContent>
                </Card>

                {/* История тестов на усталость */}
                {testHistory && testHistory.length > 0 && (
                    <Card sx={{ mb: 2 }}>
                        <CardContent>
                            <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Psychology color="primary" />
                                История тестов на усталость
                            </Typography>

                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                                Пройдено тестов: {testHistory.length}
                            </Typography>

                            <List>
                                {onOpenTest && (
                                    <ListItem disablePadding sx={{ mb: 1 }}>
                                        <ListItemButton
                                            onClick={onOpenTest}
                                            sx={{
                                                borderRadius: 2,
                                                bgcolor: 'action.selected',
                                                '&:hover': { bgcolor: 'action.focus' }
                                            }}
                                        >
                                            <ListItemIcon>
                                                <Psychology color="primary" />
                                            </ListItemIcon>
                                            <ListItemText
                                                primary="Пройти тест заново"
                                                secondary="Определить текущие типы усталости"
                                            />
                                        </ListItemButton>
                                    </ListItem>
                                )}

                                {testHistory.slice(0, 3).map((result) => (
                                    <ListItem key={result.id} disablePadding sx={{ mb: 1 }}>
                                        <ListItemButton
                                            onClick={() => onOpenTestResult?.(result)}
                                            sx={{ borderRadius: 2 }}
                                        >
                                            <ListItemIcon>
                                                <History color="action" />
                                            </ListItemIcon>
                                            <ListItemText
                                                primary={`Тест от ${new Intl.DateTimeFormat('ru-RU', {
                                                    day: 'numeric',
                                                    month: 'short',
                                                    hour: '2-digit',
                                                    minute: '2-digit'
                                                }).format(new Date(result.completedAt))}`}
                                                secondary={
                                                    result.dominantTypes.length > 0
                                                        ? `Доминирующие типы: ${result.dominantTypes.slice(0, 2).map(t => t.name).join(', ')}`
                                                        : 'Без значимых типов усталости'
                                                }
                                            />
                                            {result.dominantTypes.length > 0 && (
                                                <CheckCircle color="success" />
                                            )}
                                        </ListItemButton>
                                    </ListItem>
                                ))}

                                {testHistory.length > 3 && (
                                    <Typography variant="caption" color="text.secondary" sx={{ ml: 2 }}>
                                        И еще {testHistory.length - 3} результатов...
                                    </Typography>
                                )}
                            </List>
                        </CardContent>
                    </Card>
                )}

                {/* PWA функции */}
                <Card sx={{ mb: 2 }}>
                    <CardContent>
                        <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                            📱 Установка приложения
                        </Typography>
                        <PWAInstall />
                    </CardContent>
                </Card>

                {/* Информация о приложении */}
                <Card>
                    <CardContent>
                        <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Info color="primary" />
                            О приложении
                        </Typography>

                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            <strong>Трекер отдыха</strong> v1.0.0 (PWA)
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            Приложение для отслеживания активностей отдыха и поддержания баланса между работой и личной жизнью.
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            Данные хранятся локально в вашем браузере.
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            ✅ Работает офлайн | ✅ Можно установить как приложение | ✅ Быстрая загрузка
                        </Typography>
                    </CardContent>
                </Card>
            </Box>

            {/* Диалог экспорта */}
            <Dialog open={exportDialogOpen} onClose={() => setExportDialogOpen(false)}>
                <DialogTitle>Экспорт данных</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" sx={{ mb: 2 }}>
                        Будет создан файл с резервной копией всех ваших активностей и настроек.
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setExportDialogOpen(false)}>Отмена</Button>
                    <Button onClick={handleExportData} variant="contained">Экспортировать</Button>
                </DialogActions>
            </Dialog>

            {/* Диалог импорта */}
            <Dialog open={importDialogOpen} onClose={() => setImportDialogOpen(false)} maxWidth="sm" fullWidth>
                <DialogTitle>Импорт данных</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" sx={{ mb: 2 }}>
                        Вставьте содержимое файла резервной копии:
                    </Typography>
                    <TextField
                        multiline
                        rows={6}
                        fullWidth
                        value={importData}
                        onChange={(e) => setImportData(e.target.value)}
                        placeholder="Вставьте JSON-данные здесь..."
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setImportDialogOpen(false)}>Отмена</Button>
                    <Button
                        onClick={handleImportData}
                        variant="contained"
                        disabled={!importData.trim()}
                    >
                        Импортировать
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Диалог удаления всех данных */}
            <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)}>
                <DialogTitle>Удалить все данные?</DialogTitle>
                <DialogContent>
                    <Typography variant="body2" color="error">
                        Это действие необратимо! Все ваши активности и настройки будут безвозвратно удалены.
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDeleteDialogOpen(false)}>Отмена</Button>
                    <Button onClick={handleDeleteAllData} color="error" variant="contained">
                        Удалить все
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
};

export default Settings;
