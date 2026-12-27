import { StyleSheet, type TextStyle } from 'react-native';

/** The silver-on-black tokens of docs/design/plan-act-review.md. Dark only. */
export const c = {
  bg: '#0A0A0A', surface: '#121212', raised: '#1A1A1A', hairline: '#262626', border: '#3A3A3A', track: 'rgba(255,255,255,0.10)', trackStrong: '#5C5C5C',
  text: '#F2F2F2', second: '#A3A3A3', third: '#8A8A8A', silver: '#D9D9D9', onChrome: '#0A0A0A',
  chrome: ['#FAFAFA', '#BEBEBE', '#E8E8E8'] as const,
};
export const gap = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 };
export const gutter = 20;
export const SERIF = 'Newsreader', SERIF_ITALIC = 'Newsreader-Italic';
const t = <T extends Record<string, TextStyle>>(x: T) => StyleSheet.create(x);
export const type = t({
  body: { fontSize: 16, lineHeight: 23, color: c.text },
  second: { fontSize: 15, lineHeight: 21, color: c.second },
  small: { fontSize: 13, lineHeight: 18, color: c.third },
  strong: { fontSize: 16, lineHeight: 22, color: c.text, fontWeight: '600' },
  label: { fontSize: 11, lineHeight: 15, color: c.third, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase' },
});
