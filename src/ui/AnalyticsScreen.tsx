import { ScrollView, Text } from 'react-native';

import { styles } from './shared.tsx';

/** Holds the place of the section until it is built. */
export function AnalyticsScreen() {
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.heading}>Analytics</Text>
      <Text>Not available yet. The calendar and the daily amounts will be here. For totals, use Summary.</Text>
    </ScrollView>
  );
}
