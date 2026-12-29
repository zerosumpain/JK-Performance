import { StyleSheet, type TextStyle } from 'react-native';

/** Cast iron: the website's and the studio's tokens (server/site/cast.css, server/desk/app.css, dark). Dark only. */
export const c = {
  bg: '#0A0A0A', surface: '#141414', raised: '#1D1D1D', control: '#2C2C2C', hairline: '#2E2E2E', border: '#3A3A3A', track: 'rgba(255,255,255,0.10)', trackStrong: '#7D7D7D',
  text: '#F2F2F2', second: '#C2C2C2', third: '#A3A3A3', silver: '#D9D9D9', onChrome: '#0A0A0A',
  chrome: ['#FAFAFA', '#BEBEBE', '#E8E8E8'] as const,
  /** The trainer's screens only, always beside a word. */
  attention: '#D98E5B', urgent: '#E8816F', good: '#9FB39A',
};
export const gap = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 };
/** Slabs touch, with a seam between them, and have hard corners. */
export const gutter = 20, seam = 4, corner = 4;
/** Each is one file with one weight (scripts/make-fonts.py). Never add fontWeight or fontStyle: Android would fake it. */
export const font = { poster: 'JKCast-Poster', name: 'JKCast-Name', strong: 'JKCast-Strong', body: 'JKCast-Body' };
/** How far titles and big figures grow with the phone's text size. Body text grows as far as it is asked to. */
export const GROW = 1.2;
const t = <T extends Record<string, TextStyle>>(x: T) => StyleSheet.create(x);
export const type = t({
  body: { fontFamily: font.body, fontSize: 17, lineHeight: 24, color: c.text },
  second: { fontFamily: font.body, fontSize: 17, lineHeight: 24, color: c.second },
  small: { fontFamily: font.body, fontSize: 15, lineHeight: 21, color: c.third },
  strong: { fontFamily: font.strong, fontSize: 17, lineHeight: 24, color: c.text },
  name: { fontFamily: font.name, fontSize: 18.5, lineHeight: 24, color: c.text },
  area: { fontFamily: font.poster, fontSize: 24, lineHeight: 28, color: c.text },
  tiny: { fontFamily: font.strong, fontSize: 13.5, lineHeight: 18, color: c.third },
});
