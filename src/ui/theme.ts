import { Platform, StyleSheet } from 'react-native';

/** On Android a button is a filled box with white text, which its usual colors already suit in the dark. */
const isIos = Platform.OS === 'ios';

const LIGHT = {
  background: '#fff',
  text: '#000',
  placeholder: '#777',
  inputBorder: '#888',
  line: '#ccc',
  axis: '#bbb',
  cell: '#eee',
  problem: '#b00020',
  /** The system's own color. */
  button: undefined as string | undefined,
  dangerButton: '#b00020',
  bar: '#257de0',
  /** In this order neighbors stay distinguishable with color blindness. Checked on this background. */
  ring: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'],
  ringRest: '#767676',
};

export type Colors = typeof LIGHT;

const DARK: Colors = {
  background: '#191919',
  text: '#f2f2f2',
  placeholder: '#999',
  inputBorder: '#888',
  line: '#444',
  axis: '#666',
  cell: '#333',
  problem: '#ff6b6b',
  button: isIos ? '#4da3ff' : undefined,
  dangerButton: isIos ? '#ff6b6b' : '#b00020',
  bar: '#338ced',
  ring: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'],
  ringRest: '#8a8a8a',
};

const createStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { padding: 20, paddingBottom: 60, gap: 10 },
    heading: { fontSize: 18, fontWeight: '600', marginTop: 10 },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    input: { borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 6, padding: 10, color: colors.text },
    grow: { flex: 1 },
    problem: { color: colors.problem },
    item: { borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, gap: 4 },
    strong: { fontWeight: '600' },
    small: { fontSize: 11 },
    placeholder: { color: colors.placeholder },
    /** Cells of equal width: give each one `grow` or `gridText`. */
    gridRow: { flexDirection: 'row', alignItems: 'center' },
    gridText: { flex: 1, textAlign: 'center' },
    /** For a form that covers the whole screen. */
    belowStatusBar: { paddingTop: 60 },
    /** Without `gap`, which would also be added around the parts of a long list that are not drawn. */
    list: { padding: 20, paddingBottom: 60 },
    listHeader: { gap: 10 },
    listItem: { marginTop: 10 },
  });

const THEMES = {
  light: { isDark: false, colors: LIGHT, styles: createStyles(LIGHT) },
  dark: { isDark: true, colors: DARK, styles: createStyles(DARK) },
};

export const themeFor = (isDark: boolean) => (isDark ? THEMES.dark : THEMES.light);
