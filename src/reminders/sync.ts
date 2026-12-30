import type { Database } from '../db/database.ts';
import { planReminders, type Reminder } from '../domain/reminders.ts';
import { createRecurringRepository } from '../repositories/recurring.ts';
import { createSettingsRepository } from '../repositories/settings.ts';

/** What the phone's notifications must be able to do. Tests use a stand-in. */
export interface ReminderDevice {
  isAllowed(): Promise<boolean>;
  /** Only this app's reminders. `handle` is what `cancel` needs. */
  list(): Promise<{ handle: string; id: string }[]>;
  cancel(handle: string): Promise<void>;
  schedule(reminder: Reminder): Promise<void>;
}

/**
 * Returns a function that makes the waiting reminders match the database. It works out everything
 * again each time, so calling it after any change is enough, and calling it too often does no harm.
 */
export function createReminderSync(db: Database, device: ReminderDevice, now: () => Date = () => new Date()) {
  async function run(): Promise<void> {
    const settings = await createSettingsRepository(db).get();
    const schedules = await createRecurringRepository(db).list();
    const planned = (await device.isAllowed()) ? planReminders(settings, schedules, now()) : [];

    const missing = new Map(planned.map((reminder) => [reminder.id, reminder]));
    for (const { handle, id } of await device.list()) {
      // Deleting also finds a second copy, which is then not in the map any more.
      if (!missing.delete(id)) await device.cancel(handle);
    }
    for (const reminder of missing.values()) await device.schedule(reminder);
  }

  let last: Promise<unknown> = Promise.resolve();
  return (): Promise<void> => {
    // One after another: two at the same time would both schedule what is missing.
    const result = last.then(run);
    last = result.catch(() => undefined);
    return result;
  };
}
