import type { Migration } from './migrate.ts';

/**
 * Append only: once a migration has shipped, never edit it. Add the next number instead.
 *
 * The composite foreign keys on `transactions` make SQLite itself guarantee that a transaction's
 * category has the same type, and that its account has the same currency.
 */
export const migrations: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE categories (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        is_built_in INTEGER NOT NULL DEFAULT 0 CHECK (is_built_in IN (0, 1)),
        is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (id, type)
      ) STRICT;

      CREATE TABLE accounts (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        account_type TEXT NOT NULL
          CHECK (account_type IN ('cash', 'bank', 'credit_card', 'e_wallet', 'other')),
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        opening_balance_minor INTEGER NOT NULL DEFAULT 0
          CHECK (opening_balance_minor BETWEEN -9007199254740991 AND 9007199254740991),
        is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (id, currency_code)
      ) STRICT;

      CREATE TABLE transactions (
        id TEXT PRIMARY KEY NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        transaction_date TEXT NOT NULL CHECK (date(transaction_date) IS transaction_date),
        category_id TEXT NOT NULL,
        account_id TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category_id, type) REFERENCES categories (id, type)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        FOREIGN KEY (account_id, currency_code) REFERENCES accounts (id, currency_code)
          ON DELETE RESTRICT ON UPDATE RESTRICT
      ) STRICT;

      CREATE INDEX transactions_newest_first ON transactions (transaction_date DESC, created_at DESC);
      CREATE INDEX transactions_by_category ON transactions (category_id, type);
      CREATE INDEX transactions_by_account ON transactions (account_id, currency_code);

      CREATE TABLE settings (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        preferred_currency_code TEXT CHECK (preferred_currency_code GLOB '[A-Z][A-Z][A-Z]')
      ) STRICT;

      INSERT INTO settings (id, preferred_currency_code) VALUES (1, NULL);
    `,
  },
  {
    // Built-in categories. Their ids are fixed so that later migrations can refer to them.
    version: 2,
    sql: `
      INSERT INTO categories (id, name, type, is_built_in, created_at, updated_at)
      SELECT column1, column2, column3, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM (VALUES
        ('builtin-expense-food', 'Food', 'expense'),
        ('builtin-expense-transport', 'Transport', 'expense'),
        ('builtin-expense-housing', 'Housing', 'expense'),
        ('builtin-expense-utilities', 'Utilities', 'expense'),
        ('builtin-expense-health', 'Health', 'expense'),
        ('builtin-expense-shopping', 'Shopping', 'expense'),
        ('builtin-expense-entertainment', 'Entertainment', 'expense'),
        ('builtin-expense-other', 'Other expense', 'expense'),
        ('builtin-income-salary', 'Salary', 'income'),
        ('builtin-income-business', 'Business', 'income'),
        ('builtin-income-gift', 'Gifts received', 'income'),
        ('builtin-income-other', 'Other income', 'income')
      );
    `,
  },
  {
    // The same composite foreign keys as `transactions`, for the same guarantees.
    version: 3,
    sql: `
      CREATE TABLE recurring_transactions (
        id TEXT PRIMARY KEY NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        category_id TEXT NOT NULL,
        account_id TEXT,
        note TEXT,
        frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
        start_date TEXT NOT NULL CHECK (date(start_date) IS start_date),
        end_date TEXT CHECK (end_date IS NULL OR (date(end_date) IS end_date AND end_date >= start_date)),
        added_count INTEGER NOT NULL DEFAULT 0 CHECK (added_count >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category_id, type) REFERENCES categories (id, type)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        FOREIGN KEY (account_id, currency_code) REFERENCES accounts (id, currency_code)
          ON DELETE RESTRICT ON UPDATE RESTRICT
      ) STRICT;

      CREATE INDEX recurring_by_category ON recurring_transactions (category_id, type);
      CREATE INDEX recurring_by_account ON recurring_transactions (account_id, currency_code);
    `,
  },
  {
    // `account_id` has the same composite foreign key as `transactions`, so currencies always match.
    version: 4,
    sql: `
      CREATE TABLE savings_goals (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        account_id TEXT,
        target_minor INTEGER NOT NULL CHECK (target_minor BETWEEN 1 AND 9007199254740991),
        target_date TEXT CHECK (target_date IS NULL OR date(target_date) IS target_date),
        box_step_minor INTEGER CHECK (box_step_minor BETWEEN 1 AND 9007199254740991),
        box_count INTEGER CHECK (box_count BETWEEN 1 AND 366),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((box_step_minor IS NULL) = (box_count IS NULL)),
        CHECK (box_count IS NULL OR target_minor = box_step_minor * (box_count * (box_count + 1) / 2)),
        FOREIGN KEY (account_id, currency_code) REFERENCES accounts (id, currency_code)
          ON DELETE RESTRICT ON UPDATE RESTRICT
      ) STRICT;

      CREATE INDEX savings_goals_by_account ON savings_goals (account_id, currency_code);

      CREATE TABLE savings_entries (
        id TEXT PRIMARY KEY NOT NULL,
        goal_id TEXT NOT NULL REFERENCES savings_goals (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        type TEXT NOT NULL CHECK (type IN ('contribution', 'withdrawal')),
        amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
        entry_date TEXT NOT NULL CHECK (date(entry_date) IS entry_date),
        box_number INTEGER CHECK (box_number IS NULL OR (box_number >= 1 AND type = 'contribution')),
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (goal_id, box_number)
      ) STRICT;
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE settings ADD COLUMN month_start_day INTEGER NOT NULL DEFAULT 1
        CHECK (month_start_day BETWEEN 1 AND 31);
      ALTER TABLE settings ADD COLUMN first_day_of_week INTEGER NOT NULL DEFAULT 1
        CHECK (first_day_of_week BETWEEN 0 AND 6);
    `,
  },
  {
    // `category_type` exists for the foreign key, which allows expense categories only.
    version: 6,
    sql: `
      CREATE TABLE budgets (
        id TEXT PRIMARY KEY NOT NULL,
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        start_date TEXT NOT NULL CHECK (date(start_date) IS start_date),
        end_date TEXT NOT NULL CHECK (date(end_date) IS end_date AND end_date >= start_date),
        limit_minor INTEGER NOT NULL CHECK (limit_minor BETWEEN 1 AND 9007199254740991),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (currency_code, start_date, end_date)
      ) STRICT;

      CREATE TABLE budget_categories (
        budget_id TEXT NOT NULL REFERENCES budgets (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        category_id TEXT NOT NULL,
        category_type TEXT NOT NULL CHECK (category_type = 'expense'),
        limit_minor INTEGER NOT NULL CHECK (limit_minor BETWEEN 1 AND 9007199254740991),
        PRIMARY KEY (budget_id, category_id),
        FOREIGN KEY (category_id, category_type) REFERENCES categories (id, type)
          ON DELETE RESTRICT ON UPDATE RESTRICT
      ) STRICT;

      CREATE INDEX budget_categories_by_category ON budget_categories (category_id, category_type);
    `,
  },
  {
    // Allows the frequency "workday". SQLite cannot change a CHECK, so the table is rebuilt.
    // No other table refers to it. Everything except that CHECK is the same as in version 3.
    version: 7,
    sql: `
      CREATE TABLE recurring_new (
        id TEXT PRIMARY KEY NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
        category_id TEXT NOT NULL,
        account_id TEXT,
        note TEXT,
        frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'workday', 'weekly', 'monthly', 'yearly')),
        start_date TEXT NOT NULL CHECK (date(start_date) IS start_date),
        end_date TEXT CHECK (end_date IS NULL OR (date(end_date) IS end_date AND end_date >= start_date)),
        added_count INTEGER NOT NULL DEFAULT 0 CHECK (added_count >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category_id, type) REFERENCES categories (id, type)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        FOREIGN KEY (account_id, currency_code) REFERENCES accounts (id, currency_code)
          ON DELETE RESTRICT ON UPDATE RESTRICT
      ) STRICT;

      INSERT INTO recurring_new (id, amount_minor, type, currency_code, category_id, account_id, note, frequency,
                                 start_date, end_date, added_count, created_at, updated_at)
      SELECT id, amount_minor, type, currency_code, category_id, account_id, note, frequency,
             start_date, end_date, added_count, created_at, updated_at
      FROM recurring_transactions ORDER BY rowid;

      DROP TABLE recurring_transactions;
      ALTER TABLE recurring_new RENAME TO recurring_transactions;

      CREATE INDEX recurring_by_category ON recurring_transactions (category_id, type);
      CREATE INDEX recurring_by_account ON recurring_transactions (account_id, currency_code);
    `,
  },
  {
    // How things are shown. The defaults keep every screen as it was before.
    version: 8,
    sql: `
      ALTER TABLE settings ADD COLUMN number_format TEXT NOT NULL DEFAULT 'plain'
        CHECK (number_format IN ('plain', 'comma', 'point', 'space'));
      ALTER TABLE settings ADD COLUMN hides_zero_decimals INTEGER NOT NULL DEFAULT 0
        CHECK (hides_zero_decimals IN (0, 1));
      ALTER TABLE settings ADD COLUMN appearance TEXT NOT NULL DEFAULT 'system'
        CHECK (appearance IN ('system', 'light', 'dark'));
      ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'fil'));
      ALTER TABLE settings ADD COLUMN hides_amounts INTEGER NOT NULL DEFAULT 0 CHECK (hides_amounts IN (0, 1));
      ALTER TABLE settings ADD COLUMN uses_haptics INTEGER NOT NULL DEFAULT 1 CHECK (uses_haptics IN (0, 1));
    `,
  },
  {
    // Reminders. Times are HH:MM in the phone's own time zone.
    version: 9,
    sql: `
      ALTER TABLE settings ADD COLUMN reminds_of_due INTEGER NOT NULL DEFAULT 0 CHECK (reminds_of_due IN (0, 1));
      ALTER TABLE settings ADD COLUMN due_reminder_time TEXT NOT NULL DEFAULT '09:00'
        CHECK (due_reminder_time GLOB '[0-2][0-9]:[0-5][0-9]' AND due_reminder_time < '24:00');
      ALTER TABLE settings ADD COLUMN reminds_daily INTEGER NOT NULL DEFAULT 0 CHECK (reminds_daily IN (0, 1));
      ALTER TABLE settings ADD COLUMN daily_reminder_time TEXT NOT NULL DEFAULT '20:00'
        CHECK (daily_reminder_time GLOB '[0-2][0-9]:[0-5][0-9]' AND daily_reminder_time < '24:00');
    `,
  },
];
