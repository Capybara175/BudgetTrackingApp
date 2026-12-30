import {
  AndroidImportance,
  cancelScheduledNotificationAsync,
  getAllScheduledNotificationsAsync,
  getPermissionsAsync,
  IosAuthorizationStatus,
  requestPermissionsAsync,
  SchedulableTriggerInputTypes,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type NotificationPermissionsStatus,
} from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import type { Database } from '../db/database.ts';
import { createReminderSync, type ReminderDevice } from './sync.ts';

/** Local notifications only: the app never asks for a push token, so nothing is sent to a server. */
const CHANNEL = 'reminders';

// While the app is open, a reminder appears without a sound.
setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

const allows = ({ granted, ios }: NotificationPermissionsStatus) =>
  granted || ios?.status === IosAuthorizationStatus.PROVISIONAL;

/** Android shows notifications, and asks for permission, only once there is a channel. */
async function prepareChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await setNotificationChannelAsync(CHANNEL, { name: 'Budget Tracker', importance: AndroidImportance.DEFAULT });
}

export const areRemindersAllowed = async () => allows(await getPermissionsAsync());

/** Asks once. After a refusal only the phone's settings can allow it, so those are opened if `opensSettings`. */
export async function allowReminders({ opensSettings }: { opensSettings: boolean }): Promise<boolean> {
  await prepareChannel();
  const current = await getPermissionsAsync();
  if (allows(current)) return true;
  if (current.canAskAgain) return allows(await requestPermissionsAsync());
  if (opensSettings) await Linking.openSettings();
  return false;
}

const device: ReminderDevice = {
  isAllowed: areRemindersAllowed,
  async list() {
    return (await getAllScheduledNotificationsAsync()).flatMap(({ identifier, content }) => {
      const id = content.data?.reminder;
      return typeof id === 'string' ? [{ handle: identifier, id }] : [];
    });
  },
  cancel: cancelScheduledNotificationAsync,
  async schedule({ id, title, body, trigger }) {
    if (trigger.kind === 'once' && trigger.at <= Date.now()) return; // Its time came while scheduling others.
    await prepareChannel();
    await scheduleNotificationAsync({
      identifier: id,
      content: { title, body, data: { reminder: id } },
      trigger:
        trigger.kind === 'once'
          ? { type: SchedulableTriggerInputTypes.DATE, date: trigger.at, channelId: CHANNEL }
          : { type: SchedulableTriggerInputTypes.DAILY, hour: trigger.hour, minute: trigger.minute, channelId: CHANNEL },
    });
  },
};

const syncs = new WeakMap<Database, () => Promise<void>>();

/** Makes the waiting reminders match the database. */
export function syncReminders(db: Database): Promise<void> {
  let sync = syncs.get(db);
  if (!sync) syncs.set(db, (sync = createReminderSync(db, device)));
  return sync();
}

/** For after a change that is already saved: it must not look as if that had failed. Opening the app tries again. */
export const refreshReminders = (db: Database): void => void syncReminders(db).catch(() => undefined);
