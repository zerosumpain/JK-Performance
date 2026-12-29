import { createHash } from 'node:crypto';
import { raw } from './http.mjs';
import { landingPage } from './landing.mjs';
import { sitePage } from './site.mjs';
import { assetFile } from './siteassets.mjs';
import { bar, csp, esc, mailto, shortPage } from './sitekit.mjs';

/**
 * The public pages around the home page: privacy, help, the iPhone holding page,
 * the pages a payment comes back to, and "not here". All in the site's one look
 * (sitekit.mjs, server/site/pages.css), with no script unless a page says so.
 */
const HEADERS = { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' };
export const escapeHtml = esc;

const html = (title, body, { description } = {}) => raw(200, { ...HEADERS, 'cache-control': 'public, max-age=300', 'content-security-policy': csp() },
  shortPage({ title, body, description, robots: 'index,follow' }));

/** A reading page: each <h2> starts a part, its heading on the left and what it says on the right. */
function parts(text) {
  const [lead, ...rest] = text.split('<h2>');
  return `${lead}<div class="parts">${rest.map(x => { const [h, b] = x.split('</h2>'); return `<section class="part"><h2>${h}</h2><div>${b.trim()}</div></section>`; }).join('')}</div>`;
}

/**
 * A short page in the same style that is never cached: the payment pages (/pay/…). `script` is one inline
 * script (the hand-back to the app), and the policy allows that one by its hash and nothing else. `plates`: what has arrived, on the bar.
 */
export const plainPage = (status, title, body, { script = null, plates = [] } = {}) => raw(status, {
  ...HEADERS,
  'cache-control': 'no-store',
  'content-security-policy': csp({ scripts: script ? `'sha256-${createHash('sha256').update(script).digest('base64')}'` : undefined, form: "'none'" }),
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
}, shortPage({ title, links: false, body: `${body}${bar(plates)}${script ? `<script>${script}</script>` : ''}` }));

/** For someone who followed an address that isn't there. The app and the studio still get JSON (app.mjs decides). */
export const notFoundPage = () => raw(404, { ...HEADERS, 'cache-control': 'no-store', 'content-security-policy': csp() }, shortPage({
  title: 'Not found', body: `<h1>Nothing on this bar.</h1><p>That page isn’t here. The address may be mistyped, or the page has moved.</p><p><a class="btn btn-steel lit" href="/"><span>Go to the home page</span></a></p>${bar()}` }));

/** The home page: always asked for again, so a price changed in the studio is there at the next visit, and unchanged costs nothing. */
function home(req, ctx) {
  const page = landingPage(sitePage(ctx.db, ctx.config), ctx.config);
  const headers = { ...HEADERS, 'cache-control': 'no-cache', etag: `"${createHash('sha256').update(page.html).digest('base64url').slice(0, 22)}"`, 'content-security-policy': page.csp, 'referrer-policy': 'strict-origin-when-cross-origin' };
  return (req.headers['if-none-match'] ?? '').includes(headers.etag) ? raw(304, headers, '') : raw(200, headers, page.html);
}

const siteUrl = c => String(c.siteUrl || c.publicUrl || '').replace(/\/$/, '');
const text = (type, body) => raw(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' }, body);
const sitemap = c => text('application/xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/privacy', '/support'].map(p => `<url><loc>${esc(siteUrl(c) + p)}</loc></url>`).join('')}</urlset>\n`);
const robots = c => text('text/plain', `User-agent: *\nDisallow: /api/\nDisallow: /desk\nDisallow: /pay/\nSitemap: ${siteUrl(c)}/sitemap.xml\n`);
const favicon = () => raw(200, { 'content-type': 'image/x-icon', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' }, assetFile('favicon.ico').body);

const ios = c => (c.iosAppUrl ? raw(302, { location: c.iosAppUrl, 'cache-control': 'no-store' }, '') : html('iPhone', `<h1>JK Performance for iPhone</h1>
<p>The iPhone app is on its way to the App Store. I’ll share the link here as soon as it’s live.</p>
<p>Questions in the meantime? Email ${mailto(c)}.</p>
<p><a class="btn" href="/#client"><span>Back</span></a></p>${bar()}`));

const privacy = c => html('Privacy', parts(`<h1>Privacy.</h1>
<p>This explains what the JK Performance app and website store about you, why, who can see it, and how to get it or delete it.</p>
<p class="meta">Last updated 28 December 2026</p>
<h2>Who we are</h2>
<p>JK Performance is a coaching service. The app's data is held on a server we run in the United Kingdom, reached through Cloudflare's network. Encrypted backups are kept on a second machine we run and with our backup storage provider. Contact: ${mailto(c)}.</p>
<h2>What we store</h2>
<ul>
<li><b>Account:</b> your name, your email and a random identifier from Apple or Google, whichever you sign in with. With Apple the email may be a private relay address. We never see your password.</li>
<li><b>Enquiries:</b> if you send the enquiry form on our website, your name, email, phone number if you give it, and your answers. We use them to reply to you about coaching, and delete them 12 months after we last hear from you or work on your enquiry, unless you become a client.</li>
<li><b>Training:</b> the plans your coach writes, the sets you log, your habits, food entries, weekly check-ins (including any pain or injury you mention), bookings, messages and voice notes.</li>
<li><b>Progress:</b> body measurements you enter and any progress photos you have sent.</li>
<li><b>Apple Health or Health Connect (only if you connect it):</b> daily steps, sleep, resting heart rate, active energy, body weight and distance, and your workouts (type, time, duration, energy, distance and average heart rate). Wearables like WHOOP, Oura and Garmin reach us only through them. The app only reads; it never writes to them.</li>
<li><b>Payments (only if you pay by card):</b> card payments are taken by Stripe, our payment provider. We keep your Stripe customer and subscription identifiers, your plan and what you have paid; your card details go to Stripe and never reach us.</li>
<li><b>Notifications (only if you turn them on):</b> a token from Apple or Google that lets us send notifications to your phone. They go through Apple's push service or Google's Firebase Cloud Messaging, and show the sender's name and the start of a message. News, free events and offers are sent as notifications only if you ask for them under News and offers, and you can switch them off there at any time; we keep your choice and when you made it.</li>
</ul>
<h2>Why, and the legal basis</h2>
<p>To reply to an enquiry you sent us (your consent, which you can withdraw by emailing us). To provide the coaching you signed up for (contract). Health information, including injuries and data from Apple Health or Health Connect, is special category data: we process it only with your explicit consent, which you give by entering it or by connecting Apple Health or Health Connect, and can withdraw at any time in the app. Notifications about news and offers are also sent only with your consent.</p>
<h2>Who can see it</h2>
<p>You and your coach, with one exception: your Apple Health or Health Connect data is seen by your coach only if you choose to share it (Settings › Let JK see it), and stops being visible to them the moment you turn sharing off. You can also choose Disconnect and erase there, which deletes everything synced from it. Progress photos are private to you and your coach. If you subscribe your calendar to the app's feed, that private link shows your sessions to whoever holds it; you can stop it in the app. Other members see only your first name, initial and distance on a challenge leaderboard you choose to join. We do not sell data, show adverts, or use third-party analytics or trackers in the app. Apple Health and Health Connect data is never used for advertising or shared with anyone else.</p>
<h2>How long we keep it</h2>
<p>For as long as you have an account. When you delete your account, everything is erased from the live system immediately, any card subscription is cancelled, and we ask Apple to end the app's Sign in with Apple link; encrypted backups age out within 90 days.</p>
<h2>Your rights</h2>
<p>In the app, under Settings: <b>Export my data</b> gives you everything we hold about you as a file; <b>Delete my account</b> erases it. You can also ask us to correct anything, or contact us about any other right under UK GDPR. You may complain to the Information Commissioner's Office (ico.org.uk).</p>`), { description: 'What the JK Performance app and website store about you, why, who can see it, and how to get it or delete it.' });

const support = c => html('Help', parts(`<h1>Help.</h1>
<p>Email ${mailto(c)} and I’ll reply within two working days.</p>
<h2>Delete your account</h2><p>In the app, open Settings, then Delete my account. It’s immediate and can’t be undone.</p>
<h2>Get a copy of your data</h2><p>In the app, open Settings, then Export my data.</p>
<h2>Get the app</h2><p>The links to it are <a href="/#client">on the home page</a>.</p>`), { description: 'Help with the JK Performance app: who to email, how to delete your account and how to get a copy of your data.' });

export function pageRoutes(r) {
  r.add('GET', '/', home, { public: true });
  r.add('GET', '/ios', (_req, ctx) => ios(ctx.config), { public: true });
  r.add('GET', '/privacy', (_req, ctx) => privacy(ctx.config), { public: true });
  r.add('GET', '/support', (_req, ctx) => support(ctx.config), { public: true });
  r.add('GET', '/sitemap.xml', (_req, ctx) => sitemap(ctx.config), { public: true });
  r.add('GET', '/robots.txt', (_req, ctx) => robots(ctx.config), { public: true });
  r.add('GET', '/favicon.ico', favicon, { public: true });
  r.add('GET', '/health', () => ({ ok: true }), { public: true });
}
