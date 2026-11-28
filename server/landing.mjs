import { apkInfo } from './android.mjs';

/**
 * The public home page (/): a five-second intro, then Client login / Coach login.
 *
 * - Pure CSS, no script: the page's CSP allows inline styles and our own fonts only.
 * - Every element's resting style IS the end of the intro; the animations run from
 *   hidden into it (fill-mode both). So "no animation" (Skip, reduced motion, a
 *   browser that drops CSS animation) always shows the finished page.
 * - Client login reveals the app downloads with :target (#client); Skip is #skip.
 * - The Android button carries the private download token from config, so the
 *   token is never in the repo. rel=nofollow keeps crawlers off the APK.
 *
 * Timeline: rings draw 0–1.8s · JK rises 1.0–2.1s · dot 2.0s · pulse + sheen 2.2–3.4s ·
 * Plan. Act. Review. 3.0–4.0s · rings dim, buttons rise 4.2–5.0s.
 */

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CSS = `
@font-face{font-family:"Inter Display";font-style:normal;font-weight:800;font-display:block;src:url("/desk/fonts/inter-display-extrabold.woff2") format("woff2")}
@font-face{font-family:"Newsreader";font-style:normal;font-weight:200 800;font-display:swap;src:url("/desk/fonts/newsreader-roman.woff2") format("woff2")}
@font-face{font-family:"Newsreader";font-style:italic;font-weight:200 800;font-display:swap;src:url("/desk/fonts/newsreader-italic.woff2") format("woff2")}
:root{color-scheme:dark;--bg:#050505;--text:#F2F2F2;--muted:#A3A3A3;--faint:#6E6E6E;--hair:#262626;
  --chrome:linear-gradient(170deg,#FAFAFA 0%,#BEBEBE 55%,#E8E8E8 100%);
  --sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  /* The JK. mark's own face: the app icon and the apps' intro art are drawn in Inter Display ExtraBold */
  --brand:"Inter Display",var(--sans);
  --serif:"Newsreader",Georgia,"Times New Roman",serif;--ease:cubic-bezier(.2,0,0,1);--spring:cubic-bezier(.3,1.4,.5,1)}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
html,body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 var(--sans);-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
a{color:inherit}
.t{position:fixed;top:0;left:0}
.stage{position:relative;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;
  padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
  overflow:hidden;isolation:isolate}
.stage::before{content:"";position:absolute;inset:-20%;z-index:-1;pointer-events:none;
  background:radial-gradient(closest-side at 50% 42%,rgba(255,255,255,.10),rgba(255,255,255,.03) 45%,transparent 70%);
  animation:glow 5s var(--ease) both,breathe 9s ease-in-out 5s infinite}
/* Sized by width AND height, so a short phone still shows the buttons without scrolling */
.emblem{position:relative;width:min(84vw,440px,50vh);width:min(84vw,440px,50svh);aspect-ratio:1;display:grid;place-items:center;
  container-type:inline-size;flex:none}
.rings{position:absolute;inset:0;width:100%;height:100%;overflow:visible;opacity:.4;animation:dim 5s var(--ease) both}
.rings circle{fill:none;stroke:url(#rim);stroke-dasharray:1;stroke-dashoffset:0;animation:draw 1.6s var(--ease) both}
.rings .r1{stroke-width:1.4;animation-delay:.05s}.rings .r2{stroke-width:.8;animation-delay:.2s;stroke-opacity:.7}
.rings .r3{stroke-width:.6;animation-delay:.35s;stroke-opacity:.5}.rings .r4{stroke-width:.6;animation-delay:.5s;stroke-opacity:.35}
.arc{transform-origin:200px 200px;animation:fade 1.2s var(--ease) .8s both,spin 90s linear infinite}
.arc text{font:800 10.5px var(--brand);letter-spacing:7px;fill:#fff;fill-opacity:.3}
.pulse{position:absolute;inset:18%;border-radius:50%;border:1px solid rgba(255,255,255,.5);opacity:0;pointer-events:none;
  animation:pulse 1.4s var(--ease) 2.15s both}
/* As in docs/design/brand/mark/mark.html: Inter Display ExtraBold, tracking -0.04em, white-to-silver type, a dark drop shadow */
.mark{position:relative;margin:0;font-family:var(--brand);font-weight:800;font-size:clamp(84px,30vw,168px);font-size:38cqw;line-height:1;
  letter-spacing:-.04em;white-space:nowrap;filter:drop-shadow(0 6px 8px rgba(0,0,0,.7));transform:translateX(-.02em)}
.type{background-image:linear-gradient(100deg,transparent 38%,rgba(255,255,255,.95) 50%,transparent 62%),linear-gradient(180deg,#FFFFFF 0%,#F1F1F1 60%,#BDBDBD 100%);
  background-size:300% 100%,100% 100%;background-position:0 0,0 0;background-repeat:no-repeat;
  -webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;
  /* The tight tracking lets glyphs overhang their box; pad the painted area so the silver reaches the edges */
  padding:0 .1em;margin:0 -.1em}
.jk{display:inline-block;animation:rise 1.1s var(--ease) 1s both,sheen 1.3s var(--ease) 2.2s both,sheen 2.4s var(--ease) 12s infinite}
.dot{display:inline-block;animation:drop .7s var(--spring) 2s both,sheen 1.3s var(--ease) 2.5s both}
.copy{display:flex;flex-direction:column;align-items:center;width:100%}
.line{margin:clamp(6px,2.5vh,20px) 0 0;font:400 clamp(24px,7vw,40px)/1.1 var(--serif);letter-spacing:-.01em;text-align:center}
.line span,.line em{display:inline-block;animation:word .8s var(--ease) both}
.line span:nth-child(1){animation-delay:3s}.line span:nth-child(2){animation-delay:3.3s}
.line em{font-style:italic;color:var(--muted);animation-delay:3.6s}
.eyebrow{margin:12px 0 0;font:800 11px var(--brand);letter-spacing:.32em;text-transform:uppercase;color:var(--faint);text-align:center;
  animation:fade 1s var(--ease) 3.9s both}
.choices,.client{width:min(100%,380px);margin-top:clamp(20px,4.5vh,36px);display:grid;gap:12px;animation:up .8s var(--ease) 4.2s both}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;min-height:54px;padding:14px 22px;border-radius:14px;
  font-weight:600;font-size:17px;text-decoration:none;border:1px solid #3A3A3A;background:rgba(255,255,255,.03);touch-action:manipulation;
  transition:transform .2s var(--ease),border-color .2s var(--ease),background .2s var(--ease)}
@media (hover:hover){.btn:hover{border-color:#8A8A8A;background:rgba(255,255,255,.06)}.btn.primary:hover{filter:brightness(1.05)}}
.btn:active{transform:scale(.98)}
.btn:focus-visible,.skip:focus-visible,.back:focus-visible,footer a:focus-visible{outline:2px solid #F2F2F2;outline-offset:3px}
.btn.primary{background:var(--chrome);color:#0A0A0A;border-color:rgba(255,255,255,.6);box-shadow:0 8px 30px rgba(255,255,255,.08)}
.btn small{font-size:14px;font-weight:500;color:inherit;opacity:.6}
.btn[aria-disabled=true]{color:var(--muted)}
.client{display:none}
.client p{margin:0 0 4px;text-align:center;color:var(--muted);font-size:15px}
.client .meta{margin:-4px 0 0;font-size:13px;color:var(--faint)}
.client .meta a{display:inline-block;padding:10px 4px;color:var(--muted)}
.back{justify-self:center;display:inline-flex;align-items:center;min-height:44px;padding:0 16px;font-size:15px;color:var(--muted);text-decoration:none}
.skip{position:absolute;top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));display:inline-flex;align-items:center;
  min-height:44px;padding:0 14px;font-size:14px;color:var(--faint);text-decoration:none;animation:out .4s var(--ease) 4.4s both}
footer{margin-top:clamp(16px,4vh,40px);text-align:center;font-size:13px;color:var(--faint);animation:fade 1s var(--ease) 4.6s both}
footer a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;color:var(--faint);text-decoration:none}
@media (hover:hover){.back:hover,.skip:hover,footer a:hover{color:var(--text)}}
/* A phone on its side: mark on the left, everything else beside it */
@media (orientation:landscape) and (max-height:540px){
  .stage{flex-direction:row;gap:6vw;padding-bottom:max(48px,env(safe-area-inset-bottom))}
  .emblem{width:min(78vh,44vw);width:min(78svh,44vw)}
  .copy{width:min(46vw,400px)}
  footer{position:absolute;left:0;right:0;bottom:max(0px,env(safe-area-inset-bottom));margin:0}}
/* Skip, or Client login: no intro; the client panel replaces the two buttons */
:is(#skip,#client):target~.stage *,:is(#skip,#client):target~.stage::before{animation:none!important}
:is(#skip,#client):target~.stage .skip{display:none}
#client:target~.stage .choices{display:none}
#client:target~.stage .client{display:grid;animation:up .5s var(--ease) both!important}
/* The client panel is taller than the two buttons: give it the room the mark doesn't need */
#client:target~.stage .emblem{width:min(84vw,440px,38vh);width:min(84vw,440px,38svh)}
@media (max-height:760px) and (orientation:portrait){
  #client:target~.stage .emblem{width:min(84vw,30vh);width:min(84vw,30svh)}
  #client:target~.stage :is(.eyebrow,footer){display:none}}
@media (prefers-reduced-motion:reduce){.stage *,.stage::before{animation:none!important}.skip{display:none}
  #client:target~.stage .client{animation:none!important}}
@keyframes draw{from{stroke-dashoffset:1}}
@keyframes dim{0%,84%{opacity:1}}
@keyframes glow{0%{opacity:0}40%{opacity:1}100%{opacity:.8}}
@keyframes breathe{0%,100%{opacity:.8}50%{opacity:1}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes fade{from{opacity:0}}
@keyframes out{to{opacity:0;visibility:hidden}}
@keyframes rise{from{opacity:0;transform:translateY(.18em) scale(.96);filter:blur(14px)}}
@keyframes sheen{from{background-position:100% 0,0 0}}
@keyframes drop{from{opacity:0;transform:translateY(-1.4em) scale(.4)}}
@keyframes pulse{0%{opacity:0;transform:scale(.7)}20%{opacity:.7}100%{opacity:0;transform:scale(1.45)}}
@keyframes word{from{opacity:0;transform:translateY(.4em);filter:blur(6px)}}
@keyframes up{from{opacity:0;transform:translateY(16px)}}
`;

const RINGS = `<svg class="rings" viewBox="0 0 400 400" aria-hidden="true">
<defs><linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#FFFFFF"/><stop offset=".18" stop-color="#9C9C9C"/><stop offset=".42" stop-color="#E8E8E8"/>
<stop offset=".62" stop-color="#6E6E6E"/><stop offset=".82" stop-color="#D6D6D6"/><stop offset="1" stop-color="#5A5A5A"/></linearGradient>
<path id="arcpath" d="M200 200m-172 0a172 172 0 1 1 344 0a172 172 0 1 1-344 0"/></defs>
<circle class="r1" cx="200" cy="200" r="194" pathLength="1" transform="rotate(-90 200 200)"/>
<circle class="r2" cx="200" cy="200" r="186" pathLength="1" transform="rotate(90 200 200)"/>
<circle class="r3" cx="200" cy="200" r="150" pathLength="1" transform="rotate(-90 200 200)"/>
<circle class="r4" cx="200" cy="200" r="132" pathLength="1" transform="rotate(90 200 200)"/>
<g class="arc"><text><textPath href="#arcpath" startOffset="25%" text-anchor="middle">JK PERFORMANCE · COACHING · JK PERFORMANCE</textPath></text></g>
</svg>`;

export function landingPage(config) {
  const token = config.androidDownloadToken;
  const apk = token ? apkInfo(config) : null;
  const android = token && apk
    ? `<a class="btn primary" href="/android/${esc(token)}/jk-performance.apk" rel="nofollow" download>Download for Android <small>APK</small></a>
<p class="meta">${apk.version ? `Version ${esc(apk.version)} · ` : ''}${(apk.bytes / 1048576).toFixed(1)} MB · <a href="/android/${esc(token)}" rel="nofollow">How to install</a></p>`
    : '<span class="btn" aria-disabled="true">Android <small>coming soon</small></span>';
  const iphone = config.iosAppUrl
    ? `<a class="btn" href="${esc(config.iosAppUrl)}">Download for iPhone</a>`
    : '<a class="btn" href="/ios">iPhone <small>coming soon</small></a>';
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>JK Performance · Coaching</title>
<meta name="description" content="JK Performance: coaching, programming and accountability, in one app for iPhone and Android.">
<meta name="theme-color" content="#050505">
<link rel="preload" href="/desk/fonts/inter-display-extrabold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/desk/fonts/newsreader-roman.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style></head><body>
<i id="skip" class="t"></i><i id="client" class="t"></i>
<main class="stage">
<a class="skip" href="#skip">Skip</a>
<div class="emblem">${RINGS}<div class="pulse"></div>
<h1 class="mark" aria-label="JK Performance"><span class="jk type">JK</span><span class="dot type">.</span></h1></div>
<div class="copy">
<p class="line"><span>Plan.</span> <span>Act.</span> <em>Review.</em></p>
<p class="eyebrow">Performance coaching</p>
<nav class="choices" aria-label="Sign in">
<a class="btn primary" href="#client">Client login</a>
<a class="btn" href="/desk">Coach login</a>
</nav>
<section class="client" aria-label="Get the app">
<p>Clients sign in through the JK Performance app.</p>
${android}
${iphone}
<a class="back" href="#skip">← Back</a>
</section>
<footer><a href="/privacy">Privacy</a><a href="/support">Support</a></footer>
</div>
</main></body></html>`;
}
