import type { Database } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import { ValidationError, type FieldIssue } from '../domain/errors.ts';
import type { PeriodRules } from '../domain/period.ts';
import type { Settings } from '../domain/types.ts';

export interface SettingsRepository {
  get(): Promise<Settings>;
  setPreferredCurrency(code: string): Promise<void>;
  /** Throws `ValidationError` for a day that does not exist. */
  setPeriodRules(rules: PeriodRules): Promise<void>;
}

export function createSettingsRepository(db: Database): SettingsRepository {
  return {
    async get() {
      const row = await db.getFirst<Settings>(
        `SELECT preferred_currency_code AS preferredCurrencyCode, month_start_day AS monthStartDay,
                first_day_of_week AS firstDayOfWeek
         FROM settings WHERE id = 1`,
      );
      if (!row) throw new Error('Settings row is missing');
      return row;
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
  };
}
