// The first view assembles itself, once per visit: under 1.5 s, and only when landing at the top of the page. Runs before the first paint,
// so nothing flashes. Every part is the page's own and rests where it belongs: taking the class away at any moment shows the finished page.
(d => {
  const asked = new URLSearchParams(location.search).has('intro'); // ?intro plays it again
  let seen = false;
  try { seen = sessionStorage.jkSeen; sessionStorage.jkSeen = 1; } catch { /* private mode: play it */ }
  if ((!asked && (seen || location.hash)) || matchMedia('(prefers-reduced-motion:reduce)').matches || !CSS.supports('animation-timing-function', 'linear(0,1)')) return;
  d.classList.add('intro');
  const ends = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
  const done = () => { d.classList.remove('intro', 'go'); for (const e of ends) removeEventListener(e, done); };
  for (const e of ends) addEventListener(e, done, { passive: true });
  const start = () => {
    // Wait for the plate to decode, but never longer than 350 ms: the words matter more than the picture.
    const pictures = [...document.querySelectorAll('.roll img')].map(i => i.decode().catch(() => {}));
    Promise.race([Promise.all([document.fonts.ready, ...pictures]), new Promise(r => setTimeout(r, 350))]).then(() => { d.classList.add('go'); setTimeout(done, 1900); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  setTimeout(() => { if (!d.classList.contains('go')) done(); }, 2500); // a page still arriving is shown as it is
})(document.documentElement);
