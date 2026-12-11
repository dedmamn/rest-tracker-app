import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PWAStatus {
    isInstallable: boolean;
    isInstalled: boolean;
    isOnline: boolean;
    isUpdateAvailable: boolean;
    isIOS: boolean;
    isAndroid: boolean;
    isSafari: boolean;
    isChrome: boolean;
    isMobile: boolean;
}

const getDeviceFlags = () => {
    const userAgent = navigator.userAgent;
    const isIOS = /iPad|iPhone|iPod/.test(userAgent);
    const isAndroid = /Android/.test(userAgent);
    const isSafari = /Safari/.test(userAgent) && !/Chrome/.test(userAgent);
    const isChrome = /Chrome/.test(userAgent);

    return {
        isIOS,
        isAndroid,
        isSafari,
        isChrome,
        isMobile: isIOS || isAndroid
    };
};

export const usePWA = () => {
    const [deviceFlags] = useState(getDeviceFlags);
    const [pwaStatus, setPWAStatus] = useState<PWAStatus>({
        isInstallable: false,
        isInstalled: false,
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        isUpdateAvailable: false,
        ...deviceFlags
    });

    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

    useEffect(() => {
        const checkInstallStatus = () => {
            const isInstalled =
                window.matchMedia('(display-mode: standalone)').matches ||
                (window.navigator as any).standalone === true ||
                document.referrer.includes('android-app://');

            setPWAStatus(prev => ({ ...prev, isInstalled }));
        };

        const handleBeforeInstallPrompt = (e: Event) => {
            e.preventDefault();
            setDeferredPrompt(e as BeforeInstallPromptEvent);
            setPWAStatus(prev => ({ ...prev, isInstallable: true }));
        };

        const handleOnline = () => setPWAStatus(prev => ({ ...prev, isOnline: true }));
        const handleOffline = () => setPWAStatus(prev => ({ ...prev, isOnline: false }));
        const handleSWUpdate = () => setPWAStatus(prev => ({ ...prev, isUpdateAvailable: true }));

        checkInstallStatus();

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        window.addEventListener('swUpdate', handleSWUpdate);

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('controllerchange', handleSWUpdate);

            navigator.serviceWorker.ready.then(registration => {
                if (registration.waiting) {
                    handleSWUpdate();
                }

                registration.addEventListener('updatefound', () => {
                    const newWorker = registration.installing;
                    if (!newWorker) return;
                    newWorker.addEventListener('statechange', () => {
                        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            handleSWUpdate();
                        }
                    });
                });
            }).catch(() => undefined);
        }

        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            window.removeEventListener('swUpdate', handleSWUpdate);
            if ('serviceWorker' in navigator) {
                navigator.serviceWorker.removeEventListener('controllerchange', handleSWUpdate);
            }
        };
    }, []);

    const installPWA = useCallback(async () => {
        if (!deferredPrompt) return;

        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;

        setDeferredPrompt(null);
        setPWAStatus(prev => ({
            ...prev,
            isInstallable: false,
            isInstalled: outcome === 'accepted' ? true : prev.isInstalled
        }));
    }, [deferredPrompt]);

    const applyUpdate = useCallback(() => {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.ready.then(registration => {
                if (registration.waiting) {
                    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                } else {
                    registration.update();
                }
            }).finally(() => {
                window.location.reload();
            });
        } else {
            window.location.reload();
        }
    }, []);

    return {
        ...pwaStatus,
        installPWA,
        updatePWA: applyUpdate
    };
};
