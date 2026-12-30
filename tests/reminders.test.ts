import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';

import { createDatabase } from '../src/db/database.ts';
import { initializeDatabase } from '../src/db/initialize.ts';
import { migrate } from '../src/db/migrate.ts';
import { migrations } from '../src/db/migrations.ts';
import { ValidationError } from '../src/domain/errors.ts';
import { MAX_DUE_REMINDERS, planReminders, type Reminder } from '../src/domain/reminders.ts';
import { DEFAULT_REMINDERS, type ReminderSettings } from '../src/domain/types.ts';
import { createReminderSync, type ReminderDevice } from '../src/reminders/sync.ts';
import { createBackupRepository } from '../src/repositories/backup.ts';
import { eraseAllData } from '../src/repositories/erase.ts';
import { createRecurringRepository, type RecurringInput } from '../src/repositories/recurring.ts';
import { createSettingsRepository } from '../src/repositories/settings.ts';
import { openNodeConnection } from './support/node-sqlite.ts';

const ON = { ...DEFAULT_REMINDERS, remindsOfDue: true, language: 'en' } as const;
const RENT: RecurringInput = {
  amountMinor: 987_654, type: 'expense', currencyCode: 'PHP', categoryId: 'builtin-expense-housing',
  accountId: null, note: 'Secret rent', frequency: 'monthly', startDate: '2026-01-31', endDate: null,
};
const schedule = { frequency: 'monthly', startDate: '2026-01-31', endDate: null, addedCount: 0 } as const;
const MORNING = new Date(2026, 0, 15, 8);

/** The local dates and times at which a due reminder comes. */
const moments = (reminders: Reminder[]) =>
  reminders.flatMap(({ trigger }) => (trigger.kind === 'once' ? [new Date(trigger.at).toString().slice(4, 21)] : []));

test('a due reminder comes on each due date, at the chosen time', () => {
  const plan = planReminders({ ...ON, dueReminderTime: '07:30' }, [{ ...schedule, endDate: '2026-04-15' }], MORNING);
  assert.deepEqual(moments(plan), ['Jan 31 2026 07:30', 'Feb 28 2026 07:30', 'Mar 31 2026 07:30']);
});

test('several transactions due on the same date give one reminder', () => {
  const weekly = { ...schedule, frequency: 'weekly', startDate: '2026-01-17', endDate: '2026-01-31' } as const;
  const plan = planReminders(ON, [{ ...schedule, endDate: '2026-01-31' }, weekly, weekly], MORNING);
  assert.deepEqual(moments(plan), ['Jan 17 2026 09:00', 'Jan 24 2026 09:00', 'Jan 31 2026 09:00']);
});

test('today still counts until its time has passed, also when opening the app already added the transaction', () => {
  const today = { ...schedule, startDate: '2026-01-15', endDate: '2026-01-20', addedCount: 1 };
  assert.deepEqual(moments(planReminders(ON, [today], MORNING)), ['Jan 15 2026 09:00']);
  assert.deepEqual(planReminders(ON, [today], new Date(2026, 0, 15, 9)), []);
});

test('only the nearest due dates are planned, because phones limit how many can wait', () => {
  const daily = { ...schedule, frequency: 'daily', startDate: '2026-01-16' } as const;
  const far = { ...schedule, startDate: '2027-01-01' };
  const plan = planReminders({ ...ON, remindsDaily: true }, [far, daily], MORNING);
  assert.equal(moments(plan).length, MAX_DUE_REMINDERS);
  assert.equal(moments(plan)[0], 'Jan 16 2026 09:00');
  assert.ok(plan.length < 64);
});

test('a schedule that has not been opened for years is planned from now on', () => {
  const daily = { ...schedule, frequency: 'daily', startDate: '2020-01-01' } as const;
  assert.equal(moments(planReminders(ON, [daily], MORNING))[0], 'Jan 15 2026 09:00');
});

test('both reminders are off at first, and the daily one repeats at its own time', () => {
  assert.deepEqual(planReminders({ ...DEFAULT_REMINDERS, language: 'en' }, [schedule], MORNING), []);
  const plan = planReminders(
    { ...DEFAULT_REMINDERS, remindsDaily: true, dailyReminderTime: '21:05', language: 'en' }, [schedule], MORNING,
  );
  assert.deepEqual(plan.map(({ trigger }) => trigger), [{ kind: 'daily', hour: 21, minute: 5 }]);
});

/** Stands in for the phone. Scheduling takes a moment, as on a real one, so that updates can overlap. */
function createPhone() {
  const waiting = new Map<string, Reminder>();
  const phone = { allowed: true, scheduled: 0, waiting };
  const device: ReminderDevice = {
    isAllowed: async () => phone.allowed,
    list: async () => [...waiting].map(([handle, { id }]) => ({ handle, id })),
    cancel: async (handle) => { waiting.delete(handle); },
    schedule: async (reminder) => {
      await wait(1);
      phone.scheduled += 1;
      waiting.set(`phone-${phone.scheduled}`, reminder);
    },
  };
  return { phone, device };
}

async function setup() {
  const db = await initializeDatabase(openNodeConnection());
  const clock = { now: MORNING };
  const now = () => clock.now;
  const { phone, device } = createPhone();
  const settings = createSettingsRepository(db);
  await settings.setReminders({ remindsOfDue: true });
  return {
    db, clock, phone, settings, sync: createReminderSync(db, device, now), recurring: createRecurringRepository(db, now),
    backup: createBackupRepository(db, now), dates: () => moments([...phone.waiting.values()]).sort(),
  };
}

test('a reminder says nothing about the transaction', async () => {
  const { sync, recurring, phone, settings } = await setup();
  await recurring.create(RENT);
  await settings.setReminders({ remindsDaily: true });
  for (const language of ['en', 'fil'] as const) {
    await settings.setDisplay({ language });
    await sync();
    assert.ok(phone.waiting.size > 1);
    assert.doesNotMatch(JSON.stringify([...phone.waiting.values()].map(({ title, body }) => [title, body])), /987|9,?876|Secret|PHP|Housing|Pabahay/i);
  }
});

test('reminders follow editing and stopping, without duplicates', async () => {
  const { sync, recurring, dates, phone } = await setup();
  const rent = await recurring.create({ ...RENT, endDate: '2026-02-28' });
  // Two at the same time while nothing is waiting yet: both would find the same reminders missing.
  await Promise.all([sync(), sync()]);
  assert.deepEqual(dates(), ['Feb 28 2026 09:00', 'Jan 31 2026 09:00']);
  await sync();
  assert.equal(phone.scheduled, 2);

  await recurring.update(rent.id, { ...RENT, nextDate: '2026-02-05', endDate: '2026-02-10' });
  await sync();
  assert.deepEqual(dates(), ['Feb 05 2026 09:00']);
  await recurring.delete(rent.id);
  await sync();
  assert.deepEqual(dates(), []);
});

test('changing the time or the language replaces what is waiting', async () => {
  const { sync, recurring, dates, settings, phone } = await setup();
  await recurring.create({ ...RENT, endDate: '2026-01-31' });
  await sync();
  await settings.setReminders({ dueReminderTime: '18:00' });
  await sync();
  assert.deepEqual(dates(), ['Jan 31 2026 18:00']);
  const [english] = phone.waiting.values();
  await settings.setDisplay({ language: 'fil' });
  await sync();
  const [filipino, ...others] = phone.waiting.values();
  assert.equal(others.length, 0);
  assert.notEqual(filipino?.body, english?.body);
});

test('erasing removes all reminders and restoring brings them back', async () => {
  const { db, sync, recurring, dates, backup, settings, phone } = await setup();
  await recurring.create({ ...RENT, endDate: '2026-01-31' });
  await settings.setReminders({ remindsDaily: true });
  await sync();
  const file = await backup.create();
  await eraseAllData(db);
  await sync();
  assert.equal(phone.waiting.size, 0);
  await backup.restore(file);
  await sync();
  assert.deepEqual(dates(), ['Jan 31 2026 09:00']);
  assert.equal(phone.waiting.size, 2);
});

test('without permission nothing is scheduled, and allowing it later is enough', async () => {
  const { sync, recurring, phone } = await setup();
  phone.allowed = false;
  await recurring.create({ ...RENT, endDate: '2026-01-31' });
  await sync();
  assert.equal(phone.scheduled, 0);
  phone.allowed = true;
  await sync();
  assert.equal(phone.waiting.size, 1);
});

test('one failed attempt does not stop the next one', async () => {
  const db = await initializeDatabase(openNodeConnection());
  await createSettingsRepository(db).setReminders({ remindsDaily: true });
  const { phone, device } = createPhone();
  let fails = true;
  const sync = createReminderSync(db, {
    ...device,
    list: async () => { if (fails) throw new Error('not now'); return device.list(); },
  });
  await assert.rejects(sync(), /not now/);
  fails = false;
  await sync();
  assert.equal(phone.waiting.size, 1);
});

const CHANGED: ReminderSettings = { remindsOfDue: true, dueReminderTime: '00:00', remindsDaily: true, dailyReminderTime: '23:59' };
const remindersOf = async (settings: ReturnType<typeof createSettingsRepository>): Promise<ReminderSettings> => {
  const { remindsOfDue, dueReminderTime, remindsDaily, dailyReminderTime } = await settings.get();
  return { remindsOfDue, dueReminderTime, remindsDaily, dailyReminderTime };
};

test('reminder settings are kept one by one, and impossible times are refused', async () => {
  const settings = createSettingsRepository(await initializeDatabase(openNodeConnection()));
  assert.deepEqual(await remindersOf(settings), DEFAULT_REMINDERS);
  for (const [key, value] of Object.entries(CHANGED)) await settings.setReminders({ [key]: value });
  for (const time of ['24:00', '12:60', '9:00', '', '09:00 ', 'ab:cd']) {
    await assert.rejects(settings.setReminders({ dueReminderTime: time }), ValidationError, time);
    await assert.rejects(settings.setReminders({ dailyReminderTime: time }), ValidationError, time);
  }
  assert.deepEqual(await remindersOf(settings), CHANGED);
});

test('upgrading a version 8 database keeps the settings and leaves reminders off', async () => {
  const db = createDatabase(openNodeConnection());
  await migrate(db, migrations.slice(0, 8));
  await db.run("UPDATE settings SET language = 'fil', month_start_day = 15");
  await migrate(db, migrations);
  const settings = createSettingsRepository(db);
  assert.deepEqual(await remindersOf(settings), DEFAULT_REMINDERS);
  const { language, monthStartDay } = await settings.get();
  assert.deepEqual([language, monthStartDay], ['fil', 15]);
});

test('a backup keeps the reminder settings, and a version 6 backup turns them off', async () => {
  const db = await initializeDatabase(openNodeConnection());
  const settings = createSettingsRepository(db);
  const backup = createBackupRepository(db);
  await settings.setReminders(CHANGED);
  await settings.setDisplay({ language: 'fil' });
  const text = await backup.create();
  await settings.setReminders(DEFAULT_REMINDERS);
  await backup.restore(text);
  assert.deepEqual(await remindersOf(settings), CHANGED);

  const damaged = JSON.parse(text);
  damaged.tables.settings[0].due_reminder_time = '29:00';
  await assert.rejects(backup.restore(JSON.stringify(damaged)), /damaged/);

  const file = JSON.parse(text);
  assert.equal(file.version, 7);
  file.version = 6;
  for (const column of ['reminds_of_due', 'due_reminder_time', 'reminds_daily', 'daily_reminder_time']) {
    assert.ok(delete file.tables.settings[0][column]);
  }
  await backup.restore(JSON.stringify(file));
  assert.deepEqual(await remindersOf(settings), DEFAULT_REMINDERS);
  assert.equal((await settings.get()).language, 'fil');
});
