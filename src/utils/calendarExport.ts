import { Activity, Settings } from '../types';

const ICS_DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
export const DEFAULT_APP_URL = 'https://rest.vsoznanie.ru/';

export const resolveAppUrl = (): string => {
    if (typeof window !== 'undefined' && window.location && window.location.origin) {
        const hostname = window.location.hostname;
        if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
            const basePath = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
            return `${window.location.origin}${basePath}/`;
        }
    }
    return DEFAULT_APP_URL;
};

const pad2 = (value: number): string => {
    return value < 10 ? `0${value}` : String(value);
};

const formatICSDateTime = (date: Date): string => {
    const year = date.getFullYear();
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const hours = pad2(date.getHours());
    const minutes = pad2(date.getMinutes());
    const seconds = pad2(date.getSeconds());
    return `${year}${month}${day}T${hours}${minutes}${seconds}`;
};

const formatICSUTCStamp = (date: Date): string => {
    const year = date.getUTCFullYear();
    const month = pad2(date.getUTCMonth() + 1);
    const day = pad2(date.getUTCDate());
    const hours = pad2(date.getUTCHours());
    const minutes = pad2(date.getUTCMinutes());
    const seconds = pad2(date.getUTCSeconds());
    return `${year}${month}${day}T${hours}${minutes}${seconds}Z`;
};

const escapeICSText = (value: string): string => {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/\r?\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');
};

const normalizeDays = (reminderDays?: number[]): number[] => {
    if (!Array.isArray(reminderDays) || reminderDays.length === 0) {
        return [0, 1, 2, 3, 4, 5, 6];
    }

    const result: number[] = [];
    for (let i = 0; i < reminderDays.length; i++) {
        const day = reminderDays[i];
        if (typeof day === 'number' && day >= 0 && day <= 6 && result.indexOf(day) === -1) {
            result.push(day);
        }
    }

    if (result.length === 0) {
        return [0, 1, 2, 3, 4, 5, 6];
    }

    result.sort((a, b) => a - b);
    return result;
};

export class CalendarReminderExporter {
    static generateICS(
        settings: Settings,
        activities: Activity[] = [],
        now: Date = new Date()
    ): string {
        const reminderTime = settings.reminderTime || '09:00';
        const parts = reminderTime.split(':');
        const hours = Math.min(23, Math.max(0, Number(parts[0]) || 9));
        const minutes = Math.min(59, Math.max(0, Number(parts[1]) || 0));

        const start = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            hours,
            minutes,
            0,
            0
        );
        if (start.getTime() <= now.getTime()) {
            start.setDate(start.getDate() + 1);
        }

        const end = new Date(start.getTime() + 15 * 60 * 1000);
        const days = normalizeDays(settings.reminderDays);

        let rrule = 'RRULE:FREQ=DAILY';
        if (days.length < 7) {
            const byDay = days.map((dayIndex) => ICS_DAY_CODES[dayIndex]).join(',');
            rrule = `RRULE:FREQ=WEEKLY;BYDAY=${byDay}`;
        }

        const activeNames: string[] = [];
        for (let i = 0; i < activities.length; i++) {
            if (activities[i] && activities[i].isActive && activities[i].name) {
                activeNames.push(activities[i].name);
                if (activeNames.length >= 3) break;
            }
        }

        const appUrl = resolveAppUrl();
        const descriptionText =
            activeNames.length > 0
                ? `Запланированные активности: ${activeNames.join(', ')}.\nОткрыть приложение: ${appUrl}`
                : `Время позаботиться о своём отдыхе.\nОткрыть приложение: ${appUrl}`;

        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Rest Tracker App//PWA Reminder//RU',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'BEGIN:VEVENT',
            `UID:rest-tracker-daily-reminder-${start.getTime()}@rest.vsoznanie.ru`,
            `DTSTAMP:${formatICSUTCStamp(now)}`,
            `DTSTART:${formatICSDateTime(start)}`,
            `DTEND:${formatICSDateTime(end)}`,
            rrule,
            'SUMMARY:Время отдыха — Трекер отдыха',
            `DESCRIPTION:${escapeICSText(descriptionText)}`,
            `URL:${appUrl}`,
            'BEGIN:VALARM',
            'TRIGGER:-PT0M',
            'ACTION:DISPLAY',
            'DESCRIPTION:Пора сделать паузу для отдыха',
            'END:VALARM',
            'END:VEVENT',
            'END:VCALENDAR'
        ];

        return lines.join('\r\n') + '\r\n';
    }

    static downloadICS(settings: Settings, activities: Activity[] = []): void {
        const icsContent = this.generateICS(settings, activities);
        const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', 'rest-tracker-reminder.ics');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
