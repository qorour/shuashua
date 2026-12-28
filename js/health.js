// Is everything working? One place that turns what the app already knows into a few plain sentences: the panel at the top
// of Settings, and a dot in the tab bar when something needs you. Most trouble used to be visible only in a terminal or a
// log file, and a phone never said that its site had stopped updating.
//   'warn'   you can do something about it: these light the dot
//   'info'   good to know, sorts itself out
import { serverStatus, subsServer, publishSubs } from './subs.js';
import { exportProgress, niceDate } from './views/safety.js';
import { toast } from './ui.js';

const DAY = 864e5;
const STALE_SITE_DAYS = 3; // GitHub renews the site every day, so three days without is not normal
const LOOK_EVERY_MS = 30 * 60e3;

/** Sends that failed for a passing reason: the PC tries again by itself. Every other kind (tools/publish.mjs) needs you. */
const PASSING = ['network', 'rejected'];

/**
 * The facts → what to say, most important first: [{ id, level, text, action? }].
 *   store     store.status (js/store.js)
 *   pc        the page comes from this computer (npm run dev)     looked   the server was asked at least once
 *   server    the subtitle maker's status, or null                site     when the site was built (ms), or null when unknown
 * Pure: tools/tests/health.test.mjs has one case per problem.
 */
export function problems({ store = {}, pc = false, looked = true, server = null, site = null, now = Date.now() } = {}) {
  const out = [];
  const add = (id, level, text, action) => out.push({ id, level, text, ...(action ? { action } : {}) });
  if (store.failing) add('saving', 'warn', 'Your progress can\'t be saved on this device: its storage is full or blocked. Export it, then free some space or leave private mode.', { label: 'Export', do: 'export' });

  if (pc && looked && !server) add('server', 'warn', 'ShuaShua\'s server on this PC isn\'t answering, so there are no new subtitles. In the shuashua folder, run: npm run dev');
  const sent = server?.sent;
  if (sent?.live === 'failed') add('site', 'warn', `Your phone's site did not update: ${sent.why}.`, { label: 'See why', url: sent.url });
  else if (sent && sent.ok === false && !PASSING.includes(sent.kind)) add('send', 'warn', `New subtitles don't reach your phone: ${sent.detail}.`, { label: 'Send again', do: 'send' });
  else if (sent && sent.ok === false) add('send', 'info', 'The last send to your phone didn\'t get through (connection trouble). It tries again by itself.', { label: 'Send again', do: 'send' });
  if (server && !server.enabled) add('subs', 'info', `No new subtitles are being made: ${server.reason || 'this server was started without them (npm run dev has them)'}.`);
  else if (server?.offline) add('offline', 'info', 'This PC has no internet. Subtitles carry on by themselves when it\'s back.');
  else if (server?.paused) {
    add('paused', 'info', server.pausedBy === 'youtube' ? `YouTube asked for a break. Subtitles carry on by themselves in ${server.pausedMins} min.`
      : `Several videos in a row didn't work, so subtitles take a break of ${server.pausedMins} min. If it keeps happening, look in ${server.log || '.cache/subs.log'}.`);
  }

  if (!pc && site && now - site > STALE_SITE_DAYS * DAY) add('stale', 'warn', `Your site hasn't updated since ${niceDate(site)}. Open ShuaShua on your PC: Settings there says what is wrong.`);
  if (store.copies === false) add('copies', 'info', 'This browser keeps no spare copies of your progress (a private window?). Export it now and then.');
  return out.sort((a, b) => (b.level === 'warn') - (a.level === 'warn'));
}

// ── gathering the facts ─────────────────────────────────────────────────────
let looked = false; // asked the server, at least once
let site = null; //    when the site was built
let lookedAt = 0;
const onPC = () => ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);

/** What needs saying right now (see problems). Cheap: call it as often as you like. */
export const health = (app) => problems({ store: app.store.status, pc: onPC(), looked, server: subsServer(), site });

/** Ask the server, or (on the phone) the site how old it is. No connection? Then nothing is known, and nothing is said. */
export async function lookAround() {
  lookedAt = Date.now();
  if (onPC()) { await serverStatus(); looked = true; return; }
  try {
    const b = await fetch('build.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    const t = Date.parse(b?.at);
    if (t) site = t;
  } catch { /* offline: what was known stays */ }
}

/** The one button a problem has. */
export async function act(app, action) {
  if (action.url) { window.open(action.url, '_blank', 'noopener'); return; }
  if (action.do === 'export') await exportProgress(app.store);
  if (action.do === 'send') {
    toast('Sending…', 8000);
    toast((await publishSubs())?.detail || 'Couldn\'t reach the server', 6000);
    await serverStatus();
  }
}

/**
 * Keep an eye on things: show(true | false) says whether something needs you (for the dot). Each problem also gets one
 * short message a day, never more, and never a card in the feed.
 */
export function watchHealth(app, show) {
  const tell = () => {
    const now = health(app).filter((p) => p.level === 'warn');
    show(now.length > 0);
    const today = new Date().toDateString();
    const flags = (app.state.flags ||= {});
    const fresh = now.find((p) => p.id !== 'saving' && flags[`health:${p.id}`] !== today); // (saving has a note of its own, see views/safety.js)
    if (!fresh || document.hidden || document.querySelector('.sheet-back, .cover, .health-row')) return; // (.health-row: Settings is open and says it already)
    flags[`health:${fresh.id}`] = today;
    app.store.saveSoon();
    toast(`⚠️ ${fresh.text}`, 8000, { label: 'Look', onClick: () => { location.hash = '#/settings'; } });
  };
  const look = async () => { if (!document.hidden && Date.now() - lookedAt > LOOK_EVERY_MS) await lookAround(); tell(); };
  app.store.onStatus(tell);
  lookAround().then(tell);
  setInterval(look, 60e3); // (the PC's status is asked for every 20 s anyway: js/main.js watchSubs)
  document.addEventListener('visibilitychange', look);
}
