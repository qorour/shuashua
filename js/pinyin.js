// Pinyin helpers: tone parsing, validation, numbered→marked conversion, comparison.
// Pure functions, no DOM — also imported by tools/validate-content.mjs under Node.

const MARKS = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' };
const MARKED = {};
for (const [base, set] of Object.entries(MARKS)) [...set].forEach((c, i) => { MARKED[c] = [base, i + 1]; });
// The interjections 嗯 ńg / ňg / ǹg (also ń ň ǹ) and 呣 ḿ: the tone mark sits on n or m. Only some have a single
// character; the others (n̄, m̀ …) are a letter plus a combining mark.
Object.assign(MARKED, { 'ń': ['n', 2], 'ň': ['n', 3], 'ǹ': ['n', 4], 'ḿ': ['m', 2] });
const COMBINING = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };

const SYLLABLES = `a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng
cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo
da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen
feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng
hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei
ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long
lou lu luan lun luo lü lüe ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen
neng ni nian niang niao nie nin ning niu nong nou nu nuan nuo nü nüe o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping
po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo
sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si
song sou su suan sui sun suo ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen
weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun
za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun
zhuo zi zong zou zu zuan zui zun zuo m n ng hm ê r`.split(/\s+/);
const VALID = new Set(SYLLABLES);

/** Parse one syllable like "zhōng" → { base: "zhong", tone: 1 }. Neutral tone = 5. */
export function parseSyllable(syl) {
  let tone = 5;
  let base = '';
  for (const ch of syl.normalize('NFC').toLowerCase()) {
    if (MARKED[ch]) { base += MARKED[ch][0]; tone = MARKED[ch][1]; } else if (COMBINING[ch]) tone = COMBINING[ch]; else base += ch;
  }
  base = base.replace(/v/g, 'ü');
  return { base, tone };
}

export const toneOf = (syl) => parseSyllable(syl).tone;

export function isValidSyllable(syl) {
  const { base } = parseSyllable(syl.replace(/'/g, ''));
  return VALID.has(base);
}

export function stripTones(s) {
  let out = '';
  for (const ch of s.normalize('NFC')) if (!COMBINING[ch]) out += MARKED[ch] ? MARKED[ch][0] : ch;
  return out;
}

/** "ni3 hao3" / "nv3" → "nǐ hǎo" / "nǚ". Leaves already-marked text alone. */
export function numberedToMarked(text) {
  return text.replace(/([a-zA-ZüÜvV:]+)([1-5])/g, (m, syl, n) => {
    let s = syl.replace(/v|u:/gi, 'ü');
    const tone = Number(n);
    if (tone === 5) return s;
    const lower = s.toLowerCase();
    let idx = lower.search(/[ae]/);
    if (idx < 0) idx = lower.indexOf('ou');
    if (idx < 0) {
      // last vowel gets the mark
      for (let i = lower.length - 1; i >= 0; i--) if ('aeiouü'.includes(lower[i])) { idx = i; break; }
    }
    if (idx < 0) return s;
    const v = lower[idx];
    const marked = MARKS[v]?.[tone - 1];
    if (!marked) return s;
    const out = s.slice(0, idx) + (s[idx] === s[idx].toUpperCase() && s[idx] !== s[idx].toLowerCase() ? marked.toUpperCase() : marked) + s.slice(idx + 1);
    return out;
  });
}

/** Join syllables into a word: ["Xī","ān"] → "Xī'ān", ["yì","diǎn","r"] → "yìdiǎnr". */
export function joinSyllables(syls) {
  let out = '';
  syls.forEach((s, i) => {
    if (i > 0 && s !== 'r' && /^[aeoāáǎàēéěèōóǒò]/i.test(s)) out += "'";
    out += s;
  });
  return out;
}

/** Loose comparison key: lowercase, no tones, no spaces/apostrophes, ü→v. */
export const looseKey = (s) => stripTones(s.toLowerCase()).replace(/ü/g, 'v').replace(/[\s'’·-]/g, '');

/** Strict key keeps tones (as numbers) so "mai3" ≠ "mai4". */
export function toneKey(s) {
  return numberedToMarked(s.toLowerCase())
    .split(/[\s'’·-]+/)
    .filter(Boolean)
    .map((syl) => { const p = parseSyllable(syl); return p.base.replace(/ü/g, 'v') + p.tone; })
    .join('');
}

/** Tone-sandhi-aware key for 一/不 so yí/yì/yī and bú/bù compare equal. */
export function citationSyllable(char, syl) {
  if (char === '一' && /^y[īíǐìi]$/i.test(syl)) return 'yī';
  if (char === '不' && /^b[ūúǔùu]$/i.test(syl)) return 'bù';
  return syl;
}

export const TONE_NAMES = ['', '1st (high flat ˉ)', '2nd (rising ˊ)', '3rd (dip ˇ)', '4th (falling ˋ)', 'neutral'];
