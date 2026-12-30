import type { Database } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError, type FieldIssue } from '../domain/errors.ts';
import type { PeriodRules } from '../domain/period.ts';
import { isTime } from '../domain/reminders.ts';
import {
  APPEARANCES,
  LANGUAGES,
  NUMBER_FORMATS,
  type DisplaySettings,
  type ReminderSettings,
  type Settings,
} from '../domain/types.ts';

type Flag = 'hidesZeroDecimals' | 'hidesAmounts' | 'usesHaptics' | 'remindsOfDue' | 'remindsDaily';
type Row = Omit<Settings, Flag> & Record<Flag, number>;

export interface SettingsRepository {
  get(): Promise<Settings>;
  setPreferredCurrency(code: string): Promise<void>;
  /** Throws `ValidationError` for a day that does not exist. */
  setPeriodRules(rules: PeriodRules): Promise<void>;
  /** Changes only the given ones. */
  setDisplay(changes: Partial<DisplaySettings>): Promise<void>;
  /** Changes only the given ones. Throws `ValidationError` for a time that does not exist. */
  setReminders(changes: Partial<ReminderSettings>): Promise<void>;
}

/** Null keeps the stored value. */
const flag = (value: boolean | undefined) => (value === undefined ? null : Number(value));

export function createSettingsRepository(db: Database): SettingsRepository {
  return {
    async get() {
      const row = await db.getFirst<Row>(
        `SELECT preferred_currency_code AS preferredCurrencyCode, month_start_day AS monthStartDay,
                first_day_of_week AS firstDayOfWeek,
                number_format AS numberFormat, hides_zero_decimals AS hidesZeroDecimals, appearance, language,
                hides_amounts AS hidesAmounts, uses_haptics AS usesHaptics,
                reminds_of_due AS remindsOfDue, due_reminder_time AS dueReminderTime,
                reminds_daily AS remindsDaily, daily_reminder_time AS dailyReminderTime
         FROM settings WHERE id = 1`,
      );
      if (!row) throw new Error('Settings row is missing');
      return {
        ...row,
        hidesZeroDecimals: row.hidesZeroDecimals === 1,
        hidesAmounts: row.hidesAmounts === 1,
        usesHaptics: row.usesHaptics === 1,
        remindsOfDue: row.remindsOfDue === 1,
        remindsDaily: row.remindsDaily === 1,
      };
    },
    async setPreferredCurrency(code) {
      if (!isSupportedCurrency(code)) throw new Error('Unsupported currency code');
      await db.run('UPDATE settings SET preferred_currency_code = ? WHERE id = 1', [code]);
    },
    async setPeriodRules({ monthStartDay, firstDayOfWeek }) {
      const issues: FieldIssue<keyof PeriodRules>[] = [];
      if (!Number.isInteger(monthStartDay) || monthStartDay < 1 || monthStartDay > 31) {
        issues.push({ field: 'monthStartDay', message: 'The month must start on a day from 1 to 31' });
      }
      if (!Number.isInteger(firstDayOfWeek) || firstDayOfWeek < 0 || firstDayOfWeek > 6) {
        issues.push({ field: 'firstDayOfWeek', message: 'Choose the first day of the week' });
      }
      if (issues.length > 0) throw new ValidationError(issues);
      await db.run('UPDATE settings SET month_start_day = ?, first_day_of_week = ? WHERE id = 1', [
        monthStartDay,
        firstDayOfWeek,
      ]);
    },
    async setDisplay({ numberFormat, hidesZeroDecimals, appearance, language, hidesAmounts, usesHaptics }) {
      const isKnown =
        (numberFormat === undefined || NUMBER_FORMATS.includes(numberFormat)) &&
        (appearance === undefined || APPEARANCES.includes(appearance)) &&
        (language === undefined || LANGUAGES.includes(language));
      if (!isKnown) throw new Error('Unknown display setting');
      await db.run(
        `UPDATE settings SET
           number_format = COALESCE(?, number_format),
           hides_zero_decimals = COALESCE(?, hides_zero_decimals),
           appearance = COALESCE(?, appearance),
           language = COALESCE(?, language),
           hides_amounts = COALESCE(?, hides_amounts),
           uses_haptics = COALESCE(?, uses_haptics)
         WHERE id = 1`,
        [
          numberFormat ?? null,
          flag(hidesZeroDecimals),
          appearance ?? null,
          language ?? null,
          flag(hidesAmounts),
          flag(usesHaptics),
        ],
      );
    },
    async setReminders({ remindsOfDue, dueReminderTime, remindsDaily, dailyReminderTime }) {
      const times = Object.entries({ dueReminderTime, dailyReminderTime });
      const issues = times.flatMap(([field, time]) =>
        time === undefined || isTime(time) ? [] : [{ field, message: 'Enter the time as HH:MM, from 00:00 to 23:59' }],
      );
      if (issues.length > 0) throw new ValidationError(issues);
      await db.run(
        `UPDATE settings SET
           reminds_of_due = COALESCE(?, reminds_of_due),
           due_reminder_time = COALESCE(?, due_reminder_time),
           reminds_daily = COALESCE(?, reminds_daily),
           daily_reminder_time = COALESCE(?, daily_reminder_time)
         WHERE id = 1`,
        [flag(remindsOfDue), dueReminderTime ?? null, flag(remindsDaily), dailyReminderTime ?? null],
      );
    },
  };
}
