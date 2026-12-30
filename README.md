# Budget Tracker

Offline personal finance app: Expo SDK 58, React Native, TypeScript, SQLite on the device.

**Status:** Transactions, categories, accounts, filters, search, sorting, a summary, analytics, balances, recurring transactions, savings
goals, budgets, CSV import and export, full backup and restore, erasing all data, and display preferences (English or
Filipino, light or dark, number format, hidden amounts), and optional reminders, on deliberately plain screens.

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
`expo-sqlite` adapter in `src/db/open.ts`, the file handling in `src/files`, the phone's notifications in
`src/reminders/reminders.ts` or the screens; those need a
device.

## Structure

- `src/domain`: types and currency rules, with no database or UI code
- `src/db`: connection, transactions and migrations
- `src/repositories`: typed data access; the only place for queries. UI code never contains SQL.
- `src/files`: choosing and sharing files
- `src/reminders`: keeping the phone's notifications in step with the database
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
- The combined balance is one total per currency. Archived accounts are left out.

## Dates

- A transaction date is a calendar day (`YYYY-MM-DD`) with no time zone, so travelling never moves it.
  Future dates are allowed. `createdAt` and `updatedAt` are UTC timestamps.

## Periods

- Weeks, months, quarters and years all come from `src/domain/period.ts`, so that every screen agrees.
- The user chooses the first day of the week, and the day from 1 to 31 on which the month starts. A month that is too
  short for that day starts on its last day: from the 30th, a period runs from 28 February to 29 March.
- Quarters and years consist of whole months, so they start on the same day. A month belongs to the year in which it
  starts.

## Screens

- Five sections: Activity, Summary, Budget, Analytics and Accounts. Settings is separate.
- Recurring opens from Activity, Savings from Accounts, and Categories, Preferences and Data from Settings. The lists are
  in `App.tsx`. Only the open page is mounted, so each one reads fresh data when it is opened.

## Preferences

- Display settings apply when tapped and are stored in the `settings` table. They only change how things are shown: no
  stored amount, CSV file or form field depends on them.
- Screens show amounts only through `money` from `useDisplay()` (`src/ui/display.tsx`), which applies the number format and
  hides amounts. `formatAmount` is only for filling in form fields and CSV files. A test checks this.
- "Hide amounts" replaces every shown amount with dots, also for screen readers. Charts, percentages, signs, amounts written
  in names or notes, and amounts in a form being filled in stay visible. It is not a lock: anyone holding the phone can
  turn it off.
- Hiding zero decimals never rounds: 100.00 becomes 100, but 100.50 stays.
- Amounts are always typed with a decimal point, whatever the number format.
- Screens take `Text`, `TextInput` and `Button` from `src/ui/elements.tsx`, which follow the appearance and vibration
  settings. Colors are in `src/ui/theme.ts`.
- The English text is the key of its Filipino translation in `src/domain/filipino.ts`, so the type check refuses text
  without one. Tests look for text and error messages that skip the translation. Category names are the user's data and
  are not translated. Errors from the system itself, and problems opening the database, are in English.
- Restoring a backup also restores its display settings. Backups from before these settings existed set them to the defaults,
  so amounts are then shown. Erasing all data sets the defaults too.
- In the app's own Android builds, following the phone's appearance may also need `expo-system-ui`. This has not been tested.

## Reminders

- Two local notifications, both off at first: one on each date on which a recurring transaction is due, and a daily one to
  record spending. Each has its own time. The phone asks for permission when one is turned on.
- They never contain amounts, names or notes, because they are shown on a locked phone.
- Several transactions due on one date share one reminder. It also comes if opening the app earlier that day already added
  them, unless that recurring transaction is then given a new next date or stopped.
- `src/domain/reminders.ts` works out what should be waiting, and `src/reminders/sync.ts` cancels and schedules only the
  difference. It runs when the app opens or returns to the front, and after any change to recurring transactions, reminder
  settings or language, and after restoring or erasing. After a new kind of change, call `refreshReminders`.
- Only the nearest 60 due dates are scheduled, because iOS keeps at most 64. Opening the app plans the next ones. After
  moving to another time zone, due reminders keep the old zone's time until the app is opened.
- Without permission everything else works, and Preferences says why no reminders come.
- On Android they can come some minutes late, because the app does not ask for exact alarms. Not tested on Android.
- `expo-notifications` can also do push notifications. The app never asks for a push token, and the push entitlement is
  turned off in `app.json`. Expo Go shows a warning about missing push support, which does not matter here.
- A restored backup brings its reminder settings along, but the new phone must still allow notifications.

## Summary

- Its figures come from the same queries as the totals on Activity, so the same period, account and currency always give
  the same amounts. Each currency has its own totals and ring.
- The ring shows expenses by category. The five largest have a color, and all others share a gray part. The list below it
  has every category with its exact amount.
- Percentages are whole numbers that add up to 100. A category that would show 0 shows "<1".

## Analytics

- Shows a week, month, quarter or year, with a bar and a calendar entry for each day. A year has a bar for each of its
  months instead, and each month can be opened.
- Daily amounts use the same WHERE clause and sums as the totals, so they always add up to them. Days without
  transactions show zero; a period without any shows only a message. Activity shows the same
  daily bars when both dates are set and cover at most 92 days.
- "Income left" is income minus expenses, or that as a percentage of income. The percentage is rounded down, can be
  negative, and shows "–" without income.
- On Summary and Analytics, changing the kind of period keeps the same date in view (`src/ui/PeriodPicker.tsx`).

## Filters

- Date ranges include both the first and the last day. All chosen filters must match.
- The list and the totals share one WHERE clause (`src/repositories/filter-sql.ts`), so they always agree.
- Search looks in the note, category name and account name, ignoring case. Typing "n" also finds "ñ"; typing "ñ" finds
  only "ñ". Matching runs in JavaScript, because SQLite only ignores case for the letters A to Z.
- The note doubles as the name. Sorting by name uses the note, or the category if there is none, and ignores accents.
- Sorting by amount lists each currency on its own, because amounts in different currencies cannot be compared.
- The list draws only the rows near the screen.

## Entering transactions

- Amounts use the app's own keypad, because the phone's shows a comma in some regions. It ignores keys that would give
  more decimals than the currency has. Dates can be typed or picked from a calendar.
- With "Repeat", saving creates a recurring transaction, which adds the first transaction itself. Both are saved
  together or not at all, so the first one exists exactly once. With a later start date, it is added on that date.

## Recurring transactions

- Each one adds ordinary transactions on its dates, which can then be edited or deleted like any other.
- Due transactions are added when the app opens or returns to the front, including any missed while it was
  closed. Nothing runs in the background. The counter and the new transactions are saved together, so
  each one is added exactly once.
- Dates are counted from the start date: monthly from the 31st gives 28 February, then 31 March.
- The start date can be at most a year ago, so that a mistyped year cannot add years of transactions.
- "Every work day" means Monday to Friday. Holidays are not known.
- Editing one affects only the future. Anything already due is first added as it was, and the next date is always after
  today, so no date is added twice. Extending one that has ended does not fill in the time in between.
- Saving an edit without changing the frequency or next date keeps the original pattern, such as the 31st.
- To stop one, set an end date or delete it. What it already added stays. After moving the next date, an end date before
  that date is refused, so delete it to stop it sooner.

## Budgets

- A budget has one currency, a first and last day, an overall limit and optional limits per expense category. The
  category limits cannot add up to more than the overall limit.
- It counts every expense in that period and currency: from all accounts and from none, including future-dated ones.
  Income and savings never count.
- Spending is always calculated from the transactions, never stored, so editing, moving or deleting one shows up at once.
- There is one budget per period and currency. Different periods may overlap, such as a week within a month.
- A budget keeps its dates when the month start day changes. Its currency never changes.
- Each period has its own budget. Copying takes the limits of the latest earlier budget of about the same length, without
  archived categories.
- A category in a budget can be archived, and its spending still counts, but it cannot be deleted.
- Deleting a budget keeps its transactions.

## Savings goals

- Saving sets money aside inside an account. It never adds a transaction, so income, expenses and balances do not
  change and nothing is counted twice. An account shows its balance, what is set aside, and the rest as available.
- Available may be negative. The app shows that but does not prevent it.
- A goal without an account only tracks progress.
- A goal has either a target amount or numbered boxes. Box 1 is worth the first amount, box 2 twice that, and so on;
  the target is their sum. Each box can be filled once.
- The saved amount is always calculated from the entries, never stored. It cannot go below zero, and entries
  cannot be dated in the future.
- A withdrawal leaves boxes filled. Deleting an entry corrects a mistake and opens its box again.
- Once a goal has entries, its currency and boxes cannot change.
- A paused goal takes no contributions, but its money stays set aside. Reaching the target changes nothing by itself.
- Completing a goal stops setting its money aside, so record the purchase as a normal expense. Reopening reverses it.
- Deleting a goal deletes its entries. Transactions and balances do not change.
- An account used by a goal cannot be deleted, and cannot be archived until the goal is completed.
- Moving money between accounts cannot be recorded; the app has no transfers.

## CSV

- Columns: `date,type,amount,currency,category,account,note`. Dates are `YYYY-MM-DD` and amounts use a decimal
  point without commas. On import, account and note are optional, column order does not matter and other
  columns are ignored.
- Files must be UTF-8. In Excel, save as "CSV UTF-8"; other encodings are refused.
- An import saves everything or nothing. Rows identical to a stored transaction are skipped, so importing
  the same file twice adds nothing.
- Missing categories and accounts are created. New accounts get the type "other" and a zero opening balance.
- Text that a spreadsheet would run as a formula is exported with a leading apostrophe, which import removes.
- **It is not a full backup** (see below): it leaves out opening balances, account types, archived states, recurring
  transactions, savings goals, budgets and settings.

## Backup and restore

- A backup is one JSON file with every row of every table (`src/repositories/backup.ts`).
- Restoring replaces all data in one database transaction. A file that is damaged, edited into something
  invalid, or from a newer app version is refused, and the current data stays.
- Recurring transactions keep their position, so restoring adds what has come due since the backup and
  nothing twice.
- When a migration changes the schema, update `BACKUP_COLUMNS`, increase `VERSION` and convert older files. A
  test fails until the columns match.

## Erasing all data

- The user confirms twice and is offered a backup first. Afterwards the database is the same as in a new install.
- `src/repositories/erase.ts` removes every table and runs the app's own migrations again, in one database transaction:
  if anything fails, nothing is erased.
- SQLite's files are then compacted, so that deleted text does not stay readable in them. If the app is closed at that
  moment or compacting fails, the data is still gone from the app, but old text may remain in the files. Phone storage
  may also keep old copies that the app cannot reach, and files saved or sent elsewhere are not deleted.

## Deleting and archiving

- Deleting a transaction is permanent.
- New transactions cannot use an archived category or account. Existing ones keep theirs when edited.
- A category or account used by any transaction cannot be deleted. Archive it instead; it can be restored.
- One used by a recurring transaction cannot be archived either, until that is deleted.
- Built-in categories can be renamed and archived, but never deleted.
- A category's type never changes. An account's currency can change only while nothing uses it.

## Migrations

Migrations live in `src/db/migrations.ts`. Once one has shipped, never edit it; append the next number.
Each runs in its own transaction. The app refuses to open a database made by a newer version.

## Privacy

- **The database is not encrypted by the app.** It is an ordinary SQLite file protected only by the
  phone's own lock and storage protection. SQLCipher would need a custom native build, not Expo Go.
- The app makes no network calls of its own and has no analytics or accounts. Reminders are scheduled on the phone itself.
- In the app's own Android builds, cloud backup is turned off (`allowBackup: false`), so there is no
  Google Drive copy to restore after an uninstall. On Android 12+, some manufacturers' phone-to-phone
  transfer may still copy the data. Expo Go ignores this setting and uses its own backup rules.
- Because of that, a backup file kept outside the phone is the reliable way to move or recover data.
- On iOS the file can still be included in the user's iCloud or computer backup.
- Backups and exported CSV files are readable text. The app deletes its own temporary copy, but not copies you saved or
  sent.
- Do not log amounts, notes or names.
