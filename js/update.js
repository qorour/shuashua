// A new version of the app. It opens from its own copy on this device (sw.js); a new version is saved next to that in
// the background and then waits. It takes over at once while the start screen is still showing, else when you tap the
// note. Never in the middle of something: this page keeps running the old code until it reloads.
import { h } from './ui.js';

const JUST = 'shuashua:updated';

/**
 * sw: navigator.serviceWorker. atStart() → true while a reload would disturb nobody. (session and page are there for the tests.)
 * → the registration, or null when this browser won't have it
 */
export async function keepUpToDate({ sw, atStart, session = globalThis.sessionStorage, page = globalThis.location, doc = document }) {
  const hadWorker = Boolean(sw.controller); // the very first visit already runs the newest code
  let reg = null;
  let asked = false; // you tapped the note
  let reloading = false;
  const justReloaded = () => { try { return Date.now() - Number(session.getItem(JUST)) < 60e3; } catch { return false; } }; // never round and round
  const quiet = () => atStart() && !justReloaded();
  const reload = () => {
    if (reloading) return;
    reloading = true;
    try { session.setItem(JUST, String(Date.now())); } catch { /* blocked */ }
    page.reload();
  };
  const takeOver = () => { if (reg?.waiting) reg.waiting.postMessage({ type: 'take-over' }); else if (asked) reload(); };
  const offer = () => {
    if (doc.querySelector('.update-note')) return;
    doc.body.append(h('button.update-note', { onclick: () => { asked = true; takeOver(); setTimeout(reload, 3000); } }, '✨ ShuaShua was updated. Tap to load the new version'));
  };
  const newVersion = () => { if (hadWorker && reg?.waiting) { if (quiet()) takeOver(); else offer(); } };
  sw.addEventListener('controllerchange', () => { if (hadWorker) { if (asked || quiet()) reload(); else offer(); } }); // (asked for here, or in another tab)
  try { reg = await sw.register('sw.js'); } catch (err) { console.warn('Service worker not registered:', err.message); return null; }
  newVersion();
  const watch = (w) => w?.addEventListener('statechange', () => { if (w.state === 'installed') newVersion(); });
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));
  // An app left open (or a home-screen app that only resumes) checks for a new version whenever it comes back.
  doc.addEventListener('visibilitychange', () => { if (!doc.hidden) reg.update().catch(() => {}); });
  return reg;
}
