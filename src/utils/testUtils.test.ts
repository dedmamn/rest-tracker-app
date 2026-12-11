import { describe, it, expect } from '@jest/globals';
import {
    calculateFatigueScores,
    getDominantFatigueTypes,
    shouldShowMedicalWarning,
    formatTestDate
} from './testUtils';
import { TestAnswer } from '../types';

describe('testUtils', () => {
    it('calculates fatigue scores and selects top 3 dominant types >= 11', () => {
        // Вопросы когнитивной усталости: [22, 23, 24, 25, 26, 27] -> 6 * 4 = 24
        // Вопросы социальной усталости: [20, 21, 31, 32] -> 4 * 3 = 12
        const answers: TestAnswer[] = [
            { questionId: 22, score: 4 },
            { questionId: 23, score: 4 },
            { questionId: 24, score: 4 },
            { questionId: 25, score: 4 },
            { questionId: 26, score: 4 },
            { questionId: 27, score: 4 },
            { questionId: 20, score: 3 },
            { questionId: 21, score: 3 },
            { questionId: 31, score: 3 },
            { questionId: 32, score: 3 }
        ];

        const scores = calculateFatigueScores(answers);
        expect(scores.cognitive).toBe(24);
        expect(scores.social).toBe(12);
        expect(scores.physical).toBe(0);

        const dominant = getDominantFatigueTypes(scores);
        expect(dominant.length).toBeGreaterThanOrEqual(2);
        expect(dominant.length).toBeLessThanOrEqual(3);
        expect(dominant[0].type).toBe('cognitive');
        expect(dominant.every(item => item.score >= 11)).toBe(true);
    });

    it('detects medical warning only for hormonal or chronicFatigue > 15', () => {
        const lowRisk = getDominantFatigueTypes({
            physical: 20,
            emotional: 15,
            cognitive: 18,
            social: 0,
            achievement: 0,
            caregiving: 0,
            anxiety: 0,
            hormonal: 15,
            chronicFatigue: 15
        });
        expect(shouldShowMedicalWarning(lowRisk)).toBe(false);

        const highRisk = getDominantFatigueTypes({
            physical: 0,
            emotional: 0,
            cognitive: 0,
            social: 0,
            achievement: 0,
            caregiving: 0,
            anxiety: 0,
            hormonal: 16,
            chronicFatigue: 0
        });
        expect(shouldShowMedicalWarning(highRisk)).toBe(true);
    });

    it('formats both Date objects and ISO strings safely', () => {
        const iso = '2026-03-15T14:20:00.000Z';
        expect(formatTestDate(new Date(iso))).toBe(formatTestDate(iso));
        expect(formatTestDate('not-a-date')).toBe('Дата неизвестна');
    });
});
