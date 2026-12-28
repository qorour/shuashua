// Spare copies of your progress, in this browser's IndexedDB (much roomier than localStorage, where the progress itself
// lives): one per day, the last 7 days, and the last 3 made right before something big (an import, a reset, a restore).
// Settings → Your data → "Earlier copies" lists them. The rules are separate from the browser part, so Node can test them.
export const KEEP_DAYS = 7;
export const KEEP_BEFORE = 3;

const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * db: { put(key, text, info), list() → [info], get(key) → text, del(keys) }, all async; idb() below, or a Map in tests.
 * A copy's info: { key, at, why, words, known, stars, … } (why = '' for the daily ones). Every call may reject (a
 * private window, a full disk): the store carries on without copies then, and Settings says so.
 */
export function createBackups(db = idb(), { now = Date.now } = {}) {
  /** Newest first. */
  const list = async () => (await db.list()).sort((a, b) => b.at - a.at);
  async function add(key, why, text, info) {
    await db.put(key, text, { ...info, key, why, at: now() });
    const all = await list();
    const old = [...all.filter((c) => !c.why).slice(KEEP_DAYS), ...all.filter((c) => c.why).slice(KEEP_BEFORE)];
    if (old.length) await db.del(old.map((c) => c.key));
  }
  return {
    list,
    /** Today's copy (a later one the same day replaces it). */
    daily: (text, info) => add(`day:${dayOf(now())}`, '', text, info),
    /** A copy from right before something big: why = 'an import', 'a reset', … */
    before: (why, text, info) => add(`before:${now()}`, why, text, info),
    read: (key) => db.get(key),
  };
}

/** The browser's IndexedDB: the texts in one drawer, a few numbers about each in another (so listing them reads no megabytes). */
export function idb({ name = 'shuashua', factory = globalThis.indexedDB, waitMs = 4000 } = {}) {
  let opening = null;
  const open = () => {
    opening ||= new Promise((resolve, reject) => {
      if (!factory) { reject(new Error('this browser keeps no copies here')); return; }
      const timer = setTimeout(() => reject(new Error('the copies could not be opened')), waitMs); // (Safari sometimes never answers)
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('copies'); req.result.createObjectStore('info'); };
      req.onsuccess = () => { clearTimeout(timer); resolve(req.result); };
      req.onerror = () => { clearTimeout(timer); reject(req.error || new Error('the copies could not be opened')); };
    }).catch((err) => { opening = null; throw err; });
    return opening;
  };
  const run = async (mode, work) => {
    const base = await open();
    return new Promise((resolve, reject) => {
      const t = base.transaction(['copies', 'info'], mode);
      const req = work(t.objectStore('copies'), t.objectStore('info'));
      t.oncomplete = () => resolve(req?.result);
      t.onabort = t.onerror = () => reject(t.error || new Error('the copy could not be written'));
    });
  };
  return {
    put: (key, text, info) => run('readwrite', (copies, infos) => { copies.put(text, key); infos.put(info, key); }),
    list: () => run('readonly', (_, infos) => infos.getAll()),
    get: (key) => run('readonly', (copies) => copies.get(key)),
    del: (keys) => run('readwrite', (copies, infos) => { for (const k of keys) { copies.delete(k); infos.delete(k); } }),
  };
}
