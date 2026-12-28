import { raw } from './http.mjs';
import { landingPage } from './landing.mjs';


const shell = (title, body) => `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · JK Performance</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#000;color:#f2f2f2;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:680px;margin:0 auto;padding:48px 20px 80px}
.mark{display:inline-grid;place-items:center;width:56px;height:56px;border:1px solid #999;border-radius:12px;font-weight:600;font-size:22px}
h1{font-size:32px;margin:20px 0 4px;letter-spacing:-.01em}h2{font-size:18px;margin:32px 0 6px}
.eyebrow{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#888}
p,li{color:#c8c8c8}a{color:#fff}
.card{background:#121212;border:1px solid #222;border-radius:14px;padding:16px 18px;margin:12px 0}
footer{margin-top:48px;font-size:13px;color:#777}
.btn{display:inline-block;margin-top:8px;padding:10px 20px;border-radius:12px;background:linear-gradient(#f4f4f4,#bdbdbd);color:#000;text-decoration:none;font-weight:600}
</style></head><body><main><div class="mark">JK</div>${body}
<footer>JK Performance · <a href="/privacy">Privacy</a> · <a href="/support">Support</a> · <a href="/desk">Coach sign in</a></footer></main></body></html>`;

const html = (title, body) => raw(200, {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'public, max-age=300',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'",
  'x-content-type-options': 'nosniff',
}, shell(title, body));

/**
 * A short page in the same style that is never cached: the payment pages (/pay/…). `script` is one inline
 * script (the hand-back to the app); the CSP allows nothing else.
 */
export const plainPage = (status, title, body, { script = null } = {}) => raw(status, {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'${script ? "; script-src 'unsafe-inline'" : ''}`,
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
}, shell(title, `${body}${script ? `<script>${script}</script>` : ''}`));

export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The landing page carries our own fonts (/desk/fonts) and no script at all.
const home = (_req, ctx) => raw(200, {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'public, max-age=300',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'",
  'x-content-type-options': 'nosniff',
}, landingPage(ctx.config));

/**
 * Cloudflare swaps addresses for "[email protected]" and a script that puts them back, which these pages'
 * security policy blocks, so nobody could read the address. These comments tell it to leave them alone.
 */
const mailto = c => `<!--email_off--><a href="mailto:${c.supportEmail}">${c.supportEmail}</a><!--/email_off-->`;

const ios = c => html('iPhone', `
<p class="eyebrow">Coming soon</p><h1>JK Performance for iPhone</h1>
<p>The iPhone app is on its way to the App Store. We'll share the link here as soon as it's live.</p>
<p>Questions in the meantime? Email ${mailto(c)}.</p>
<p><a class="btn" href="/#client">Back</a></p>`);

const privacy = c => html('Privacy', `
<p class="eyebrow">Last updated 27 December 2026</p><h1>Privacy</h1>
<p>This explains what the JK Performance app stores about you, why, who can see it, and how to get it or delete it.</p>
<h2>Who we are</h2>
<p>JK Performance is a coaching service. The app's data is held on a server we run in the United Kingdom, reached through Cloudflare's network. Encrypted backups are kept on a second machine we run and with our backup storage provider. Contact: ${mailto(c)}.</p>
<h2>What we store</h2>
<ul>
<li><b>Account:</b> your name, your email and a random identifier from Apple or Google, whichever you sign in with. With Apple the email may be a private relay address. We never see your password.</li>
<li><b>Training:</b> the plans your coach writes, the sets you log, your habits, food entries, weekly check-ins (including any pain or injury you mention), bookings, messages and voice notes.</li>
<li><b>Progress:</b> body measurements you enter and any progress photos you have sent.</li>
<li><b>Apple Health or Health Connect (only if you connect it):</b> daily steps, sleep, resting heart rate, active energy, body weight and distance, and your workouts (type, time, duration, energy, distance and average heart rate). Wearables like WHOOP, Oura and Garmin reach us only through them. The app only reads; it never writes to them.</li>
<li><b>Payments (only if you pay by card):</b> card payments are taken by Stripe, our payment provider. We keep your Stripe customer and subscription identifiers, your plan and what you have paid; your card details go to Stripe and never reach us.</li>
<li><b>Notifications (only if you turn them on):</b> a token from Apple or Google that lets us send notifications to your phone. They go through Apple's push service or Google's Firebase Cloud Messaging, and show the sender's name and the start of a message. News, free events and offers are sent as notifications only if you ask for them under News and offers, and you can switch them off there at any time; we keep your choice and when you made it.</li>
</ul>
<h2>Why, and the legal basis</h2>
<p>To provide the coaching you signed up for (contract). Health information, including injuries and data from Apple Health or Health Connect, is special category data: we process it only with your explicit consent, which you give by entering it or by connecting Apple Health or Health Connect, and can withdraw at any time in the app. Notifications about news and offers are also sent only with your consent.</p>
<h2>Who can see it</h2>
<p>You and your coach, with one exception: your Apple Health or Health Connect data is seen by your coach only if you choose to share it (Settings › Let JK see it), and stops being visible to them the moment you turn sharing off. You can also choose Disconnect and erase there, which deletes everything synced from it. Progress photos are private to you and your coach. If you subscribe your calendar to the app's feed, that private link shows your sessions to whoever holds it; you can stop it in the app. Other members see only your first name, initial and distance on a challenge leaderboard you choose to join. We do not sell data, show adverts, or use third-party analytics or trackers in the app. Apple Health and Health Connect data is never used for advertising or shared with anyone else.</p>
<h2>How long we keep it</h2>
<p>For as long as you have an account. When you delete your account, everything is erased from the live system immediately, any card subscription is cancelled, and we ask Apple to end the app's Sign in with Apple link; encrypted backups age out within 90 days.</p>
<h2>Your rights</h2>
<p>In the app, under Settings: <b>Export my data</b> gives you everything we hold about you as a file; <b>Delete my account</b> erases it. You can also ask us to correct anything, or contact us about any other right under UK GDPR. You may complain to the Information Commissioner's Office (ico.org.uk).</p>`);

const support = c => html('Support', `
<h1>Support</h1>
<p>Email ${mailto(c)} and we'll reply within two working days.</p>
<div class="card"><b>Delete your account</b><p>In the app: Settings → Delete my account. It's immediate and can't be undone.</p></div>
<div class="card"><b>Get a copy of your data</b><p>In the app: Settings → Export my data.</p></div>`);

export function pageRoutes(r) {
  r.add('GET', '/', home, { public: true });
  r.add('GET', '/ios', (_req, ctx) => ios(ctx.config), { public: true });
  r.add('GET', '/privacy', (_req, ctx) => privacy(ctx.config), { public: true });
  r.add('GET', '/support', (_req, ctx) => support(ctx.config), { public: true });
  r.add('GET', '/health', () => ({ ok: true }), { public: true });
}
