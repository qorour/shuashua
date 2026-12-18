#!/usr/bin/env node
// Refreshes data/youtube.json from the channels in tools/channels.json.
//
// This only keeps the LIST of videos (id, title, channel, length, topics). ShuaShua's subtitles are
// made separately, on your PC, from each video's audio (tools/subs-core.mjs), and a video only
// shows up in the feed once its subtitles exist. So this list is a shelf of candidates.
//
// No API key needed: it reads each channel's public RSS feed (latest ~15 uploads),
// checks every new video through YouTube's oEmbed endpoint (200 = exists AND embedding
// is allowed, so the feed never shows a player that refuses to load), and looks up the
// length and publish date from the watch page. Old entries are kept, so the library grows every run.
//
//   node tools/refresh-youtube.mjs            # RSS only (what the daily GitHub Action runs)
//   node tools/refresh-youtube.mjs --deep     # also scrape each channel's Videos + Shorts tabs
//   node tools/refresh-youtube.mjs --recheck  # re-verify every stored video, drop dead ones
//   node tools/refresh-youtube.mjs --offline  # no network at all: only re-apply tools/channels.json
//                                             # (removed channels, exclude words, topics, caps) to what is stored
//
// Videos that already have ShuaShua subtitles (data/subs/index.json) are never thrown away to make
// room: the per-channel cap only limits the videos still waiting for subtitles. (They can still go
// if YouTube says the video is gone or no longer embeddable.)
//
// One gap, and how it is closed: this script only knows the subtitles that were in the checkout when
// it started. If your PC finishes subtitling a video WHILE the daily job runs, that video can be cut by
// the cap in this run's copy, and the push that brings its subtitle file in does not bring the video
// back. So every video that is cut is also remembered on a short "shelf" in youtube.json (the newest
// SHELF_KEEP of them). The next run (and any `--offline` run) puts a shelved video back as soon as it
// has subtitles. Until then the video is missing from the feed, by at most one day.
//
// Publish dates: `pub` is only ever an exact day (RSS, or the watch page). The channel pages give
// "3 weeks ago", which is stored apart as `pubApprox`; it helps to order videos but is replaced by the
// exact day as soon as one turns up.
//
// Needs Node 18+ (built-in fetch). No dependencies.

import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MAX_LIBRARY_SECONDS } from './subs-core.mjs'; // videos longer than this are not worth keeping

const ROOT = new URL('..', import.meta.url);
export const PER_CHANNEL_CAP = 80;          // newest N waiting videos kept per channel (English channels set their own in channels.json)
export const MIN_WAITING = 10;              // ...but a channel always keeps at least this many videos that still need subtitles
const RECHECK_AFTER_DAYS = 30;       // stale entries get re-verified
const RECHECK_PER_RUN = 25;          // ...a few per run, to stay polite
const DATES_PER_RUN = 40;            // ...and a few more per run get their real publish date / length filled in
const REJECTED_KEEP = 3000;          // how many "never again" ids are remembered
export const SHELF_KEEP = 100;      // how many cut videos are remembered in case they get subtitles meanwhile

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Cookie: 'CONSENT=YES+1; SOCS=CAI',
};

// ---- topics ---------------------------------------------------------------------------------------
// Each topic lists English words and Chinese terms that put a video under it. English words must be
// whole words ("cat" matches "cats" but not "medication"; "phone" does not match "microphone"); a plain
// word also matches its plural / -ing / -ed. "word*" means "starts with" (tradition* = tradition,
// traditional). Chinese has no spaces, so Chinese terms match anywhere in the title, which is why a
// term has to be specific: 可爱 (cute) must not count as love, so it is 爱情 / 恋爱 / 我爱你, not just 爱.
const TOPIC_WORDS = {
  food: { en: ['food', 'eat', 'cook', 'recipe', 'restaurant', 'noodle', 'dumpling', 'hotpot', 'tea', 'coffee', 'mushroom', 'fruit', 'meat', 'bbq', 'snack'], zh: ['吃', '饭', '菜', '美食', '面条', '拉面', '炒面', '拌面', '牛肉面', '面食', '饺子', '火锅', '茶', '咖啡', '水果', '西瓜'] },
  travel: { en: ['travel', 'trip', 'taiwan', 'beijing', 'shanghai', 'tokyo', 'tainan', 'city', 'cities', 'hike', 'hiking', 'airport', 'hotel', 'customs', 'vlog', 'journey'], zh: ['旅游', '旅行', '台湾', '北京', '上海'] },
  gaming: { en: ['game', 'gaming', 'gta', 'esports', 'playstation', 'nintendo', 'jubensha', 'mystery party'], zh: ['游戏', '剧本杀'] },
  music: { en: ['song', 'sing', 'singer', 'music', 'rap', 'rapper', 'concert'], zh: ['歌', '唱', '音乐'] },
  movies: { en: ['movie', 'film', 'drama', 'cdrama', 'tv show', 'anime', 'cartoon', 'series', 'episode', 'director'], zh: ['电影', '电视剧', '动画', '第.{1,3}集'] },
  sports: { en: ['sport', 'basketball', 'football', 'soccer', 'baseball', 'home run', 'kung fu', 'kungfu', 'gym', 'fitness', 'marathon', 'jogging', 'world cup'], zh: ['篮球', '足球', '运动', '功夫'] },
  tech: { en: ['tech', 'technology', 'ai', 'robot', 'phone', 'iphone', 'smartphone', 'app', 'internet', 'steel', 'engineer*'], zh: ['科技', '手机', '机器人'] },
  culture: { en: ['cultur*', 'festival', 'tradition*', 'histor*', 'ancient', 'dynasty', 'chengyu', 'idiom', 'superstition', 'wedding', 'new year', 'spring festival', 'mid autumn', 'buddha', 'philosoph*'], zh: ['文化', '春节', '中秋', '历史', '成语'] },
  animals: { en: ['animal', 'panda', 'cat', 'dog', 'pig', 'bird', 'nature', 'mountain', 'forest', 'wildlife', 'puppy', 'puppies', 'kitten', 'species', 'shark', 'dolphin', 'octopus'], zh: ['动物', '熊猫', '猫', '狗', '猪'] },
  science: { en: ['scien*', 'space', 'planet', 'physics', 'biology', 'medicine'], zh: ['科学', '太空'] },
  work: { en: ['job', 'money', 'econom*', 'business', 'entrepreneur*', 'office', 'salary', 'salaries', 'boss', 'career', 'workplace', 'coworker', 'work from home'], zh: ['工作', '钱', '经济'] },
  relationships: { en: ['love', 'loved', 'loving', 'lover', 'dating', 'blind date', 'first date', 'date night', 'marry', 'married', 'marriage', 'wife', 'husband', 'family', 'families', 'friend', 'friendship', 'boyfriend', 'girlfriend', 'bride'], zh: ['爱情', '恋爱', '爱人', '我爱你', '相爱', '家人', '家庭', '回家', '朋友', '结婚'] },
  humor: { en: ['funny', 'joke', 'meme', 'slang', 'be like', 'lol', 'prank'], zh: ['搞笑', '笑'] },
  shopping: { en: ['shop', 'shopping', 'shopper', 'buy', 'price', 'fashion', 'clothes', 'clothing', 'money for'], zh: ['购物', '买', '衣服'] },
  daily: { en: ['daily', 'everyday', 'life', 'lives', 'home', 'morning', 'routine', 'weather'], zh: ['生活', '日常'] },
  language: { en: ['pronunciation', 'tone', 'chinese character*', 'hanzi', 'radical', 'grammar', 'hsk*', 'vocab*', 'word', 'phrase', 'sentence', 'pinyin', 'listening', 'speak', 'fluent', 'fluency', 'learn chinese', 'learn mandarin', 'learning chinese', 'learning mandarin'], zh: ['汉字', '语法', '词'] },
};

// Phrases whose words mean something else: rewritten before matching ("Home Run" is baseball, not home life).
const PHRASES = [[/\bhome[\s-]?runs?\b/gi, ' baseball ']];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function topicRegex({ en, zh }) {
  const words = en.map((w) => (w.endsWith('*') ? `${escapeRe(w.slice(0, -1))}\\w*` : `${escapeRe(w)}(?:s|es|ing|ed)?`).replace(/ /g, '[\\s-]+'));
  return new RegExp([`\\b(?:${words.join('|')})\\b`, ...zh].join('|'), 'i');
}
export const TOPIC_KEYWORDS = Object.fromEntries(Object.entries(TOPIC_WORDS).map(([topic, w]) => [topic, topicRegex(w)]));

/**
 * A video's topics: the channel's own (base) topics first, then every keyword match in the title,
 * at most 4. banned = topics this channel should never get from keywords (channels.json "noTopics",
 * e.g. Peppa Pig is always about a pig, which says nothing about animals).
 */
export function inferTopics(title, base = [], banned = []) {
  const text = PHRASES.reduce((t, [re, to]) => t.replace(re, to), String(title || ''));
  const topics = new Set(base);
  for (const [topic, re] of Object.entries(TOPIC_KEYWORDS)) if (!banned.includes(topic) && re.test(text)) topics.add(topic);
  return [...topics].slice(0, 4);
}

// ---- small helpers -----------------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function get(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: HEADERS, redirect: 'follow' });
      return r;
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(1000);
    }
  }
}

async function rss(channelId) {
  const r = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  if (!r.ok) throw new Error(`RSS ${r.status}`);
  const xml = await r.text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: e.match(/<yt:videoId>([^<]+)/)[1],
    title: decode(e.match(/<title>([^<]*)/)[1]),
    short: /\/shorts\//.test(e.match(/<link rel="alternate" href="([^"]+)"/)?.[1] || ''),
    pub: e.match(/<published>([^<]+)/)?.[1]?.slice(0, 10) || null,
  }));
}

function walk(o, fn) {
  if (Array.isArray(o)) for (const x of o) walk(x, fn);
  else if (o && typeof o === 'object') { fn(o); for (const k in o) walk(o[k], fn); }
}

function relDate(text) {
  // "3 weeks ago" -> ISO date. Only a guess: it goes into `pubApprox`, never into `pub`.
  const m = /(\d+)\s+(second|minute|hour|day|week|month|year)/.exec(text || '');
  if (!m) return null;
  const days = { second: 0, minute: 0, hour: 0, day: 1, week: 7, month: 30, year: 365 }[m[2]] * Number(m[1]);
  return new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
}

function hms(text) {
  if (!text) return null;
  return text.split(':').map(Number).reduce((a, b) => a * 60 + b, 0) || null;
}

async function scrapeTab(handleOrId, tab) {
  const r = await get(`https://www.youtube.com/channel/${handleOrId}/${tab}`);
  if (!r.ok) return [];
  const html = await r.text();
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) return [];
  let data;
  try { data = JSON.parse(m[1]); } catch { return []; }
  const out = [];
  walk(data, (o) => {
    if (o.videoRenderer?.videoId) {
      const v = o.videoRenderer;
      out.push({ id: v.videoId, title: v.title?.runs?.[0]?.text || '', short: false, pub: null, pubApprox: relDate(v.publishedTimeText?.simpleText), dur: hms(v.lengthText?.simpleText) });
    } else if (o.shortsLockupViewModel) {
      const v = o.shortsLockupViewModel;
      const id = v.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
      if (id) out.push({ id, title: v.overlayMetadata?.primaryText?.content || '', short: true, pub: null });
    } else if (o.reelItemRenderer?.videoId) {
      out.push({ id: o.reelItemRenderer.videoId, title: o.reelItemRenderer.headline?.simpleText || '', short: true, pub: null });
    } else if (o.lockupViewModel?.contentId && /VIDEO/.test(o.lockupViewModel.contentType || '')) {
      // Newer channel-page layout.
      const v = o.lockupViewModel;
      let dur = null;
      let pubApprox = null;
      walk(v.contentImage, (x) => { if (!dur && /^\d+:\d{2}(:\d{2})?$/.test(x.thumbnailBadgeViewModel?.text || '')) dur = hms(x.thumbnailBadgeViewModel.text); });
      walk(v.metadata, (x) => { if (!pubApprox && typeof x.content === 'string' && / ago$/.test(x.content)) pubApprox = relDate(x.content); });
      out.push({ id: v.contentId, title: v.metadata?.lockupMetadataViewModel?.title?.content || '', short: false, pub: null, pubApprox, dur });
    }
  });
  return out;
}

async function oembed(id) {
  const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
  if (r.status === 200) return r.json();
  if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 400) return null; // not embeddable / gone
  throw new Error(`oEmbed ${r.status}`); // rate limit etc. -> keep entry, retry next run
}

/** What a watch page says about a video: its length in seconds and the day it was published. null = unknown. */
export function parseWatchPage(html) {
  const len = String(html || '').match(/"lengthSeconds":"(\d+)"/);
  const day = String(html || '').match(/"(?:publishDate|uploadDate)":"(\d{4}-\d{2}-\d{2})/);
  // lengthSeconds is "0" for live streams and premieres that haven't started: that means "not known yet".
  return { dur: len && Number(len[1]) > 0 ? Number(len[1]) : null, pub: day ? day[1] : null };
}

async function watchInfo(id) {
  try {
    const r = await get(`https://www.youtube.com/watch?v=${id}`);
    return r.ok ? parseWatchPage(await r.text()) : { dur: null, pub: null };
  } catch { return { dur: null, pub: null }; }
}

function inferLevel(title, base) {
  const t = title.toLowerCase();
  const hsk = t.match(/hsk\s?(\d)(?:\s?[\/-]\s?(\d))?/);
  if (hsk) return hsk[2] ? (Number(hsk[1]) + Number(hsk[2])) / 2 : Number(hsk[1]);
  if (/upper intermediate|advanced/.test(t)) return Math.max(base, 5);
  if (/intermediate/.test(t)) return Math.max(base, 4);
  if (/upper beginner/.test(t)) return 2.5;
  if (/beginner/.test(t)) return Math.min(base, 2);
  return base;
}

// ---- the offline part: merging, ordering, caps ----------------------------------------------------------

/**
 * One entry per video id. The same video can come from the RSS feed and from the channel's Videos /
 * Shorts pages: keep the first non-empty value of each field, so put the RSS entries first. Their
 * publish date (`pub`) is exact; the scraped "3 weeks ago" is a guess and lives in `pubApprox`, so the
 * two never get mixed up.
 */
export function mergeEntries(entries) {
  const byId = new Map();
  for (const e of entries) {
    const m = byId.get(e.id);
    if (!m) { byId.set(e.id, { ...e }); continue; }
    m.title ||= e.title;
    m.short ||= e.short;
    m.pub ||= e.pub;
    m.pubApprox ||= e.pubApprox;
    m.dur ??= e.dur;
  }
  return [...byId.values()];
}

/**
 * A video we already know: fill in what the new sighting adds (publish date, length, "it's a Short").
 * An exact date replaces a guessed one; a guess is only kept while nothing better is known.
 */
function fillKnown(known, e) {
  if (e.short && !known.short) known.short = true;
  if (e.pub && !known.pub) { known.pub = e.pub; delete known.pubApprox; }
  else if (e.pubApprox && !known.pub && !known.pubApprox) known.pubApprox = e.pubApprox;
  if (!known.dur && e.dur) known.dur = e.dur;
}

/** When a video came out, as well as we know: the exact day, else the "3 weeks ago" guess, else nothing. */
const when = (v) => v.pub || v.pubApprox || null;

/**
 * Newest first. Videos with a publish date (exact or guessed) come before undated ones (we only know
 * when we first saw those, which says nothing about how new the video is); the day we first saw a
 * video is used only to order videos that have no date at all.
 */
export function newestFirst(a, b) {
  const wa = when(a);
  const wb = when(b);
  if (Boolean(wa) !== Boolean(wb)) return wa ? -1 : 1;
  if (wa && wa !== wb) return wb.localeCompare(wa);
  return String(b.added || '').localeCompare(String(a.added || ''));
}

const capOf = (ch) => ch.cap ?? (ch.kind === 'english' ? 40 : PER_CHANNEL_CAP);
const excludeWords = (cfg, ch) => [...(cfg.excludeKeywords || []), ...(ch?.excludeKeywords || [])].map((k) => k.toLowerCase());
const isExcluded = (title, words) => { const t = ` ${String(title || '').toLowerCase()} `; return words.some((k) => t.includes(k)); };

/**
 * Everything that needs no network, applied to the stored videos (so a change to channels.json takes
 * effect without waiting for videos to age out):
 *   - channels no longer in the list, titles with an exclude word and videos longer than
 *     MAX_LIBRARY_SECONDS are dropped, except videos that already have subtitles;
 *   - topics and level are worked out again from the (fixed) rules;
 *   - each channel keeps its newest `cap` videos, but every subtitled video stays, and only the rest
 *     compete for the remaining room (at least MIN_WAITING). Videos known to have no speech go last.
 * subbed / none = Sets of video ids from data/subs/index.json (`videos` / `none`).
 * → { videos, rejected: ids to never fetch again, dropped: { channel, excluded, long, capped },
 *     leftOut: the dropped videos themselves, for the shelf }
 */
export function tidyLibrary(videos, cfg, { subbed = new Set(), none = new Set() } = {}) {
  const chans = new Map(cfg.channels.map((c) => [c.key, c]));
  const dropped = { channel: 0, excluded: 0, long: 0, capped: 0 };
  const rejected = [];
  const leftOut = [];
  const kept = [];
  for (const old of videos) {
    const ch = chans.get(old.ch);
    const v = { ...old, short: Boolean(old.short), pub: old.pub || null, dur: old.dur || null };
    if (v.pub || !v.pubApprox) delete v.pubApprox; // an exact date makes the guess pointless
    if (!subbed.has(v.id)) {
      if (!ch) { dropped.channel++; leftOut.push(v); continue; }
      if (isExcluded(v.t, excludeWords(cfg, ch))) { dropped.excluded++; rejected.push(v.id); leftOut.push(v); continue; }
      if (v.dur > MAX_LIBRARY_SECONDS) { dropped.long++; rejected.push(v.id); leftOut.push(v); continue; }
    }
    if (ch) { v.topics = inferTopics(v.t, ch.topics, ch.noTopics); v.lvl = inferLevel(v.t, ch.level); }
    kept.push(v);
  }
  const grouped = new Map();
  for (const v of kept) { if (!grouped.has(v.ch)) grouped.set(v.ch, []); grouped.get(v.ch).push(v); }
  const out = [];
  for (const [key, list] of grouped) {
    const own = list.filter((v) => subbed.has(v.id));
    const waiting = list.filter((v) => !subbed.has(v.id)).sort((a, b) => (none.has(a.id) - none.has(b.id)) || newestFirst(a, b));
    const room = chans.has(key) ? Math.max(MIN_WAITING, capOf(chans.get(key)) - own.length) : 0;
    dropped.capped += Math.max(0, waiting.length - room);
    leftOut.push(...waiting.slice(room));
    out.push(...own, ...waiting.slice(0, room));
  }
  return { videos: out.sort(newestFirst), rejected, dropped, leftOut };
}

/** Ids that already have subtitles (index.json and the files themselves) and ids known to have no speech. */
async function readSubs(dirUrl) {
  const subbed = new Set();
  const none = new Set();
  try {
    const d = JSON.parse(await fs.readFile(new URL('index.json', dirUrl), 'utf8'));
    for (const id of Object.keys(d.videos || {})) subbed.add(id);
    for (const id of Object.keys(d.none || {})) none.add(id);
  } catch { /* no index yet, or unreadable: the files below still protect what exists */ }
  try { for (const f of await fs.readdir(dirUrl)) if (/^[\w-]{11}\.json$/.test(f)) subbed.add(f.slice(0, 11)); } catch { /* no folder */ }
  return { subbed, none };
}

// ---- the refresh -------------------------------------------------------------------------------------------

export async function main({ root = ROOT, deep = false, recheck = false, offline = false, fast = false } = {}) {
  const pause = (ms) => (fast ? Promise.resolve() : sleep(ms));
  const cfg = JSON.parse(await fs.readFile(new URL('tools/channels.json', root), 'utf8'));
  const outPath = new URL('data/youtube.json', root);
  let db = { updated: null, channels: {}, videos: [] };
  try { db = JSON.parse(await fs.readFile(outPath, 'utf8')); } catch { /* first run */ }
  const { subbed, none } = await readSubs(new URL('data/subs/', root));
  const byId = new Map(db.videos.map((v) => [v.id, v]));
  const rejected = new Set(db.rejected || []);
  let added = 0, dropped = 0, failedChannels = 0, putBack = 0;

  // Videos cut by an earlier run that have subtitles by now (your PC finished one while that run was
  // going) come back. This also happens with --offline.
  for (const e of db.shelf || []) {
    if (!e?.id || !subbed.has(e.id) || byId.has(e.id)) continue;
    byId.set(e.id, { ...e });
    rejected.delete(e.id);
    putBack++;
  }

  for (const ch of offline ? [] : cfg.channels) {
    const scraped = [];
    if (deep) {
      // Scraped tabs carry lengths, so no watch-page fetch is needed for those.
      for (const tab of ['videos', 'shorts']) {
        try { scraped.push(...(await scrapeTab(ch.id, tab))); } catch (e) { console.warn(`! ${ch.name}/${tab}: ${e.message}`); }
        await pause(400);
      }
    }
    let fromRss = [];
    try {
      fromRss = await rss(ch.id);
    } catch (e) {
      console.warn(`! ${ch.name}: ${e.message}`);
      failedChannels++;
    }
    const words = excludeWords(cfg, ch);
    for (const e of mergeEntries([...fromRss, ...scraped])) {
      const known = byId.get(e.id);
      if (known) { fillKnown(known, e); continue; }
      if (rejected.has(e.id)) continue;
      if (isExcluded(e.title, words)) { rejected.add(e.id); continue; }
      if (e.dur > MAX_LIBRARY_SECONDS) { rejected.add(e.id); continue; } // the channel page already told us it's too long
      let meta;
      try { meta = await oembed(e.id); } catch (err) { console.warn(`  ? ${e.id} ${err.message}`); continue; }
      await pause(150);
      if (!meta) { rejected.add(e.id); continue; }
      // Length and publish date: from what we already read, else from the watch page. A channel page
      // only gives a guessed date ("3 weeks ago"): that is kept as pubApprox, and the daily date pass
      // below swaps in the exact day a few videos at a time.
      const needsWatch = e.dur == null || (!e.pub && !e.pubApprox);
      const info = needsWatch ? await watchInfo(e.id) : { dur: null, pub: null };
      await pause(150);
      const dur = e.dur ?? info.dur ?? null;
      const pub = e.pub || info.pub || null;
      const pubApprox = pub ? null : e.pubApprox || null;
      if (dur > MAX_LIBRARY_SECONDS) { rejected.add(e.id); continue; }
      // A live stream, a premiere that hasn't started or a failed lookup has no length yet: leave it out
      // for now (not rejected), so a later run asks again once it is an ordinary video.
      if (!e.short && !dur) continue;
      const title = e.title || meta.title;
      byId.set(e.id, {
        id: e.id,
        t: title,
        ch: ch.key,
        short: Boolean(e.short || (dur && dur <= 75 && /#shorts?/i.test(title))),
        pub,
        ...(pubApprox ? { pubApprox } : {}),
        dur,
        lvl: inferLevel(title, ch.level),
        topics: inferTopics(title, ch.topics, ch.noTopics),
        added: today(),
        checked: today(),
      });
      added++;
      process.stdout.write(`  + [${ch.key}] ${title.slice(0, 70)}\n`);
    }
  }

  if (!offline) {
    // Re-verify stale entries so deleted/privated videos fall out of the feed (this may drop a subtitled one too).
    const stale = [...byId.values()]
      .filter((v) => recheck || (Date.now() - Date.parse(v.checked || '2000-01-01')) / 864e5 > RECHECK_AFTER_DAYS)
      .slice(0, recheck ? Infinity : RECHECK_PER_RUN);
    for (const v of stale) {
      try {
        const meta = await oembed(v.id);
        if (!meta) { byId.delete(v.id); rejected.add(v.id); dropped++; console.log(`  - gone: ${v.t.slice(0, 60)}`); }
        else v.checked = today();
      } catch { /* network hiccup: leave it */ }
      await pause(150);
    }

    // Fill in missing publish dates and lengths a few per run: first videos with no length (premieres
    // that have since aired), then the ones without an exact date (undated or only a "3 weeks ago"
    // guess), starting at a different place each day so a video whose page gives no date can't hold
    // up the queue.
    const noLength = [...byId.values()].filter((v) => !v.short && !v.dur);
    const undated = [...byId.values()].filter((v) => !v.pub && (v.short || v.dur));
    const start = undated.length ? (Math.floor(Date.now() / 864e5) * DATES_PER_RUN) % undated.length : 0;
    const turn = [...undated.slice(start), ...undated.slice(0, start)];
    for (const v of [...noLength, ...turn].slice(0, DATES_PER_RUN)) {
      const info = await watchInfo(v.id);
      if (info.pub && !v.pub) { v.pub = info.pub; delete v.pubApprox; } // the exact day replaces any guess
      if (info.dur && !v.dur) v.dur = info.dur;
      await pause(150);
    }
  }

  // Apply the channel list, exclude words, length limit, topics and per-channel caps (no network).
  const tidy = tidyLibrary([...byId.values()], cfg, { subbed, none });
  for (const id of tidy.rejected) rejected.add(id);
  // The shelf: the videos cut now, added to the ones cut earlier, oldest first; only the newest few stay.
  const keptIds = new Set(tidy.videos.map((v) => v.id));
  const shelfById = new Map();
  for (const e of [...(db.shelf || []), ...tidy.leftOut.sort(newestFirst).reverse()]) {
    if (!e?.id || keptIds.has(e.id)) continue;
    shelfById.delete(e.id); // a newer copy goes to the end
    shelfById.set(e.id, e);
  }
  const shelf = [...shelfById.values()].slice(-SHELF_KEEP);
  // speech: false / lang: 'yue' tell the subtitle maker to skip a channel (hardly any talking / Cantonese).
  const channels = Object.fromEntries(cfg.channels.map(({ key, name, level, kind, subs, speech, lang, id }) => [key, { name, level, kind, ...(subs ? { subs } : {}), ...(speech === false ? { speech } : {}), ...(lang ? { lang } : {}), id }]));
  // Subtitled videos of a channel that has since left the list stay, with the channel info they had.
  // (A shelved video keeps its channel info too, so it has it if it comes back.)
  for (const v of [...tidy.videos, ...shelf]) if (!channels[v.ch] && db.channels?.[v.ch]) channels[v.ch] = db.channels[v.ch];
  const out = { updated: offline ? db.updated : new Date().toISOString(), channels, videos: tidy.videos, ...(shelf.length ? { shelf } : {}), rejected: [...rejected].slice(-REJECTED_KEEP) };
  await fs.writeFile(outPath, JSON.stringify(out, null, 0).replace(/\},\{"id"/g, '},\n{"id"') + '\n');
  const d = tidy.dropped;
  console.log(`\nDone: ${tidy.videos.length} videos (${added} new, ${dropped} gone, ${putBack} put back from the shelf). Dropped by the channel list: ${d.channel} from removed channels, ${d.excluded} excluded titles, ${d.long} too long, ${d.capped} over the cap. Shelf: ${shelf.length}. Channels failed: ${failedChannels}.`);
  return { out, added, dropped, putBack, failedChannels, tidy, allFailed: !offline && failedChannels === cfg.channels.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = new Set(process.argv.slice(2));
  main({ deep: args.has('--deep'), recheck: args.has('--recheck'), offline: args.has('--offline') })
    .then(({ allFailed }) => { if (allFailed) process.exit(1); }) // every channel failed: tell the GitHub Action
    .catch((e) => { console.error(e); process.exit(1); });
}
