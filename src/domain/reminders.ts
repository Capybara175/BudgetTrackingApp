import { occurrenceDate } from './recurrence.ts';
import { translator } from './translate.ts';
import type { Language, RecurringTransaction, ReminderSettings } from './types.ts';

/**
 * iOS keeps at most 64 waiting notifications of an app and drops the rest. The daily reminder needs
 * one. Later due dates are planned when the app is next opened.
 */
export const MAX_DUE_REMINDERS = 60;

export interface Reminder {
  /** The same for the same moment and wording, so that what is already waiting can be left alone. */
  id: string;
  /** Shown on a locked phone, so these never say anything about the user's money. */
  title: string;
  body: string;
  /** `at` is in milliseconds, as in `Date.getTime`. */
  trigger: { kind: 'once'; at: number } | { kind: 'daily'; hour: number; minute: number };
}

type Schedule = Pick<RecurringTransaction, 'frequency' | 'startDate' | 'endDate' | 'addedCount'>;

export const isTime = (text: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text);

/** Everything that should be waiting on the phone from now on. */
export function planReminders(
  settings: ReminderSettings & { language: Language },
  schedules: readonly Schedule[],
  now: Date,
): Reminder[] {
  const { remindsOfDue, dueReminderTime, remindsDaily, dailyReminderTime, language } = settings;
  const t = translator(language);
  const reminders: Reminder[] = [];

  if (remindsOfDue) {
    // A set, because transactions due on the same date share one reminder.
    const moments = new Set(schedules.flatMap((schedule) => nextMoments(schedule, dueReminderTime, now.getTime())));
    for (const at of [...moments].sort((a, b) => a - b).slice(0, MAX_DUE_REMINDERS)) {
      reminders.push({
        id: `due:${at}:${language}`,
        title: t('Recurring transactions'),
        body: t('Something is due today. Open the app to see it.'),
        trigger: { kind: 'once', at },
      });
    }
  }
  if (remindsDaily) {
    const [hour = 0, minute = 0] = dailyReminderTime.split(':').map(Number);
    reminders.push({
      id: `daily:${dailyReminderTime}:${language}`,
      title: t('Record your spending'),
      body: t('Take a moment to add what you spent today.'),
      trigger: { kind: 'daily', hour, minute },
    });
  }
  return reminders;
}

function nextMoments({ frequency, startDate, endDate, addedCount }: Schedule, time: string, now: number): number[] {
  const moments: number[] = [];
  // From the last one added: it can be today's, added by opening the app before the time of the reminder.
  for (let index = Math.max(0, addedCount - 1); moments.length < MAX_DUE_REMINDERS; index += 1) {
    const date = occurrenceDate(startDate, frequency, index);
    if (endDate !== null && date > endDate) break;
    const at = new Date(`${date}T${time}:00`).getTime(); // Without a zone, this is the phone's own time.
    if (at > now) moments.push(at);
  }
  return moments;
}
