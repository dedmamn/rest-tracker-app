import { useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { TestAnswer, TestResult, Settings, Activity, ActivityType } from '../types';
import { createTestResult } from '../utils/testUtils';
import { getActivityTypeByName } from '../utils/helpers';

interface UseTestManagerProps {
    settings: Settings;
    setSettings: React.Dispatch<React.SetStateAction<Settings>>;
    activities?: Activity[];
    addActivity?: (activity: Omit<Activity, 'id'>) => void;
}

interface UseTestManagerReturn {
    isTestModalOpen: boolean;
    isResultsModalOpen: boolean;
    currentTestResult: TestResult | null;
    testHistory: TestResult[];
    shouldShowFirstTimePopup: boolean;
    openTestModal: () => void;
    closeTestModal: () => void;
    openResultsModal: (result: TestResult) => void;
    closeResultsModal: () => void;
    completeTest: (answers: TestAnswer[]) => void;
    markFirstTestCompleted: () => void;
    addRecommendedActivities: (recommended: Partial<Activity>[]) => number;
}

const VALID_ACTIVITY_TYPES = new Set<string>(Object.values(ActivityType));

export const useTestManager = ({
    settings,
    setSettings,
    activities = [],
    addActivity
}: UseTestManagerProps): UseTestManagerReturn => {
    const [isTestModalOpen, setIsTestModalOpen] = useState(false);
    const [isResultsModalOpen, setIsResultsModalOpen] = useState(false);
    const [currentTestResult, setCurrentTestResult] = useState<TestResult | null>(null);

    const testHistory = settings?.testSettings?.testHistory || [];
    const shouldShowFirstTimePopup = settings?.testSettings
        ? !settings.testSettings.hasCompletedFirstTest && settings.testSettings.showTestReminderPopup
        : false;

    const openTestModal = useCallback(() => {
        setIsTestModalOpen(true);
    }, []);

    const closeTestModal = useCallback(() => {
        setIsTestModalOpen(false);
    }, []);

    const openResultsModal = useCallback((result: TestResult) => {
        setCurrentTestResult(result);
        setIsResultsModalOpen(true);
    }, []);

    const closeResultsModal = useCallback(() => {
        setIsResultsModalOpen(false);
        setCurrentTestResult(null);
    }, []);

    const completeTest = useCallback((answers: TestAnswer[]) => {
        const testResultData = createTestResult(answers);
        const testResult: TestResult = {
            id: uuidv4(),
            ...testResultData
        };

        setSettings(prev => ({
            ...prev,
            testSettings: {
                ...(prev?.testSettings || {}),
                hasCompletedFirstTest: true,
                showTestReminderPopup: false,
                testHistory: [testResult, ...(prev?.testSettings?.testHistory || [])]
            }
        }));

        setIsTestModalOpen(false);
        openResultsModal(testResult);
    }, [setSettings, openResultsModal]);

    const markFirstTestCompleted = useCallback(() => {
        setSettings(prev => ({
            ...prev,
            testSettings: {
                ...(prev?.testSettings || {}),
                hasCompletedFirstTest: true,
                showTestReminderPopup: false
            }
        }));
    }, [setSettings]);

    const addRecommendedActivities = useCallback((recommended: Partial<Activity>[]): number => {
        if (!addActivity) return 0;

        const existingNames = new Set(
            activities.map(item => item.name.trim().toLowerCase())
        );

        let addedCount = 0;

        recommended.forEach(activityData => {
            const name = (activityData.name || 'Рекомендованная активность').trim();
            const normalizedName = name.toLowerCase();

            if (existingNames.has(normalizedName)) {
                return;
            }
            existingNames.add(normalizedName);

            const activityType = activityData.type && VALID_ACTIVITY_TYPES.has(activityData.type)
                ? activityData.type
                : getActivityTypeByName(name);

            const newActivity: Omit<Activity, 'id'> = {
                type: activityType,
                name,
                description: activityData.description || 'Импортировано из результатов теста на усталость',
                duration: activityData.duration || settings.defaultActivityDuration || 30,
                isActive: true,
                createdAt: new Date(),
                completedDates: [],
                recurrence: {
                    frequency: 'weekly',
                    interval: 1,
                    daysOfWeek: [1, 3, 5]
                }
            };

            addActivity(newActivity);
            addedCount += 1;
        });

        return addedCount;
    }, [addActivity, activities, settings.defaultActivityDuration]);

    return {
        isTestModalOpen,
        isResultsModalOpen,
        currentTestResult,
        testHistory,
        shouldShowFirstTimePopup,
        openTestModal,
        closeTestModal,
        openResultsModal,
        closeResultsModal,
        completeTest,
        markFirstTestCompleted,
        addRecommendedActivities
    };
};
