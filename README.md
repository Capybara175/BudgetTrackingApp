# Budget Tracker

Offline personal finance app: Expo SDK 58, React Native, TypeScript, SQLite on the device.

**Status:** Milestone 4. You can manage transactions, categories and accounts, filter, and see totals and
account balances, on deliberately plain screens. Recurring transactions and CSV come in a later milestone.

## Run it

Needs Node 22.18+ or 24.3+.

```sh
npm install
npx expo login   # once; Expo Go needs the computer and the phone signed in to the same Expo account
npm start        # then open the project in Expo Go or a development build
```

The Expo account is only for the developer tools. The app itself has no accounts.

## Checks

```sh
npm run typecheck
npm run lint
npm test
```

Tests run the app's real SQL and migrations on Node's built-in SQLite. They do not exercise the
`expo-sqlite` adapter in `src/db/open.ts`; that needs a device.

## Structure

- `src/domain`: types and currency rules, with no database or UI code
- `src/db`: connection, transactions and migrations
- `src/repositories`: typed data access; the only place for queries. UI code never contains SQL.
- `src/ui`: screens
- `tests`: Node tests

Local imports include the `.ts` extension so that Node can run the same files as the app.

## Money

- Amounts are integers in the currency's minor unit: PHP 10.50 is `1050`, JPY 500 is `500`,
  KWD 1.234 is `1234`. `src/domain/currency.ts` holds the number of digits per currency.
- Transaction amounts are always positive. `type` says whether it is income or expense.
- **No rounding.** Input with more decimals than its currency allows is rejected, not rounded.
  Commas are rejected too, because "1,234" means different amounts in different countries.
- Amounts in different currencies are never added together or converted; every total is per currency.
- A total too large for JavaScript to hold exactly is an error, not an approximation.
- A transaction linked to an account must use that account's currency. SQLite enforces this.

## Names and balances

- Account names are unique, and category names are unique within a type. Case is ignored and archived
  items count.
- An account's balance is its opening balance plus income minus expenses, including future-dated ones.
  The opening balance may be negative, and it is not counted as income in the totals.

## Dates

- A transaction date is a calendar day (`YYYY-MM-DD`) with no time zone, so travelling never moves it.
  Future dates are allowed. `createdAt` and `updatedAt` are UTC timestamps.

## Filters

- Date ranges include both the first and the last day. All chosen filters must match.
- The list and the totals share one WHERE clause (`src/repositories/filter-sql.ts`), so they always agree.

## Deleting and archiving

- Deleting a transaction is permanent.
- New transactions cannot use an archived category or account. Existing ones keep theirs when edited.
- A category or account used by any transaction cannot be deleted. Archive it instead; it can be restored.
- Built-in categories can be renamed and archived, but never deleted.
- A category's type never changes. An account's currency can change only while no transaction uses it.

## Migrations

Migrations live in `src/db/migrations.ts`. Once one has shipped, never edit it; append the next number.
Each runs in its own transaction. The app refuses to open a database made by a newer version.

## Privacy

- **The database is not encrypted by the app.** It is an ordinary SQLite file protected only by the
  phone's own lock and storage protection. SQLCipher would need a custom native build, not Expo Go.
- The app makes no network calls of its own and has no analytics or accounts.
- In the app's own Android builds, cloud backup is turned off (`allowBackup: false`), so there is no
  Google Drive copy to restore after an uninstall. On Android 12+, some manufacturers' phone-to-phone
  transfer may still copy the data. Expo Go ignores this setting and uses its own backup rules.
- On iOS the file can still be included in the user's iCloud or computer backup.
- Do not log amounts, notes or names.
