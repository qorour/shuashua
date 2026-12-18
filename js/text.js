// Content mini-language parser (DOM-free; shared with the Node validator).
//
// A Chinese line is written as word tokens with their pinyin, one syllable per character:
//     今天[jīn tiān] 我们[wǒ men] 吃[chī] 火锅[huǒ guō|hotpot]！
// An optional |gloss overrides/extends the dictionary. A gloss starting with @ marks a name
// (shown, but never tracked as vocabulary): 小美[Xiǎo Měi|@Xiaomei].
// Anything outside brackets is punctuation / Latin text and is shown as-is.
//
// A multi-line block (stories, dialogues) has one line per sentence:
//     A: 你[nǐ] 好[hǎo]！ = Hi!
// "A:" (optional) is the speaker, " = " separates the English translation.

const HAN = '\\u3007\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff';
const TOKEN_RE = new RegExp(`([${HAN}]+)\\[([^\\]|]*)(?:\\|([^\\]]*))?\\]`, 'g');
const HAN_RE = new RegExp(`[${HAN}]`);
const HAN_ALL_RE = new RegExp(`[${HAN}]`, 'g');

/**
 * @typedef {{t:'w', zh:string, py:string[], gloss:string|null, name:boolean}} WordToken
 * @typedef {{t:'p', text:string}} PuncToken
 * @returns {(WordToken|PuncToken)[]}
 */
export function parseLine(src) {
  const out = [];
  let last = 0;
  const pushText = (text) => {
    const trimmed = text.replace(/\s+/g, ' ');
    // spaces between Chinese tokens are just separators
    const t = /[A-Za-z0-9]/.test(trimmed) ? trimmed.trim() : trimmed.replace(/\s/g, '');
    if (t) out.push({ t: 'p', text: t });
  };
  for (const m of src.matchAll(TOKEN_RE)) {
    if (m.index > last) pushText(src.slice(last, m.index));
    const gloss = m[3] != null ? m[3].trim() : null;
    out.push({
      t: 'w',
      zh: m[1],
      py: m[2].trim().split(/\s+/).filter(Boolean),
      gloss: gloss && gloss.startsWith('@') ? gloss.slice(1) : gloss,
      name: Boolean(gloss && gloss.startsWith('@')),
    });
    last = m.index + m[0].length;
  }
  if (last < src.length) pushText(src.slice(last));
  return out;
}

/** Plain Chinese text of a token list (what TTS reads). */
export const plainText = (tokens) => tokens.map((t) => (t.t === 'w' ? t.zh : t.text)).join('');

/** Parse a multi-line block into [{speaker, tokens, en, zh}]. */
export function parseBlock(src) {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .map((line) => {
      let speaker = null;
      const sm = line.match(/^([A-Za-z0-9]{1,8}|[一-鿿]{1,4}):\s+/);
      if (sm) { speaker = sm[1]; line = line.slice(sm[0].length); }
      const [zhPart, ...enParts] = line.split(' = ');
      const tokens = parseLine(zhPart);
      return { speaker, tokens, en: enParts.join(' = ').trim(), zh: plainText(tokens) };
    });
}

/** Unparsed Han characters (outside brackets) — used by the validator. */
export function strayHan(src) {
  const stripped = src.replace(TOKEN_RE, '');
  return stripped.match(HAN_ALL_RE) || [];
}

export const hasHan = (s) => HAN_RE.test(s);
export const hanCount = (s) => (s.match(HAN_ALL_RE) || []).length;
