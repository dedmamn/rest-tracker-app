import React from 'react';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import TestModal from './TestModal';
import { testQuestions } from '../data/testData';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('TestModal', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
        container.remove();
    });

    it('hides question category labels and highlights the question heading', () => {
        const onClose = jest.fn();
        const onComplete = jest.fn();

        act(() => {
            root.render(
                <TestModal
                    open={true}
                    onClose={onClose}
                    onComplete={onComplete}
                />
            );
        });

        const startButton = Array.from(document.body.querySelectorAll('button')).find(
            btn => btn.textContent?.includes('Начать тест')
        ) as HTMLButtonElement;
        expect(startButton).toBeDefined();

        act(() => {
            startButton.click();
        });

        // Категория вопроса не должна отображаться в опроснике
        const chip = document.body.querySelector('.MuiChip-root');
        expect(chip).toBeNull();

        const blockNames = Array.from(new Set(testQuestions.map(q => q.blockName)));
        const dialogText = document.body.textContent || '';
        for (const blockName of blockNames) {
            expect(dialogText).not.toContain(blockName);
        }

        // Текст вопроса отображается в выделенном заголовке
        const questionHeading = document.body.querySelector('#test-question-label');
        expect(questionHeading).not.toBeNull();
        expect(testQuestions.some(q => q.text === questionHeading?.textContent)).toBe(true);

        // Выбор ответа активирует кнопку "Далее"
        const nextButton = Array.from(document.body.querySelectorAll('button')).find(
            btn => btn.textContent?.includes('Далее')
        ) as HTMLButtonElement;
        expect(nextButton).toBeDefined();
        expect(nextButton.disabled).toBe(true);

        const firstRadio = document.body.querySelector('input[type="radio"][value="2"]') as HTMLInputElement;
        expect(firstRadio).not.toBeNull();

        act(() => {
            firstRadio.click();
        });

        expect(nextButton.disabled).toBe(false);
    });
});
