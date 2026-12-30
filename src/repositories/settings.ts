import type { Database } from '../db/database.ts';
import { isSupportedCurrency } from '../domain/currency.ts';
import type { Settings } from '../domain/types.ts';

export interface SettingsRepository {
  get(): Promise<Settings>;
  setPreferredCurrency(code: string): Promise<void>;
}

export function createSettingsRepository(db: Database): SettingsRepository {
  return {
    async get() {
      const row = await db.getFirst<Settings>(
        'SELECT preferred_currency_code AS preferredCurrencyCode FROM settings WHERE id = 1',
      );
      if (!row) throw new Error('Settings row is missing');
      return { preferredCurrencyCode: row.preferredCurrencyCode };
    },
    async setPreferredCurrency(code) {
      if (!isSupportedCurrency(code)) throw new Error('Unsupported currency code');
      await db.run('UPDATE settings SET preferred_currency_code = ? WHERE id = 1', [code]);
    },
  };
}
