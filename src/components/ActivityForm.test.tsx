import React from 'react';
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ActivityForm from './ActivityForm';
import { Activity, ActivityType } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('ActivityForm', () => {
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

    it('populates fields when editActivity changes while mounted and preserves archive toggle', () => {
        const onClose = jest.fn();
        const onSubmit = jest.fn();

        const existingActivity: Activity = {
            id: 'edit-1',
            type: ActivityType.CREATIVE,
            name: 'Фотография',
            description: 'Прогулка с камерой',
            duration: 60,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            completedDates: [],
            isActive: true
        };

        act(() => {
            root.render(
                <ActivityForm
                    open={false}
                    onClose={onClose}
                    onSubmit={onSubmit}
                />
            );
        });

        act(() => {
            root.render(
                <ActivityForm
                    open={true}
                    onClose={onClose}
                    onSubmit={onSubmit}
                    editActivity={existingActivity}
                />
            );
        });

        const nameInput = document.body.querySelector('input[required]') as HTMLInputElement;
        expect(nameInput).not.toBeNull();
        expect(nameInput.value).toBe('Фотография');

        const saveButton = Array.from(document.body.querySelectorAll('button')).find(
            btn => btn.textContent?.includes('Сохранить')
        ) as HTMLButtonElement;
        expect(saveButton).toBeDefined();
        expect(saveButton.disabled).toBe(false);

        act(() => {
            saveButton.click();
        });

        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit.mock.calls[0][0]).toMatchObject({
            id: 'edit-1',
            name: 'Фотография',
            description: 'Прогулка с камерой',
            type: ActivityType.CREATIVE,
            duration: 60,
            isActive: true
        });
    });
});
