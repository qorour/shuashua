// For the rare moments when something is wrong with your saved progress: it can't be read, it can't be written, or
// ShuaShua is open twice. Each says what happened in plain words, and what you can do. (What to look for: js/store.js.)
import { h, toast, download } from '../ui.js';

const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
export const niceDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** "today, 14:05" or "25 Dec, 14:05" */
export function niceTime(t) {
  const clock = new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${new Date(t).toDateString() === new Date().toDateString() ? 'today' : niceDate(t)}, ${clock}`;
}

/** A screen over everything else, that takes all keys and taps until it is taken away. → { el, close } */
function cover(...content) {
  const el = h('div.cover', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'ShuaShua' }, h('div.cover-box', content));
  const keys = (e) => { if (!el.contains(e.target)) e.stopImmediatePropagation(); };
  document.addEventListener('keydown', keys, true);
  document.body.append(el);
  el.querySelector('button')?.focus();
  return { el, close: () => { document.removeEventListener('keydown', keys, true); el.remove(); } };
}

/**
 * Save your progress as a file: the share sheet on a phone (AirDrop, Drive, mail to yourself …), a download on a
 * computer. Not every phone shares .json files, so .txt is tried too: Import reads both.
 */
export async function exportProgress(store) {
  const text = store.exportJSON();
  const name = `shuashua-progress-${day()}`;
  if (navigator.canShare && matchMedia('(pointer: coarse)').matches) {
    const files = [[`${name}.json`, 'application/json'], [`${name}.txt`, 'text/plain']].map(([n, type]) => new File([text], n, { type }));
    const file = files.find((f) => { try { return navigator.canShare({ files: [f] }); } catch { return false; } });
    if (file) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err?.name === 'AbortError') return; } // you closed it; any other trouble: download instead
    }
  }
  download(`${name}.json`, text);
}

/** The save can't be read. Nothing has been written over it. Resolves once there is something to go on with. */
export function rescue(store) {
  return new Promise((resolve) => {
    const said = h('p.small', { role: 'status' });
    const choices = h('div.cover-choices');
    const screen = cover(
      h('div.cover-emoji', { 'aria-hidden': 'true' }, '🩹'),
      h('h1', 'Your saved progress can\'t be read'),
      h('p', 'What this browser stored is damaged, probably cut off half-way. ShuaShua hasn\'t changed anything yet.'),
      choices, said);
    const done = () => { screen.close(); resolve(); };
    const file = h('button.btn', { onclick: () => download(`shuashua-progress-damaged-${day()}.txt`, store.problem.raw, 'text/plain') }, '⬇️ Download the damaged file');
    const fresh = h('button.btn.ghost', { onclick: () => { if (confirm('Start from zero? You can still import an export or put a copy back later (Settings → Your data).')) { store.startFresh(); done(); } } }, 'Start fresh');
    choices.append(h('p.muted', 'Looking for a copy…'));
    store.copies().then((all) => {
      const copies = all.filter((c) => c.words || c.stars || c.minutes).slice(0, 3);
      choices.replaceChildren(
        ...copies.map((c, i) => h('button.btn', { class: i ? '' : 'primary', onclick: async (e) => {
          e.currentTarget.disabled = true;
          if (await store.restore(c.key).catch(() => false)) { done(); toast(`Your progress from ${c.at ? niceTime(c.at) : 'before the last reset'} is back`, 4000); } else { said.textContent = 'That copy can\'t be read either. Try another one.'; e.target.closest('button')?.remove(); }
        } }, `↩️ ${i ? 'Copy' : 'Restore my copy'} from ${c.at ? niceTime(c.at) : 'the last reset'} (${c.words} words, ${c.stars} ⭐)`)),
        ...(copies.length ? [] : [h('p', 'There is no spare copy in this browser. If you ever exported your progress, start fresh and import that file in Settings → Your data.')]),
        file, fresh);
      choices.querySelector('button')?.focus();
    });
  });
}

/** From now on: say so when another tab has taken over, and for as long as saving doesn't work. */
export function watchStore(app) {
  let note = null;
  let covered = false;
  const look = ({ lost, failing }) => {
    if (lost && !covered) {
      covered = true;
      app.feed?.pause();
      app.tts.cancel();
      document.addEventListener('visibilitychange', () => app.feed?.pause()); // looking at this tab again doesn't start it again
      cover(h('div.cover-emoji', { 'aria-hidden': 'true' }, '🪟'), h('h1', 'ShuaShua is open in another tab'),
        h('p', 'Your progress is saved there now. This tab has stopped, so the two can\'t overwrite each other.'),
        h('div.cover-choices', h('button.btn.primary', { onclick: () => location.reload() }, 'Use it here')));
    }
    if (failing && !note) {
      note = h('div.save-note', { role: 'alert' },
        h('span', '⚠️ Your progress can\'t be saved on this device: its storage is full or blocked. Export it, so today isn\'t lost.'),
        h('div.row', h('button.btn.small', { onclick: () => exportProgress(app.store) }, 'Export'), h('a.btn.small', { href: '#/settings?data' }, 'Your data')));
      document.body.append(note);
    } else if (!failing && note) { note.remove(); note = null; }
  };
  app.store.onStatus(look);
  look(app.store.status);
}
