import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { Database } from '../db/database.ts';
import type { ReminderSettings } from '../domain/types.ts';
import { allowReminders, areRemindersAllowed, syncReminders } from '../reminders/reminders.ts';
import { createSettingsRepository } from '../repositories/settings.ts';
import { useDisplay } from './display.tsx';
import { Button, Text, TextInput } from './elements.tsx';
import { YesOrNo } from './shared.tsx';

/** `isSaved` tells a failure to schedule from a failure to save. */
type Result = 'saved' | { error: unknown; isSaved: boolean } | null;

export function ReminderSection({ db }: { db: Database }) {
  const { t, messageOf, styles } = useDisplay();
  const [repository] = useState(() => createSettingsRepository(db));
  /** Null until loaded. */
  const [saved, setSaved] = useState<ReminderSettings | null>(null);
  const [dueTime, setDueTime] = useState('');
  const [dailyTime, setDailyTime] = useState('');
  const [isAllowed, setIsAllowed] = useState(true);
  /** Put into words when drawn, because the language can change on this screen. */
  const [result, setResult] = useState<Result>(null);
  const busy = useRef(false);

  useEffect(() => {
    let active = true;
    repository.get().then(
      (settings) => {
        if (!active) return;
        setSaved(settings);
        setDueTime(settings.dueReminderTime);
        setDailyTime(settings.dailyReminderTime);
      },
      (error: unknown) => {
        if (active) setResult({ error, isSaved: false });
      },
    );
    const check = () =>
      areRemindersAllowed().then(
        (allowed) => {
          if (active) setIsAllowed(allowed);
        },
        () => undefined, // Saving reports a problem with notifications.
      );
    void check();
    // The user may come back from the phone's settings.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [repository]);

  /** One at a time, because asking for permission can take long. */
  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
    } finally {
      busy.current = false;
    }
  }

  async function schedule(asksFirst: boolean, opensSettings = false) {
    try {
      setIsAllowed(asksFirst ? await allowReminders({ opensSettings }) : await areRemindersAllowed());
      await syncReminders(db);
    } catch (error) {
      setResult({ error, isSaved: true });
    }
  }

  const change = (changes: Partial<ReminderSettings>, success: Result = null) =>
    run(async () => {
      try {
        await repository.setReminders(changes);
      } catch (error) {
        setResult({ error, isSaved: false });
        return;
      }
      setSaved((current) => current && { ...current, ...changes });
      setResult(success);
      await schedule(changes.remindsOfDue === true || changes.remindsDaily === true);
    });

  function describe(shown: NonNullable<Result>): string {
    if (shown === 'saved') return t('Saved');
    const problem = messageOf(shown.error);
    return shown.isSaved ? t('Saved, but the reminders could not be updated: {problem}', { problem }) : problem;
  }

  const timeInput = (label: string, value: string, onChange: (text: string) => void) => (
    <TextInput
      style={styles.input}
      accessibilityLabel={label}
      placeholder={t('Time (HH:MM), 24-hour clock')}
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      value={value}
      onChangeText={onChange}
    />
  );

  return (
    <>
      <Text style={styles.heading}>{t('Reminders')}</Text>
      <Text>{t('Reminders come from this phone and never show amounts or names. They work without internet.')}</Text>
      {saved ? (
        <>
          <Text>{t('Remind me when a recurring transaction is due:')}</Text>
          <YesOrNo
            value={saved.remindsOfDue}
            // Together with the time as it is typed, so that the reminder never comes at another one.
            onChange={(remindsOfDue) => void change(remindsOfDue ? { remindsOfDue, dueReminderTime: dueTime.trim() } : { remindsOfDue })}
          />
          {timeInput(t('Time of the due date reminder'), dueTime, setDueTime)}
          <Text>{t('Remind me every day to record my spending:')}</Text>
          <YesOrNo
            value={saved.remindsDaily}
            onChange={(remindsDaily) => void change(remindsDaily ? { remindsDaily, dailyReminderTime: dailyTime.trim() } : { remindsDaily })}
          />
          {timeInput(t('Time of the daily reminder'), dailyTime, setDailyTime)}
          <Button
            title={t('Save times')}
            onPress={() =>
              void change({ dueReminderTime: dueTime.trim(), dailyReminderTime: dailyTime.trim() }, 'saved')
            }
          />
          {!isAllowed && (saved.remindsOfDue || saved.remindsDaily) ? (
            <>
              <Text style={styles.problem}>
                {t('Notifications are not allowed for this app, so no reminders will come.')}
              </Text>
              <Button
                title={t('Allow notifications')}
                onPress={() =>
                  void run(() => {
                    setResult(null);
                    return schedule(true, true);
                  })
                }
              />
            </>
          ) : null}
        </>
      ) : null}
      {result ? <Text accessibilityRole="alert">{describe(result)}</Text> : null}
    </>
  );
}
