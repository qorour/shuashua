// Which recorded voice says what. Shared by the audio builder (tools/build-audio.mjs) and the
// app, so both compute the same lookup key: `${code}|${text}`.
//
// Codes: n / n2 narrators · f / f2 women · m / m2 men · cg girl · cb boy · of older woman ·
// om older man · w single words.
export const VOICES = {
  n: { voice: 'zh-CN-XiaoxiaoNeural', rate: '-8%' },
  n2: { voice: 'zh-CN-YunxiNeural', rate: '-8%' },
  f: { voice: 'zh-CN-XiaoxiaoNeural', rate: '-6%' },
  f2: { voice: 'zh-CN-XiaoyiNeural', rate: '-6%' },
  m: { voice: 'zh-CN-YunxiNeural', rate: '-6%' },
  m2: { voice: 'zh-CN-YunjianNeural', rate: '-8%' },
  cg: { voice: 'zh-CN-XiaoyiNeural', rate: '-4%', pitch: '+10Hz' },
  cb: { voice: 'zh-CN-YunxiaNeural', rate: '-4%' },
  of: { voice: 'zh-CN-XiaoxiaoNeural', rate: '-14%', pitch: '-14Hz' },
  om: { voice: 'zh-CN-YunjianNeural', rate: '-12%', pitch: '-4Hz' },
  w: { voice: 'zh-CN-XiaoxiaoNeural', rate: '-15%' },
};

const FEMININE = /👧|👩|👵|💁|🙋‍♀️|🙎‍♀️|🧕|👸|🧗‍♀️|😏/u;

/** Speaker → voice code for one item's cast, giving same-gender speakers different voices. */
export function castCodes(cast = {}) {
  const out = {};
  const used = new Set();
  for (const [speaker, c] of Object.entries(cast)) {
    let code;
    if (c.voice === 'c') code = FEMININE.test(c.emoji) ? 'cg' : 'cb';
    else if (c.voice === 'o') code = /👵|👩‍🦳/u.test(c.emoji) ? 'of' : 'om';
    else code = c.voice === 'm' ? 'm' : 'f';
    if (used.has(code) && (code === 'm' || code === 'f')) code += '2';
    used.add(code);
    out[speaker] = code;
  }
  return out;
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Narration voice for an item: mostly Xiaoxiao, every third item Yunxi for variety. */
export const narratorCode = (item) => (item?.series || !item?.id ? 'n' : hash(item.id) % 3 === 0 ? 'n2' : 'n');

/** Voice code for one line of an item. */
export function lineCode(item, line) {
  if (line?.speaker && item?.cast?.[line.speaker]) return castCodes(item.cast)[line.speaker];
  return narratorCode(item);
}

/** What the app says for a slang/idiom headword (Latin like "yyds =" is skipped). */
export const termSpeech = (termZh) => (termZh || '').replace(/[A-Za-z0-9=]+/g, '').trim();

export const audioKey = (code, text) => `${code}|${text}`;
