/*
 * The shell's own glyphs: square-ended strokes on a 24 grid, drawn to sit
 * beside the heavy lettering (the Material symbols in symbols.js are for
 * everything inside a page). Keys are nav ids and the top row's buttons; a
 * place without one here falls back to its registered symbol.
 */
import { icon } from './core.js';

const D = {
  today: 'M4 4h7v16H4zM14 4h6v6h-6zM14 14h6v6h-6z',
  clients: 'M4 20v-3.5h10V20M9 12.5a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4zM16 5.5a3.4 3.4 0 0 1 0 6.6M17.5 16.5H20V20',
  messages: 'M4 5h16v11.5H10L5.5 20v-3.5H4z',
  schedule: 'M4 6h16v14H4zM4 10.5h16M8.5 3.5V6M15.5 3.5V6',
  programs: 'M2.5 12h19M6 7v10M9.5 5v14M14.5 5v14M18 7v10',
  billing: 'M3.5 6.5h17v11h-17zM12 14.2a2.2 2.2 0 1 0 0-4.400 2.2 2.2 0 0 0 0 4.400z',
  news: 'M4 4h8.5L20 11.5 11.5 20 4 12.5zM8.3 8.3h.01',
  website: 'M4 5h16v14H4zM4 9.5h16',
  account: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20',
  plus: 'M12 5v14M5 12h14',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6M4 17h16M10.5 20.5h3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};
const SVG = 'http://www.w3.org/2000/svg';
/** glyph('clients', 22, 'group'): the stroke glyph, or the symbol `fallback` when there is none. */
export function glyph(name, size = 22, fallback = 'chevron_right') {
  if (!D[name]) return icon(fallback, size);
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, class: 'g', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', D[name]);
  svg.append(path);
  return svg;
}
