// Movement for the home page. Nothing here is needed to read, choose or send anything: without it (or with reduced motion) the page is already
// finished. It moves only transforms, never holds back a word, and never touches the scroll.
const $ = (q, el = document) => el.querySelector(q), $$ = (q, el = document) => [...el.querySelectorAll(q)];
const still = matchMedia('(prefers-reduced-motion:reduce)').matches, timelines = CSS.supports('animation-timeline', 'view()');
const LAND = 'cubic-bezier(.2,.9,.25,1)', PRESS = 'cubic-bezier(.3,0,.1,1)';
const below = el => el.getBoundingClientRect().top > innerHeight * 0.92;
/** Calls `fn` once, when an element that starts below the fold comes into view. */
function arrive(els, ready, fn, at = '0px 0px -12% 0px') {
  const late = els.filter(below);
  late.forEach(ready);
  const io = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) { io.unobserve(e.target); fn(e.target); } }, { rootMargin: at });
  late.forEach(el => io.observe(el));
}

// MARK: - Choosing something goes to the form with it chosen (without a script the link opens the form's own page, chosen too)

const form = $('#enquire form');
function want(value) {
  const radio = form && $$('input[name=interest]', form).find(i => i.value === value), list = form && $('select[name=interest]', form);
  if (radio) radio.checked = true; else if (list) list.value = value; else return false;
  form.dispatchEvent(new Event('change'));
  return true;
}
// What was chosen is said again above the form, with the price they were looking at, which goes with the enquiry too.
const line = $('#chose'), term = document.createElement('input');
term.type = 'hidden'; term.name = 'term';
let choosing = false;
function say() {
  const o = $('input[name=interest]:checked', form) ?? $('select[name=interest]', form)?.selectedOptions[0];
  // How often they were looking at paying; a plan without that price is said at its own first one.
  const costs = JSON.parse(o.dataset.costs || '{}'), asked = $('.term input:checked')?.value, every = costs[asked] ? asked : Object.keys(costs)[0] ?? '';
  if (!o.value) { term.remove(); line.textContent = 'Not sure yet? That’s fine. Tell me what you can.'; return; }
  const name = document.createElement('b'), words = document.createElement('span'), other = document.createElement('a');
  name.textContent = (o.closest('label') ?? o).textContent.trim();
  words.append('You chose ', name, every ? `, ${costs[every]}.` : '.');
  other.href = '#f-interest'; other.textContent = 'Change';
  term.value = every;
  if (every) form.append(term); else term.remove();
  if (line.textContent !== words.textContent + other.textContent) line.replaceChildren(words, other);
}
form?.addEventListener('change', () => { if (choosing) say(); });
for (const i of $$('.term input')) i.addEventListener('change', () => {
  if (choosing) say();
  // The links say it too, for one opened in a tab of its own.
  for (const a of $$(`.p-${i.value} [data-want]`)) a.href = a.getAttribute('href').replace(/term=\w+/, `term=${i.value}`);
});
for (const a of $$('[data-want]')) a.addEventListener('click', e => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || !want(a.dataset.want)) return;
  e.preventDefault();
  choosing = true;
  say();
  // One column: go to the form itself, past the heading. A finger gets no keyboard over the page until it asks for one.
  const one = matchMedia('(max-width:820px)').matches, touch = matchMedia('(pointer:coarse)').matches;
  (one ? line : $('#enquire')).scrollIntoView({ behavior: still ? 'auto' : 'smooth' });
  history.replaceState(null, '', '#enquire');
  if (touch) line.tabIndex = -1;
  (touch ? line : $('input[name=name]', form)).focus({ preventScroll: true });
});
// Leaving by "Send" and coming back: the button must work again.
form?.addEventListener('submit', () => { const b = $('.send', form); setTimeout(() => { b.disabled = true; $('span', b).textContent = 'Sending'; }); });
addEventListener('pageshow', e => { if (e.persisted && form) { const b = $('.send', form); b.disabled = false; $('span', b).textContent = 'Send enquiry'; } });

// MARK: - The bar beside the form carries whatever is chosen

const rig = $('.rig');
if (form && rig) {
  const bar = document.createElement('div');
  bar.className = 'bar';
  const collar = document.createElement('i');
  collar.className = 'col';
  bar.append(collar);
  rig.append(bar);
  rig.hidden = false;
  let now = '';
  const chosen = () => (($('input[name=interest]:checked', form) ?? $('select[name=interest]', form)?.selectedOptions[0])?.dataset.plates ?? '');
  const load = () => {
    const next = chosen();
    if (next === now) return;
    // Plates both choices share stay where they are, as they would on a real bar.
    const have = now ? now.split('|') : [], names = next ? next.split('|') : [];
    let keep = 0;
    while (keep < have.length && have[keep] === names[keep]) keep++;
    now = next;
    const old = $$('.pl:not([data-gone])', bar).slice(keep);
    old.forEach((p, i) => {
      if (still) return p.remove();
      p.dataset.gone = '';
      const box = { left: p.offsetLeft, top: p.offsetTop };
      p.style.position = 'absolute'; p.style.left = `${box.left}px`; p.style.top = `${box.top}px`;
      p.animate({ transform: ['none', 'translateX(70vw)'] }, { duration: 420, delay: (old.length - 1 - i) * 35, easing: 'cubic-bezier(.6,0,.9,.4)', fill: 'forwards' }).finished.then(() => p.remove());
    });
    names.slice(keep).forEach((t, i) => {
      const p = document.createElement('div'), s = document.createElement('span');
      p.className = 'pl'; s.textContent = t; p.append(s);
      p.style.setProperty('--i', keep + i); p.style.setProperty('--w', `min(${/^\d+$/.test(t) ? 34 : 44}px, ${(74 / Math.max(6, names.length)).toFixed(1)}%)`);
      bar.append(p);
      if (!still) p.animate({ transform: ['translateX(60vw)', 'none'] }, { duration: 560, delay: (old.length ? 160 : 0) + i * 60, easing: LAND, fill: 'backwards' });
    });
  };
  form.addEventListener('change', load);
  load();
}

if (!still) {
  // MARK: - Headings are set down once, as they come into view
  arrive($$('.land'), el => el.classList.add('up'), el => el.classList.remove('up'));

  // MARK: - The price bar loads, plate by plate: one bar across the plans, or on a phone each plan's own as it is reached
  arrive($$(innerWidth > 820 ? '.load:not(.many)' : '.plan'), el => el.classList.add('off'), el => {
    el.classList.add('on');
    el.classList.remove('off');
    setTimeout(() => el.classList.remove('on'), 1600);
  }, '0px 0px -30% 0px');

  // MARK: - From one way of paying to another: the figures turn like the counter on a machine
  const reel = (el, from) => {
    if (!el || el.dataset.turning || !CSS.supports('overflow-y', 'clip')) return;
    const sup = $('sup', el), text = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(''), was = from.replace(/\D/g, '');
    if (!/\d/.test(text)) return;
    // Only what changes turns. The figures start set as the old price was and move out at once to where the new one puts them, so each
    // place has room for what passes through it; a place the old price did not have starts empty rather than at 0.
    const digits = text.replace(/\D/g, ''), pad = was.slice(0, digits.length).padStart(digits.length, ' '), face = document.createElement('span');
    face.setAttribute('aria-hidden', 'true');
    face.className = 'reels';
    const cells = [];
    let k = 0;
    for (const ch of text) {
      const cell = document.createElement('i');
      if (/\d/.test(ch)) {
        const old = pad[k], strip = document.createElement('b'), size = document.createElement('em');
        const steps = old === ' ' ? (+ch || 10) : (+ch - old + 10) % 10, first = old === ' ' ? 0 : +old;
        for (let i = 0; i <= steps; i++) { const d = document.createElement('u'); d.textContent = i === 0 && old === ' ' ? '' : (first + i) % 10; strip.append(d); }
        cell.className = 'reel';
        size.textContent = ch; // holds the width of the figure it ends on
        cell.append(size, strip);
        cells.push({ cell, strip, steps, at: k++ });
      } else { cell.textContent = ch; cells.push({ cell, gone: k > 0 && pad[k - 1] === ' ' }); }
      face.append(cell);
    }
    const plain = [...el.childNodes].filter(n => n.nodeType === 3), quiet = document.createElement('span');
    quiet.className = 'vh'; quiet.textContent = text;
    const lineOf = node => { const r = document.createRange(); r.selectNodeContents(node); return r.getBoundingClientRect().top; }, rest = lineOf(plain[0]);
    el.dataset.turning = '1';
    plain.forEach(n => n.remove());
    el.prepend(face, quiet);
    face.style.transform = `translateY(${rest - lineOf(face.firstChild)}px)`; // part of a pixel: so the change back to plain text can't be seen
    const wide = x => x.getBoundingClientRect().width, runs = [];
    for (const c of cells) { c.to = wide(c.cell); c.from = c.gone ? 0 : c.strip ? wide(c.strip.firstChild) : c.to; }
    let shift = 0;
    for (const c of cells) {
      if (shift || c.gone) runs.push(c.cell.animate({ transform: [`translateX(${shift}px)`, 'none'] }, { duration: 340, easing: LAND, fill: 'both' }));
      if (c.gone) runs.push(c.cell.animate({ opacity: [0, 1] }, { duration: 300, delay: 120, fill: 'both' }));
      if (c.steps) runs.push(c.strip.animate({ transform: ['none', `translateY(${-100 * c.steps / (c.steps + 1)}%)`] }, { duration: 480 + c.at * 110, easing: 'cubic-bezier(.3,0,.12,1)', fill: 'both' }));
      shift += c.from - c.to;
    }
    Promise.all(runs.map(r => r.finished))
      .finally(() => { face.remove(); quiet.remove(); el.insertBefore(document.createTextNode(text), sup); delete el.dataset.turning; });
  };
  const figure = plan => $$('.t .num', plan).find(n => n.offsetParent), figures = new Map($$('.plan').map(p => [p, figure(p)]));
  for (const input of $$('.term input')) input.addEventListener('change', () => {
    for (const [plan, was] of figures) { const now = figure(plan); figures.set(plan, now); if (now && was && now !== was) reel(now, was.firstChild.textContent ?? ''); }
  });

  // MARK: - The plate has weight: it gives a little towards the pointer, late, and comes back
  const hero = $('.hero'), heft = $('.heft');
  if (heft && matchMedia('(hover:hover) and (pointer:fine)').matches) {
    let x = 0, y = 0, tx = 0, ty = 0, going = false;
    const step = () => {
      x += (tx - x) * 0.045; y += (ty - y) * 0.045;
      heft.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
      if (Math.abs(tx - x) + Math.abs(ty - y) > 0.05) requestAnimationFrame(step); else going = false;
    };
    const go = () => { if (!going) { going = true; requestAnimationFrame(step); } };
    hero.addEventListener('pointermove', e => { tx = (e.clientX / innerWidth - 0.5) * -26; ty = (e.clientY / innerHeight - 0.5) * -20; go(); }, { passive: true });
    hero.addEventListener('pointerleave', () => { tx = ty = 0; go(); });
  }

  // MARK: - Browsers without scroll timelines get the same movements from the nearest thing they have
  if (!timelines) {
    arrive($$('.step'), el => el.classList.add('wait'), el => { el.classList.add('came'); el.classList.remove('wait'); }, '0px 0px -25% 0px');
    const turn = $('.hero .turn');
    let due = false;
    const from = innerWidth > 820 ? 43 : 22;
    addEventListener('scroll', () => {
      if (due || scrollY > innerHeight) return;
      due = true;
      requestAnimationFrame(() => { due = false; turn.style.transform = `rotate(${from + (106 - from) * Math.min(1, scrollY / innerHeight)}deg)`; });
    }, { passive: true });
  }
  if (!CSS.supports('interpolate-size', 'allow-keywords')) for (const d of $$('.ask details')) d.addEventListener('toggle', () => {
    if (d.open) $$('p', d).forEach(p => p.animate({ transform: ['translateY(-14px)', 'none'], opacity: [0.3, 1] }, { duration: 320, easing: PRESS }));
  });
}
