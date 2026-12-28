/**
 * A QR code for the authenticator link (ISO 18004): byte mode, error level L,
 * versions 1 to 10 (up to 271 bytes). `qr(text)` returns rows of booleans, true = dark.
 */
const EC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18]; // error bytes per block, by version
const BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4];
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346]; // data + error bytes
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorBytes(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = [...gen, 0]; gen.forEach((g, j) => { next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
  const rem = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rem[i]; if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); }); }
  return rem.slice(data.length);
}

/** Bits of `value` followed by its BCH remainder for `poly`. */
function bch(value, poly, bits) {
  let r = value << bits;
  for (let i = 31 - Math.clz32(r); i >= bits; i--) if ((r >> i) & 1) r ^= poly << (i - bits);
  return (value << bits) | r;
}

const MASKS = [(r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

function codewords(bytes, v) {
  const room = TOTAL[v] - EC[v] * BLOCKS[v], bits = [];
  const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xfd) data.push(pad);
  // Split into blocks (the later ones may hold one byte more), then interleave.
  const short = Math.floor(room / BLOCKS[v]), long = room % BLOCKS[v], blocks = [];
  for (let i = 0, at = 0; i < BLOCKS[v]; i++) { const n = short + (i >= BLOCKS[v] - long ? 1 : 0); blocks.push(data.slice(at, at + n)); at += n; }
  const ec = blocks.map(b => errorBytes(b, EC[v])), out = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < EC[v]; i++) for (const e of ec) out.push(e[i]);
  return out;
}

export function qr(text) {
  const bytes = Buffer.from(text, 'utf8');
  const v = TOTAL.findIndex((t, i) => i && (t - EC[i] * BLOCKS[i]) * 8 >= 4 + (i < 10 ? 8 : 16) + bytes.length * 8);
  if (v < 1) throw new Error('Too long for a QR code');
  const size = 17 + 4 * v, grid = Array.from({ length: size }, () => Array(size).fill(null));
  const set = (r, c, dark) => { if (r >= 0 && c >= 0 && r < size && c < size) grid[r][c] = dark; };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, d !== 2 && d < 4);
    }
  }
  for (const r of ALIGN[v]) for (const c of ALIGN[v]) {
    if (grid[r][c] !== null) continue;
    for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) set(r + y, c + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) { grid[6][i] ??= i % 2 === 0; grid[i][6] ??= i % 2 === 0; }
  const format = mask => {
    const f = bch((1 << 3) | mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = !!((f >> i) & 1);
      if (i < 6) set(i, 8, dark); else if (i < 8) set(i + 1, 8, dark); else set(size - 15 + i, 8, dark);
      if (i < 8) set(8, size - 1 - i, dark); else set(8, i === 8 ? 7 : 14 - i, dark);
    }
    set(size - 8, 8, true);
  };
  format(0);
  if (v > 6) {
    const info = bch(v, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const r = Math.floor(i / 3), c = size - 11 + (i % 3), dark = !!((info >> i) & 1); set(r, c, dark); set(c, r, dark); }
  }
  const cells = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) for (const c of [right, right - 1]) { const r = up ? size - 1 - i : i; if (grid[r][c] === null) cells.push([r, c]); }
  }
  const words = codewords(bytes, v), bit = i => !!((words[i >> 3] >> (7 - (i & 7))) & 1);
  let best = null;
  MASKS.forEach((mask, m) => {
    cells.forEach(([r, c], i) => { grid[r][c] = (i < words.length * 8 && bit(i)) !== mask(r, c); });
    format(m);
    const score = penalty(grid);
    if (!best || score < best.score) best = { score, rows: grid.map(r => [...r]) };
  });
  return best.rows;
}

/** How hard a pattern is to scan: long runs, solid squares, finder look-alikes, and too dark or light overall. */
function penalty(g) {
  const n = g.length, lines = [...g, ...g.map((_, c) => g.map(r => r[c]))];
  let p = 0, dark = 0;
  for (const line of lines) {
    const s = line.map(x => (x ? 1 : 0)).join('');
    for (const run of s.match(/0{5,}|1{5,}/g) ?? []) p += run.length - 2;
    for (const look of ['10111010000', '00001011101']) for (let i = s.indexOf(look); i >= 0; i = s.indexOf(look, i + 1)) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (g[r][c]) dark++;
    if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}
