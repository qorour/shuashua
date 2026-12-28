// Fills in your word notebook (js/lex.js) in the background: words you're learning whose meaning or reading isn't saved
// yet, because they were tapped offline or before the notebook existed. A few at a time, whenever a learning card or the Review or
// Words page is made, so nothing waits for it. Until then such a word is simply not asked.
import { findMeaning } from './wordsheet.js';
import { infoOf, noteWord } from './lex.js';
import { isStarred } from './stars.js';
import * as K from './knowledge.js';

const AT_ONCE = 12; // each new first character can mean loading one more piece of the dictionary (about 60 KB)
const tried = new Set(); // looked for once since the app was opened: not again until next time
let running = Promise.resolve(); // one batch at a time

/**
 * Look one word up and save what it means. → its entry { g, py, … }, 'none' when no dictionary has it (a name, or
 * something the subtitles misheard: it stops being a word to learn, unless you ⭐ starred it), or null when the dictionary
 * can't be reached now.
 */
export async function lookUpWord(app, zh) {
  const st = app.state;
  const kept = st.lex?.[zh]?.py || st.starred?.[zh]?.py || '';
  const m = await findMeaning(zh, kept.split(' ').filter(Boolean)).catch(() => null);
  if (m?.gloss) {
    const e = noteWord(st, zh, { py: m.syl, g: m.gloss }, st.lex?.[zh]?.t || st.words[zh]?.last);
    app.store.saveSoon();
    return e;
  }
  if (!m?.sure || infoOf(st, zh)) return null; // (a word with a meaning is never dropped for lack of a reading)
  if (st.words[zh]?.s === K.LEARNING && !st.words[zh].chose && !isStarred(st, zh)) { // (you want it anyway? then it stays)
    K.setStatus(st, zh, K.IGNORED, Date.now(), { bulk: true });
    app.store.saveSoon();
    app.bus.dispatchEvent(new CustomEvent('words-changed'));
  }
  return 'none';
}

/**
 * Look up the next few words you're learning that have no meaning or reading yet, the ones to review soonest first. words: these
 * instead (whatever their status). → a promise of how many changed
 */
export function fillNotebook(app, words = null) {
  const batch = async () => {
    const st = app.state;
    const todo = (words || [...new Set([...K.reviewQueue(st), ...K.learningWords(st)])]).filter((zh) => !tried.has(zh) && !infoOf(st, zh)?.py).slice(0, AT_ONCE);
    let n = 0;
    for (const zh of todo) {
      tried.add(zh);
      if (await lookUpWord(app, zh)) n++;
    }
    return n;
  };
  running = running.then(batch, batch);
  return running;
}
