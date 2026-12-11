import React, { useState, useEffect } from 'react';
import { Box, Button, Alert, Snackbar, Typography, Card, CardContent, Chip } from '@mui/material';
import { Download, Wifi, WifiOff, Apple, Android, Share } from '@mui/icons-material';
import { usePWA } from '../hooks/usePWA';

const PWAInstall: React.FC = () => {
    const {
        isInstallable,
        isInstalled,
        isOnline,
        isUpdateAvailable,
        isIOS,
        isAndroid,
        isSafari,
        isChrome,
        isMobile,
        installPWA,
        updatePWA
    } = usePWA();

    const [showOfflineAlert, setShowOfflineAlert] = useState(false);
    const [dismissedUpdate, setDismissedUpdate] = useState(false);

    useEffect(() => {
        if (!isOnline) {
            setShowOfflineAlert(true);
        }
    }, [isOnline]);

    const shouldShowMobileInstructions = !isInstalled && !isInstallable && isMobile;

    const getInstallInstructions = () => {
        if (isIOS && isSafari) {
            return {
                title: 'Установка на iPhone/iPad',
                icon: <Apple />,
                steps: [
                    'Нажмите кнопку "Поделиться" внизу экрана',
                    'Выберите "На экран "Домой""',
                    'Нажмите "Добавить" в правом верхнем углу'
                ]
            };
        }

        if (isAndroid) {
            return {
                title: 'Установка на Android',
                icon: <Android />,
                steps: [
                    'Откройте меню браузера (⋮)',
                    'Выберите "Добавить на главный экран"',
                    'Нажмите "Установить" или "Добавить"'
                ]
            };
        }

        return null;
    };

    const instructions = getInstallInstructions();

    return (
        <Box>
            {isInstalled && (
                <Alert severity="success" sx={{ mb: 2 }}>
                    <Typography variant="body2">
                        🎉 Приложение успешно установлено!
                    </Typography>
                </Alert>
            )}

            {isInstallable && (
                <Button
                    variant="contained"
                    color="primary"
                    startIcon={<Download />}
                    onClick={installPWA}
                    fullWidth
                    sx={{ mb: 2, py: 1.5 }}
                >
                    Установить приложение
                </Button>
            )}

            {shouldShowMobileInstructions && instructions && (
                <Card sx={{ mb: 2, bgcolor: 'action.hover' }}>
                    <CardContent>
                        <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
                            {instructions.icon}
                            <Typography variant="h6" sx={{ ml: 1, color: 'primary.main' }}>
                                {instructions.title}
                            </Typography>
                        </Box>

                        <Typography variant="body2" sx={{ mb: 2, color: 'text.secondary' }}>
                            Установите приложение на домашний экран для лучшего опыта:
                        </Typography>

                        <Box component="ol" sx={{ pl: 2, m: 0 }}>
                            {instructions.steps.map((step, index) => (
                                <Box component="li" key={index} sx={{ mb: 1 }}>
                                    <Typography variant="body2">{step}</Typography>
                                </Box>
                            ))}
                        </Box>

                        {isIOS && (
                            <Box sx={{ mt: 2 }}>
                                <Chip
                                    icon={<Share />}
                                    label="Найдите кнопку поделиться"
                                    size="small"
                                    variant="outlined"
                                    color="primary"
                                />
                            </Box>
                        )}
                    </CardContent>
                </Card>
            )}

            {process.env.NODE_ENV === 'development' && (
                <Card sx={{ mb: 2, bgcolor: 'background.default' }}>
                    <CardContent>
                        <Typography variant="subtitle2" gutterBottom>
                            Информация об устройстве:
                        </Typography>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                            {isIOS && <Chip label="iOS" size="small" />}
                            {isAndroid && <Chip label="Android" size="small" />}
                            {isSafari && <Chip label="Safari" size="small" />}
                            {isChrome && <Chip label="Chrome" size="small" />}
                            {isInstalled && <Chip label="PWA Mode" size="small" color="success" />}
                            {isInstallable && <Chip label="Installable" size="small" color="primary" />}
                        </Box>
                    </CardContent>
                </Card>
            )}

            <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
                {isOnline ? (
                    <Wifi color="success" sx={{ mr: 1 }} />
                ) : (
                    <WifiOff color="error" sx={{ mr: 1 }} />
                )}
                <Typography variant="body2" color={isOnline ? 'success.main' : 'error.main'}>
                    {isOnline ? 'В сети' : 'Офлайн режим'}
                </Typography>
            </Box>

            <Snackbar
                open={showOfflineAlert && !isOnline}
                autoHideDuration={6000}
                onClose={() => setShowOfflineAlert(false)}
            >
                <Alert severity="info" onClose={() => setShowOfflineAlert(false)}>
                    Приложение работает в офлайн режиме. Ваши данные сохраняются локально.
                </Alert>
            </Snackbar>

            <Snackbar
                open={isUpdateAvailable && !dismissedUpdate}
                onClose={() => setDismissedUpdate(true)}
            >
                <Alert
                    severity="info"
                    action={
                        <Button color="inherit" size="small" onClick={updatePWA}>
                            Обновить
                        </Button>
                    }
                >
                    Доступна новая версия приложения
                </Alert>
            </Snackbar>
        </Box>
    );
};

export default PWAInstall;
