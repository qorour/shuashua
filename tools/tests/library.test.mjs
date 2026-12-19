// Tests for the video library tools: the refresher (tools/refresh-youtube.mjs), the channel list
// (tools/channels.json) and the checks for generated data (tools/validate-content.mjs).
// Nothing here touches the network: YouTube's answers are faked, and files live in temp folders.
// Run: npm test  (or: node --test tools/tests/library.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { inferTopics, mergeEntries, newestFirst, parseWatchPage, tidyLibrary, main, MIN_WAITING, SHELF_KEEP } from '../refresh-youtube.mjs';
import { MAX_LIBRARY_SECONDS, MAX_WHOLE_SECONDS } from '../subs-core.mjs';

const PROJECT = fileURLToPath(new URL('../../', import.meta.url));
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'shuashua-lib-test-'));
const idOf = (n) => `vid${String(n).padStart(8, '0')}`; // always 11 characters

// ---- topics (finding 23) --------------------------------------------------------------------------

test('topics: English words match whole words only, so "Using" is not singing and "Medication" is not a cat', () => {
  const never = [
    ['Using a map to find the way', 'music'], // sing
    ['A HEAT wave hits the city', 'food'], // eat
    ['Trapped in a snowed-in cabin', 'music'], // rap
    ['Cantonese opera in Hong Kong', 'language'], // tone
    ['How ADHD Medication Works', 'animals'], // cat
    ['Education for everyone', 'animals'], // cat
    ['Passport check at the border', 'sports'], // sport
    ['Update your password', 'relationships'], // date
    ['A microphone test', 'tech'], // phone
    ['Stoneware plates', 'language'], // tone
    ['Gloves and scarves', 'relationships'], // love
    ['Workshop notes', 'shopping'], // shop
    ['Electricity bills', 'travel'], // city
    ['Swordsmanship', 'language'], // word
  ];
  for (const [title, topic] of never) assert.ok(!inferTopics(title).includes(topic), `"${title}" must not be ${topic}`);
  const yes = [
    ['Cooking noodles at home', 'food'], ['Eating hotpot', 'food'], ['Singing in the shower', 'music'], ['A rapper on tour', 'music'],
    ['Two cats and a dog', 'animals'], ['Tone practice: the 3rd tone', 'language'], ['HSK3 listening test', 'language'], ['Buying phones online', 'tech'],
    ['Cities of the future', 'travel'], ['Traditional wedding customs', 'culture'], ['Philosophers of China', 'culture'], ['New Year dinner', 'culture'],
    ['How I met my wife', 'relationships'], ['The Real Science of Sleep', 'science'], ['Best bubble tea', 'food'], ['#food #cooking', 'food'],
  ];
  for (const [title, topic] of yes) assert.ok(inferTopics(title).includes(topic), `"${title}" should be ${topic}`);
});

test('topics: wrong labels from the review are gone (work, run, home run, wildlife, Doja Cat, 家常)', () => {
  assert.ok(!inferTopics('How Antidepressants Work').includes('work'));
  assert.ok(!inferTopics('Airplanes That Run on... Algae?').includes('sports'));
  const hr = inferTopics('Home Run Derby Speedrun');
  assert.ok(hr.includes('sports') && !hr.includes('daily'));
  const wild = inferTopics('Nature\'s silent predator at work 🦉 #Wildlife');
  assert.ok(wild.includes('animals') && !wild.includes('work'));
  assert.ok(!inferTopics('Wildlife of the Serengeti').includes('daily'));
  assert.ok(!inferTopics('家常豆腐的做法').includes('relationships')); // 家常 = home-style, not family
  assert.ok(inferTopics('回家过年').includes('relationships') && inferTopics('我的家人').includes('relationships'));
  assert.ok(!inferTopics('面试技巧').includes('food')); // 面试 = interview, not noodles
  assert.ok(inferTopics('今天吃拉面').includes('food'));
  // Chinese terms are not word-bounded (a \b would never match inside Chinese text).
  assert.ok(inferTopics('我家的猫咪好可爱').includes('animals'));
});

test('topics: "character" and a bare 爱 no longer mislead (IGN / Fallon titles, 可爱 = cute)', () => {
  assert.ok(!inferTopics('Lady Gaga is Aurelia Vanderhoff, an original character').includes('language'));
  assert.ok(!inferTopics('Camera Man is the Main Character').includes('language'));
  assert.ok(!inferTopics('Emma Corrin Recites Song Lyrics Like a Jane Austen Character').includes('language'));
  assert.ok(inferTopics('How to write 100 Chinese characters').includes('language'));
  assert.ok(inferTopics('Hanzi Read Along').includes('language'));
  assert.ok(!inferTopics('我家的猫咪好可爱').includes('relationships')); // 可爱 = cute
  assert.ok(!inferTopics('妈妈的爱太幸福了').includes('relationships')); // a bare 爱 is left out on purpose (too many meanings)
  for (const t of ['爱情故事', '恋爱的感觉', '我爱你', '他的爱人']) assert.ok(inferTopics(t).includes('relationships'), t);
});

test('topics: a channel can forbid topics (Peppa Pig is a pig, IGN is not about animals)', () => {
  const peppa = '圣诞老人的小屋 🎅 Santa’s Grotto | 小猪佩奇 第四季 第12集 | Peppa Pig Chinese';
  assert.deepEqual(inferTopics(peppa, ['daily', 'humor']).filter((t) => ['animals', 'movies'].includes(t)).sort(), ['animals', 'movies']); // without the rule it is mislabelled
  assert.deepEqual(inferTopics(peppa, ['daily', 'humor'], ['animals', 'movies']), ['daily', 'humor']);
  assert.ok(!inferTopics('Doja Cat stars in the new 007 movie', ['gaming', 'movies'], ['animals']).includes('animals'));
});

test('topics: the channel\'s own topics come first and there are at most four', () => {
  const t = inferTopics('Cooking and singing on a trip with my wife and my dog', ['humor']);
  assert.equal(t.length, 4);
  assert.equal(t[0], 'humor');
});

// ---- publish dates, ordering, merging (finding 22) ---------------------------------------------

test('ordering: a real publish date beats the day we first saw a video', () => {
  const rssUpload = { id: 'a', pub: '2026-12-05', added: '2026-12-09' };
  const oldScraped = { id: 'b', pub: null, added: '2026-12-09' }; // a 2019 video found by a deep scrape
  const oldDated = { id: 'c', pub: '2019-03-01', added: '2026-12-09' };
  assert.deepEqual([oldScraped, rssUpload, oldDated].sort(newestFirst).map((v) => v.id), ['a', 'c', 'b']);
  // Among undated videos the day they were first seen decides.
  assert.deepEqual([{ id: 'x', pub: null, added: '2026-12-01' }, { id: 'y', pub: null, added: '2026-12-09' }].sort(newestFirst).map((v) => v.id), ['y', 'x']);
  // A guessed date ("3 weeks ago") still counts as a date: after the exact ones around it, before undated videos.
  const guessed = { id: 'g', pub: null, pubApprox: '2026-12-01', added: '2026-12-09' };
  assert.deepEqual([oldScraped, guessed, oldDated, rssUpload].sort(newestFirst).map((v) => v.id), ['a', 'g', 'c', 'b']);
});

test('merging: RSS (exact date) and channel-page entries for the same video become one; the guess never replaces the exact date', () => {
  const rss = [{ id: 'A', title: 'RSS title', short: false, pub: '2026-12-05' }];
  const scraped = [{ id: 'A', title: 'Scraped', short: true, pub: null, pubApprox: '2026-11-20', dur: 187 }, { id: 'B', title: 'Only scraped', short: false, pub: null, pubApprox: '2024-01-05', dur: null }];
  const out = mergeEntries([...rss, ...scraped]);
  assert.equal(out.length, 2);
  const a = out.find((e) => e.id === 'A');
  assert.equal(a.pub, '2026-12-05'); // the exact RSS date stays in pub; the guess is kept apart
  assert.equal(a.pubApprox, '2026-11-20');
  assert.equal(a.dur, 187); // the length only the scrape knew is not lost
  assert.equal(a.short, true);
  assert.equal(a.title, 'RSS title');
  const b = out.find((e) => e.id === 'B');
  assert.equal(b.pub, null); // only a guess is known: pub stays empty
  assert.equal(b.pubApprox, '2024-01-05');
});

test('watch page: length and publish date are read; "0 seconds" (live / premiere) means unknown', () => {
  assert.deepEqual(parseWatchPage('..."lengthSeconds":"212"..."publishDate":"2024-05-01T08:00:00-07:00"...'), { dur: 212, pub: '2024-05-01' });
  assert.deepEqual(parseWatchPage('"lengthSeconds":"0","uploadDate":"2026-12-20"'), { dur: null, pub: '2026-12-20' });
  assert.deepEqual(parseWatchPage('<html>nothing useful</html>'), { dur: null, pub: null });
});

// ---- the offline tidy: caps, long videos, removed channels (findings 10, 16, 17) -----------------------

const CFG = {
  excludeKeywords: ['giveaway', '儿歌'],
  channels: [
    { key: 'talk', id: 'UC' + 'a'.repeat(22), name: 'Talk', level: 3, kind: 'native', topics: ['daily'], cap: 40 },
    { key: 'peppa', id: 'UC' + 'b'.repeat(22), name: 'Peppa', level: 2.5, kind: 'native', topics: ['daily', 'humor'], noTopics: ['animals', 'movies'], cap: 40 },
    { key: 'ign', id: 'UC' + 'c'.repeat(22), name: 'IGN', level: 0, kind: 'english', topics: ['gaming'], noTopics: ['animals'], excludeKeywords: ['trailer'], cap: 40 },
  ],
};
const vid = (n, extra = {}) => ({ id: idOf(n), t: `video ${n}`, ch: 'talk', short: false, pub: null, dur: 120, lvl: 3, topics: ['daily'], added: '2026-12-01', checked: '2026-12-01', ...extra });

test('tidy: videos that have subtitles are never dropped to make room (cap) — and always counted first', () => {
  // 50 videos in a channel with room for 40. Dates fall as the number rises, so video 50 is the OLDEST,
  // and videos 46-50 (the five oldest) already have subtitles.
  const videos = [];
  for (let n = 1; n <= 50; n++) videos.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 2)).padStart(2, '0')}`, added: '2026-12-02' }));
  const subbed = new Set([46, 47, 48, 49, 50].map(idOf));
  const { videos: kept, dropped } = tidyLibrary(videos, CFG, { subbed });
  const ids = new Set(kept.map((v) => v.id));
  for (const id of subbed) assert.ok(ids.has(id), `subtitled ${id} must stay`);
  assert.equal(kept.length, 40); // 5 subtitled + the 35 newest of the rest
  assert.ok(ids.has(idOf(1)) && ids.has(idOf(35)) && !ids.has(idOf(36)) && !ids.has(idOf(45)), 'the rest are the newest ones');
  assert.equal(dropped.capped, 10);
});

test('tidy: a channel always keeps room for videos still waiting for subtitles', () => {
  const videos = [];
  for (let n = 1; n <= 60; n++) videos.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 3)).padStart(2, '0')}` }));
  const subbed = new Set(videos.slice(0, 45).map((v) => v.id)); // 45 subtitled: more than the cap of 40
  const { videos: kept } = tidyLibrary(videos, CFG, { subbed });
  assert.equal(kept.filter((v) => subbed.has(v.id)).length, 45);
  assert.equal(kept.filter((v) => !subbed.has(v.id)).length, MIN_WAITING);
});

test('tidy: videos longer than MAX_LIBRARY_SECONDS go (and are remembered as rejected); unknown lengths stay', () => {
  const videos = [
    vid(1, { dur: MAX_LIBRARY_SECONDS }), // exactly the limit: fine
    vid(2, { dur: MAX_LIBRARY_SECONDS + 1 }),
    vid(3, { dur: 4228 }),
    vid(4, { dur: null, short: true }),
    vid(5, { dur: 0 }), // a premiere: unknown, not "too long"
    vid(6, { dur: MAX_WHOLE_SECONDS + 500 }), // 15 minutes+ is fine now: it gets a window
    vid(7, { dur: 4228 }), // too long, but already subtitled
  ];
  const { videos: kept, rejected, dropped } = tidyLibrary(videos, CFG, { subbed: new Set([idOf(7)]) });
  assert.deepEqual(kept.map((v) => v.id).sort(), [idOf(1), idOf(4), idOf(5), idOf(6), idOf(7)].sort());
  assert.deepEqual(rejected.sort(), [idOf(2), idOf(3)].sort());
  assert.equal(dropped.long, 2);
  assert.equal(kept.find((v) => v.id === idOf(5)).dur, null); // 0 is stored as "unknown"
});

test('tidy: removed channels and exclude words drop videos, except subtitled ones (which keep their channel)', () => {
  const videos = [
    vid(1, { ch: 'gone' }), vid(2, { ch: 'gone' }), // channel left the list; 2 has subtitles
    vid(3, { t: '圣诞儿歌合集' }), vid(4, { t: 'Giveaway time!' }), vid(5, { t: 'IGN Official Trailer', ch: 'ign' }),
    vid(6, { t: '儿歌 but subtitled' }), vid(7, { t: 'A normal video' }),
  ];
  const { videos: kept, dropped, rejected } = tidyLibrary(videos, CFG, { subbed: new Set([idOf(2), idOf(6)]) });
  assert.deepEqual(kept.map((v) => v.id).sort(), [idOf(2), idOf(6), idOf(7)].sort());
  assert.equal(dropped.channel, 1);
  assert.equal(dropped.excluded, 3);
  assert.deepEqual(rejected.sort(), [idOf(3), idOf(4), idOf(5)].sort());
});

test('tidy: topics are worked out again from the fixed rules (stored wrong labels are corrected)', () => {
  const stored = vid(1, { ch: 'peppa', t: '圣诞老人的小屋 | 小猪佩奇 第四季 第12集 | Peppa Pig Chinese', topics: ['daily', 'humor', 'movies', 'animals'] });
  const wrong = vid(2, { ch: 'ign', t: 'Doja Cat stars in the new 007...', topics: ['gaming', 'animals'] });
  const { videos } = tidyLibrary([stored, wrong], CFG);
  assert.deepEqual(videos.find((v) => v.id === stored.id).topics, ['daily', 'humor']);
  assert.ok(!videos.find((v) => v.id === wrong.id).topics.includes('animals'));
});

test('tidy: a guessed date is dropped once the exact one is known, and the videos it cuts are handed back for the shelf', () => {
  const videos = [vid(1, { pub: '2026-11-01', pubApprox: '2026-10-20' }), vid(2, { pub: null, pubApprox: '2026-09-09' }), vid(3, { ch: 'gone' }), vid(4, { t: 'Giveaway!' })];
  const { videos: kept, leftOut } = tidyLibrary(videos, CFG);
  assert.ok(!('pubApprox' in kept.find((v) => v.id === idOf(1))));
  assert.equal(kept.find((v) => v.id === idOf(2)).pubApprox, '2026-09-09'); // still only a guess: kept
  assert.deepEqual(leftOut.map((v) => v.id).sort(), [idOf(3), idOf(4)].sort());
});

test('tidy: videos known to have no speech go to the back of the queue for room', () => {
  const videos = [];
  for (let n = 1; n <= 45; n++) videos.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 3)).padStart(2, '0')}` }));
  const none = new Set([idOf(1), idOf(2)]); // the two newest, but there is no speech in them
  const { videos: kept } = tidyLibrary(videos, CFG, { none });
  const ids = new Set(kept.map((v) => v.id));
  assert.equal(kept.length, 40);
  assert.ok(!ids.has(idOf(1)) && !ids.has(idOf(2)), 'no-speech videos are the first to be cut');
  assert.ok(ids.has(idOf(3)));
});

// ---- the whole refresh with a pretend YouTube (findings 10, 16, 17, 22) ---------------------------------

const CH_ID = 'UC' + 'a'.repeat(22);
const ytTab = (items) => `<html><script>var ytInitialData = ${JSON.stringify({ contents: items })};</script></html>`;
const videoRenderer = (id, title, ago, len) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, publishedTimeText: { simpleText: ago }, lengthText: { simpleText: len } } });
const rssXml = (entries) => `<feed>${entries.map((e) => `<entry><yt:videoId>${e.id}</yt:videoId><title>${e.title}</title><link rel="alternate" href="https://www.youtube.com/${e.short ? 'shorts/' : 'watch?v='}${e.id}"/><published>${e.pub}T10:00:00+00:00</published></entry>`).join('')}</feed>`;

/** A fake YouTube. `world` says what each video id looks like; every request is logged. */
function fakeYouTube({ rss = [], tabs = {}, watch = {}, gone = [] }) {
  const log = [];
  const respond = (body, status = 200) => ({ ok: status < 300, status, text: async () => body, json: async () => JSON.parse(body) });
  const impl = async (url) => {
    log.push(String(url));
    const u = new URL(url);
    if (u.pathname === '/feeds/videos.xml') return respond(rssXml(rss));
    if (u.pathname === '/oembed') { const id = u.searchParams.get('url').split('v=')[1]; return gone.includes(id) ? respond('{}', 404) : respond(JSON.stringify({ title: `oembed ${id}` })); }
    if (u.pathname === '/watch') { const id = u.searchParams.get('v'); const w = watch[id]; return respond(w ? `"lengthSeconds":"${w.dur}"${w.pub ? `,"publishDate":"${w.pub}T01:00:00-07:00"` : ''}` : '<html></html>'); }
    const tab = u.pathname.split('/').pop();
    if (/^\/channel\//.test(u.pathname) && tabs[tab]) return respond(ytTab(tabs[tab]));
    throw new Error(`the test did not expect this request: ${url}`);
  };
  return { impl, log };
}

async function withFakeYouTube(world, fn) {
  const real = globalThis.fetch;
  const yt = fakeYouTube(world);
  globalThis.fetch = yt.impl;
  try { return await fn(yt); } finally { globalThis.fetch = real; }
}

async function project({ videos = [], subs = {}, cfg = null, rejected = [], channels = null }) {
  const root = await tmp();
  await fs.mkdir(path.join(root, 'tools'), { recursive: true });
  await fs.mkdir(path.join(root, 'data', 'subs'), { recursive: true });
  const config = cfg || { excludeKeywords: ['giveaway'], channels: [{ key: 'talk', id: CH_ID, name: 'Talk', level: 3, kind: 'native', topics: ['daily'], cap: 40 }] };
  await fs.writeFile(path.join(root, 'tools', 'channels.json'), JSON.stringify(config));
  await fs.writeFile(path.join(root, 'data', 'youtube.json'), JSON.stringify({ updated: '2026-12-01T00:00:00.000Z', channels: channels || { talk: { name: 'Talk', level: 3, kind: 'native', id: CH_ID } }, videos, rejected }));
  await fs.writeFile(path.join(root, 'data', 'subs', 'index.json'), JSON.stringify({ v: 2, videos: Object.fromEntries(Object.keys(subs).map((id) => [id, { l: 'zh', n: 20 }])), none: {} }));
  return { root, url: pathToFileURL(`${root}/`), read: async () => JSON.parse(await fs.readFile(path.join(root, 'data', 'youtube.json'), 'utf8')) };
}

test('refresh: new videos get their RSS date; premieres wait (not rejected); too-long ones are rejected; known undated ones get dated', async () => {
  const p = await project({ videos: [vid(1, { pub: null, added: '2026-12-01' })] });
  const world = {
    rss: [
      { id: idOf(1), title: 'video 1', pub: '2026-11-30' }, // already known, but undated
      { id: idOf(2), title: 'A new normal video', pub: '2026-12-10' },
      { id: idOf(3), title: 'Premiere tonight', pub: '2026-12-11' },
      { id: idOf(4), title: 'A three-hour stream', pub: '2026-12-09' },
      { id: idOf(5), title: 'A new Short', pub: '2026-12-12', short: true },
      { id: idOf(6), title: 'GIVEAWAY!!', pub: '2026-12-12' },
    ],
    watch: { [idOf(2)]: { dur: 300 }, [idOf(3)]: { dur: 0 }, [idOf(4)]: { dur: 10800 }, [idOf(5)]: { dur: 45, pub: '2026-12-12' } },
  };
  await withFakeYouTube(world, async () => { await main({ root: p.url, fast: true }); });
  const out = await p.read();
  const byId = new Map(out.videos.map((v) => [v.id, v]));
  assert.equal(byId.get(idOf(1)).pub, '2026-11-30'); // dated from the RSS entry
  assert.equal(byId.get(idOf(2)).pub, '2026-12-10');
  assert.equal(byId.get(idOf(2)).dur, 300);
  assert.ok(byId.get(idOf(5)).short);
  assert.equal(byId.get(idOf(5)).dur, 45);
  assert.ok(!byId.has(idOf(3)), 'a premiere with no length yet is left out for now...');
  assert.ok(!out.rejected.includes(idOf(3)), '...but not rejected, so a later run asks again');
  assert.ok(!byId.has(idOf(4)) && out.rejected.includes(idOf(4)), 'longer than MAX_LIBRARY_SECONDS: rejected for good');
  assert.ok(!byId.has(idOf(6)) && out.rejected.includes(idOf(6)), 'exclude words still work');
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: the cap never removes videos that have subtitles, even when new uploads push them out', async () => {
  const stored = [];
  for (let n = 1; n <= 45; n++) stored.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 3)).padStart(2, '0')}` })); // 45 videos, cap 40
  const oldestSubbed = idOf(45); // the oldest of all, but it has subtitles
  const p = await project({ videos: stored, subs: { [oldestSubbed]: true } });
  const world = {
    rss: [100, 101, 102].map((n, i) => ({ id: idOf(n), title: `fresh upload ${n}`, pub: `2026-12-0${i + 1}` })),
    watch: Object.fromEntries([100, 101, 102].map((n) => [idOf(n), { dur: 200 }])),
  };
  await withFakeYouTube(world, async () => { await main({ root: p.url, fast: true }); });
  const out = await p.read();
  const ids = new Set(out.videos.map((v) => v.id));
  assert.ok(ids.has(oldestSubbed), 'the subtitled video survives');
  assert.ok([100, 101, 102].every((n) => ids.has(idOf(n))), 'the new uploads are in');
  assert.equal(out.videos.length, 40); // cap 40 = 1 subtitled + the 39 newest of the rest
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: even if index.json is unreadable, subtitle files on disk keep their videos', async () => {
  const stored = [];
  for (let n = 1; n <= 50; n++) stored.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 3)).padStart(2, '0')}` }));
  const p = await project({ videos: stored });
  await fs.writeFile(path.join(p.root, 'data', 'subs', 'index.json'), '{ not json');
  await fs.writeFile(path.join(p.root, 'data', 'subs', `${idOf(50)}.json`), '{}');
  await main({ root: p.url, fast: true, offline: true });
  const out = await p.read();
  assert.ok(out.videos.some((v) => v.id === idOf(50)));
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: a video gone from YouTube is dropped even if it had subtitles (and remembered as rejected)', async () => {
  const old = vid(1, { checked: '2020-01-01' }); // stale: gets re-checked
  const p = await project({ videos: [old, vid(2)], subs: { [idOf(1)]: true } });
  await withFakeYouTube({ gone: [idOf(1)] }, async () => { await main({ root: p.url, fast: true }); });
  const out = await p.read();
  assert.ok(!out.videos.some((v) => v.id === idOf(1)));
  assert.ok(out.rejected.includes(idOf(1)));
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh --deep: a video seen in both the channel page and RSS keeps the exact RSS date', async () => {
  const p = await project({});
  const world = {
    rss: [{ id: idOf(1), title: 'Both places', pub: '2026-12-05' }],
    tabs: { videos: [videoRenderer(idOf(1), 'Both places', '2 weeks ago', '4:10'), videoRenderer(idOf(2), 'Old scraped video', '3 years ago', '10:00')], shorts: [] },
    watch: {},
  };
  await withFakeYouTube(world, async () => { await main({ root: p.url, fast: true, deep: true }); });
  const out = await p.read();
  const both = out.videos.find((v) => v.id === idOf(1));
  assert.equal(both.pub, '2026-12-05');
  assert.equal(both.dur, 250);
  assert.ok(!('pubApprox' in both)); // the exact date is there, so no guess is stored
  const old = out.videos.find((v) => v.id === idOf(2));
  assert.equal(old.pub, null); // "3 years ago" is only a guess: it is NOT stored as a publish date...
  assert.match(old.pubApprox, /^20\d\d-\d\d-\d\d$/); // ...but kept apart, near the real age rather than "today"
  assert.ok(old.pubApprox < '2026-12-05');
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: a guessed date is replaced by the exact one from the watch page (daily date pass) or from RSS', async () => {
  const stored = [vid(1, { pub: null, pubApprox: '2023-05-05' }), vid(2, { pub: null, pubApprox: '2023-06-06' }), vid(3, { pub: null, pubApprox: '2023-07-07' })];
  const p = await project({ videos: stored });
  // video 1: the watch page knows the day. video 2: it does not (stays a guess). video 3: the RSS feed lists it.
  const world = { rss: [{ id: idOf(3), title: 'video 3', pub: '2023-07-01' }], watch: { [idOf(1)]: { dur: 120, pub: '2023-05-01' } } };
  await withFakeYouTube(world, async () => { await main({ root: p.url, fast: true }); });
  const by = new Map((await p.read()).videos.map((v) => [v.id, v]));
  assert.equal(by.get(idOf(1)).pub, '2023-05-01');
  assert.ok(!('pubApprox' in by.get(idOf(1))));
  assert.equal(by.get(idOf(2)).pub, null);
  assert.equal(by.get(idOf(2)).pubApprox, '2023-06-06');
  assert.equal(by.get(idOf(3)).pub, '2023-07-01');
  assert.ok(!('pubApprox' in by.get(idOf(3))));
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh --deep: a new video that comes with a length and a guessed date is stored with the guess apart (no watch-page call needed)', async () => {
  const p = await project({});
  const world = { tabs: { videos: [videoRenderer(idOf(7), 'Seven', '5 months ago', '3:00')], shorts: [] }, watch: { [idOf(7)]: { dur: 180, pub: '2026-07-02' } } };
  await withFakeYouTube(world, async (yt) => {
    await main({ root: p.url, fast: true, deep: true });
    const v = (await p.read()).videos.find((x) => x.id === idOf(7));
    assert.equal(v.dur, 180);
    // The same run's date pass found the exact day, which replaced the guess.
    assert.equal(v.pub, '2026-07-02');
    assert.ok(!('pubApprox' in v));
    assert.equal(yt.log.filter((u) => u.includes('/watch?')).length, 1, 'one watch-page call: the date pass, not an extra one at admission');
  });
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: undated stored videos are dated a few per run from the watch page; scrape dates are never used as publish dates', async () => {
  const stored = [vid(1, { short: true, dur: null }), vid(2, { dur: 100 }), vid(3, { dur: 100, pub: '2026-10-10' })];
  const p = await project({ videos: stored });
  const world = { watch: { [idOf(1)]: { dur: 40, pub: '2026-09-09' }, [idOf(2)]: { dur: 100, pub: '2026-08-08' } } };
  await withFakeYouTube(world, async () => { await main({ root: p.url, fast: true }); });
  const out = await p.read();
  const by = new Map(out.videos.map((v) => [v.id, v]));
  assert.equal(by.get(idOf(1)).pub, '2026-09-09');
  assert.equal(by.get(idOf(1)).dur, 40); // a Short's length is filled in too
  assert.equal(by.get(idOf(2)).pub, '2026-08-08');
  assert.equal(by.get(idOf(3)).pub, '2026-10-10'); // already dated: untouched
  assert.ok(out.videos.every((v) => v.pub !== v.added), 'pub is a real date or null, never the day we first saw the video');
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: a video the cap cuts goes on the shelf, and comes back at the next run once the PC has made its subtitles', async () => {
  const stored = [];
  for (let n = 1; n <= 45; n++) stored.push(vid(n, { pub: `2026-10-${String(30 - Math.floor(n / 3)).padStart(2, '0')}` })); // 45 videos, cap 40: the five oldest go
  const p = await project({ videos: stored });
  await withFakeYouTube({}, async () => { await main({ root: p.url, fast: true }); });
  let out = await p.read();
  const cut = idOf(45); // the oldest
  assert.ok(!out.videos.some((v) => v.id === cut), 'cut by the cap in this run');
  assert.ok(out.shelf.some((v) => v.id === cut), 'but remembered on the shelf');
  assert.ok(!out.rejected.includes(cut));
  // The PC pushed this video's subtitles while that job was running: the next run (here: --offline) finds them.
  await fs.writeFile(path.join(p.root, 'data', 'subs', `${cut}.json`), '{}');
  const idx = JSON.parse(await fs.readFile(path.join(p.root, 'data', 'subs', 'index.json'), 'utf8'));
  idx.videos[cut] = { l: 'zh', n: 20 };
  await fs.writeFile(path.join(p.root, 'data', 'subs', 'index.json'), JSON.stringify(idx));
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { throw new Error(`offline mode must not fetch ${url}`); };
  try { const r = await main({ root: p.url, fast: true, offline: true }); assert.equal(r.putBack, 1); } finally { globalThis.fetch = real; }
  out = await p.read();
  assert.ok(out.videos.some((v) => v.id === cut), 'back in the library, with its subtitles');
  assert.ok(!(out.shelf || []).some((v) => v.id === cut), 'and off the shelf');
  assert.equal(out.videos.length, 40); // the cap still holds: the subtitled one counts as one of the 40
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: shelved videos of an excluded title or a removed channel come back too once subtitled, and leave "rejected"', async () => {
  const stored = [vid(1, { ch: 'oldch', pub: '2026-11-01' }), vid(2, { t: 'Giveaway!', pub: '2026-11-02' }), vid(3)];
  const p = await project({ videos: stored, channels: { talk: { name: 'Talk', level: 3, kind: 'native', id: CH_ID }, oldch: { name: 'Old channel', level: 4, kind: 'native', id: 'x' } } });
  await main({ root: p.url, fast: true, offline: true });
  let out = await p.read();
  assert.deepEqual(out.videos.map((v) => v.id), [idOf(3)]);
  assert.deepEqual(out.shelf.map((v) => v.id).sort(), [idOf(1), idOf(2)].sort());
  assert.equal(out.channels.oldch.name, 'Old channel', 'a shelved video keeps its channel info for when it comes back');
  assert.ok(out.rejected.includes(idOf(2)), 'the excluded title is rejected');
  // Subtitles arrive for both (the PC was working on them while the job above ran).
  const idx = { v: 2, videos: { [idOf(1)]: { l: 'zh', n: 20 }, [idOf(2)]: { l: 'zh', n: 20 } }, none: {} };
  await fs.writeFile(path.join(p.root, 'data', 'subs', 'index.json'), JSON.stringify(idx));
  await main({ root: p.url, fast: true, offline: true });
  out = await p.read();
  assert.deepEqual(out.videos.map((v) => v.id).sort(), [idOf(1), idOf(2), idOf(3)].sort());
  assert.ok(!out.rejected.includes(idOf(2)), 'subtitled videos are never "never again"');
  assert.equal(out.channels.oldch.name, 'Old channel');
  assert.ok(!out.shelf, 'nothing is left on the shelf');
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: the shelf keeps only the newest SHELF_KEEP cut videos', async () => {
  const stored = [];
  for (let n = 1; n <= SHELF_KEEP + 20; n++) stored.push(vid(n, { ch: 'oldch', pub: `2026-${String(1 + Math.floor(n / 28)).padStart(2, '0')}-${String(1 + (n % 28)).padStart(2, '0')}` }));
  const p = await project({ videos: stored, channels: { talk: { name: 'Talk', level: 3, kind: 'native', id: CH_ID }, oldch: { name: 'Old channel', level: 4, kind: 'native', id: 'x' } } });
  await main({ root: p.url, fast: true, offline: true });
  const out = await p.read();
  assert.equal(out.videos.length, 0);
  assert.equal(out.shelf.length, SHELF_KEEP);
  const newest = [...stored].sort(newestFirst).slice(0, SHELF_KEEP).map((v) => v.id).sort();
  assert.deepEqual(out.shelf.map((v) => v.id).sort(), newest);
  await main({ root: p.url, fast: true, offline: true }); // again: nothing changes
  assert.deepEqual((await p.read()).shelf.map((v) => v.id).sort(), newest);
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh --offline: touches no network, keeps subtitled videos of removed channels with their channel info', async () => {
  const stored = [vid(1, { ch: 'oldch', topics: ['food'] }), vid(2, { ch: 'oldch' }), vid(3)];
  const p = await project({ videos: stored, subs: { [idOf(1)]: true }, channels: { talk: { name: 'Talk', level: 3, kind: 'native', id: CH_ID }, oldch: { name: 'Old channel', level: 4, kind: 'native', id: 'x' } } });
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { throw new Error(`offline mode must not fetch ${url}`); };
  try { await main({ root: p.url, fast: true, offline: true }); } finally { globalThis.fetch = real; }
  const out = await p.read();
  assert.deepEqual(out.videos.map((v) => v.id).sort(), [idOf(1), idOf(3)].sort());
  assert.equal(out.channels.oldch.name, 'Old channel');
  assert.equal(out.updated, '2026-12-01T00:00:00.000Z'); // nothing was refreshed from YouTube
  await fs.rm(p.root, { recursive: true, force: true });
});

test('refresh: channel flags the subtitle maker reads (speech, lang) and the on-screen text note are passed on; english channels carry no subs claim', async () => {
  const cfg = { excludeKeywords: [], channels: [
    { key: 'quiet', id: CH_ID, name: 'Quiet', level: 4, kind: 'native', topics: ['food'], speech: false },
    { key: 'cantonese', id: 'UC' + 'b'.repeat(22), name: 'Cantonese', level: 4, kind: 'native', topics: ['food'], lang: 'yue' },
    { key: 'learn', id: 'UC' + 'c'.repeat(22), name: 'Learn', level: 2, kind: 'learner', subs: 'hanzi + pinyin', topics: ['daily'] },
    { key: 'eng', id: 'UC' + 'd'.repeat(22), name: 'Eng', level: 0, kind: 'english', topics: ['tech'] },
  ] };
  const p = await project({ videos: [vid(1, { ch: 'quiet' })], cfg });
  await main({ root: p.url, fast: true, offline: true });
  const { channels } = await p.read();
  assert.equal(channels.quiet.speech, false);
  assert.equal(channels.cantonese.lang, 'yue');
  assert.equal(channels.learn.subs, 'hanzi + pinyin');
  assert.ok(!('subs' in channels.eng) && !('speech' in channels.eng));
  await fs.rm(p.root, { recursive: true, force: true });
});

// ---- the real channel list and the real library (findings 18, 19, 22, 23) ------------------------------

const realCfg = JSON.parse(await fs.readFile(path.join(PROJECT, 'tools', 'channels.json'), 'utf8'));
const realLib = JSON.parse(await fs.readFile(path.join(PROJECT, 'data', 'youtube.json'), 'utf8'));
const realSubs = JSON.parse(await fs.readFile(path.join(PROJECT, 'data', 'subs', 'index.json'), 'utf8'));

test('channels.json: describes our own subtitles, drops the channels that contradict the idea, carries no YouTube-caption claims', () => {
  assert.doesNotMatch(realCfg._note, /auto-?translat|YouTube'?s? captions/i);
  assert.match(realCfg._note, /OWN subtitles/);
  for (const c of realCfg.channels) {
    assert.doesNotMatch(c.subs || '', /auto-?translat|caption|subtitles/i, `${c.key}: subs says what is printed in the video, not subtitles`);
    if (c.kind === 'english' || c.kind === 'edutainment') assert.ok(!c.subs, `${c.key}: ShuaShua adds the subtitles; nothing is claimed about on-screen text`);
  }
  const keys = new Set(realCfg.channels.map((c) => c.key));
  for (const gone of Object.keys(realCfg._removed)) {
    assert.ok(!keys.has(gone), `${gone} is listed as removed`);
    assert.ok(realCfg._removed[gone].length > 20, `${gone}: the reason is written down`);
  }
  for (const k of ['pinchengji', 'dianxi', 'yoyo']) assert.ok(k in realCfg._removed); // Cantonese show, near-silent channel, English-spoken lessons
  assert.equal(keys.size, realCfg.channels.length); // unique keys
});

test('channels.json: a channel\'s own topics are ones that fit nearly every video (not "animals" on every Little Fox story)', () => {
  const by = Object.fromEntries(realCfg.channels.map((c) => [c.key, c]));
  assert.deepEqual(by.littlefox.topics, ['movies']);
  assert.ok(!by.scishow.topics.includes('animals'));
  for (const c of realCfg.channels) assert.ok(!(c.topics.includes('tech') && c.kind === 'learner'), `${c.key}: a learner channel is not "tech"`);
});

test('library data: nothing too long is kept, topics follow the rules, dates are real or null, the shelf is tidy', () => {
  // Not checked here on purpose: that every subtitled video is in youtube.json. Videos you add with ＋ Add are
  // subtitled but never listed there, and a video that went from YouTube is removed from the list while its
  // subtitles stay. Such an orphan must not stop a deploy; the validator only warns about it.
  const ids = new Set(realLib.videos.map((v) => v.id));
  assert.equal(realLib.videos.length, ids.size, 'no duplicate videos');
  for (const v of realLib.videos) {
    if (!(v.id in realSubs.videos)) assert.ok(!(v.dur > MAX_LIBRARY_SECONDS), `${v.id} is ${v.dur} s long`);
    assert.ok(v.pub == null || /^\d{4}-\d{2}-\d{2}$/.test(v.pub));
    assert.ok(v.pubApprox == null || (!v.pub && /^\d{4}-\d{2}-\d{2}$/.test(v.pubApprox)), `${v.id}: a guessed date only while there is no exact one`);
    assert.ok(realLib.channels[v.ch], `${v.id}: channel ${v.ch} has an entry`);
  }
  const shelf = realLib.shelf || [];
  assert.ok(shelf.length <= SHELF_KEEP);
  for (const e of shelf) assert.ok(!ids.has(e.id), `${e.id} is on the shelf and in the library`);
  // The stored library already follows the rules in channels.json: tidying it again changes nothing.
  // (If this fails after you changed channels.json or the topic words, run: node tools/refresh-youtube.mjs --offline)
  const subbed = new Set(Object.keys(realSubs.videos).filter((id) => ids.has(id))); // only videos that are in the library count for room
  const again = tidyLibrary(realLib.videos, realCfg, { subbed, none: new Set(Object.keys(realSubs.none || {})) });
  // Which videos the library keeps depends on which have subtitles. Your PC adds (and now and then drops) subtitles all
  // day, the library is only tidied by the daily refresh: in between, the two disagree a little, and that's expected —
  // it must not stop a deploy. So the count is only compared while the subtitles are older than the last refresh.
  const subsChangedSince = Date.parse(realSubs.updated || 0) > Date.parse(realLib.updated || 0);
  if (!subsChangedSince) assert.equal(again.videos.length, realLib.videos.length, 'run: node tools/refresh-youtube.mjs --offline');
  const before = new Map(realLib.videos.map((v) => [v.id, v]));
  for (const v of again.videos) {
    assert.deepEqual(v.topics, before.get(v.id).topics, `${v.id} (${v.t.slice(0, 40)}): topics (run: node tools/refresh-youtube.mjs --offline)`);
    assert.equal(v.lvl, before.get(v.id).lvl);
  }
});

// ---- validate-content.mjs: generated data (finding 20) ---------------------------------------------------

const WORDS = [['我们', 'wǒ men'], ['今天', 'jīn tiān'], ['喜欢', 'xǐ huan'], ['看', 'kàn'], ['电影', 'diàn yǐng'], ['朋友', 'péng you'], ['学习', 'xué xí'], ['中文', 'zhōng wén'], ['好吃', 'hǎo chī'], ['面条', 'miàn tiáo'], ['老师', 'lǎo shī'], ['北京', 'Běi jīng']];

/** A good subtitle record: 8 lines of 3 words, many different characters. */
function goodRecord(id, extra = {}) {
  const cues = [];
  for (let i = 0; i < 8; i++) {
    const ws = [WORDS[(i * 3) % 12], WORDS[(i * 3 + 1) % 12], WORDS[(i * 3 + 2) % 12]];
    cues.push([i * 4 + 1, i * 4 + 3.5, `${ws.map(([zh, py]) => `${zh}[${py}]`).join(' ')} 。`, `line ${i}`]);
  }
  return { v: 2, vid: id, lang: 'en', src: 'gen', stats: { n: 24, lv: [10, 8, 4, 2], w: '我们 今天' }, cues, ...extra };
}

/** A temp "data" folder + channels.json for the validator, then `edit` can break something. */
async function validatorCase(edit = () => {}, { args = [] } = {}) {
  const root = await tmp();
  const subs = path.join(root, 'data', 'subs');
  await fs.mkdir(subs, { recursive: true });
  const a = idOf(1);
  const b = idOf(2);
  const state = {
    channels: { excludeKeywords: ['giveaway'], channels: [{ key: 'talk', id: CH_ID, name: 'Talk', level: 3, kind: 'native', topics: ['daily'] }] },
    library: { updated: '2026-12-01', channels: { talk: { name: 'Talk', level: 3, kind: 'native', id: CH_ID } }, videos: [vid(1), vid(2, { dur: 400 }), vid(3)], rejected: [] },
    records: { [a]: goodRecord(a), [b]: goodRecord(b, { lang: 'zh', win: [0, 40] }) },
    index: null,
    extraFiles: {},
  };
  edit(state);
  state.index ||= { v: 2, videos: Object.fromEntries(Object.entries(state.records).map(([id, r]) => [id, { l: r.lang, ...r.stats, ...(r.win ? { win: r.win } : {}) }])), none: {} };
  await fs.writeFile(path.join(root, 'channels.json'), JSON.stringify(state.channels));
  await fs.writeFile(path.join(root, 'data', 'youtube.json'), JSON.stringify(state.library));
  await fs.writeFile(path.join(subs, 'index.json'), JSON.stringify(state.index));
  for (const [id, rec] of Object.entries(state.records)) if (rec !== null) await fs.writeFile(path.join(subs, `${id}.json`), typeof rec === 'string' ? rec : JSON.stringify(rec));
  for (const [name, text] of Object.entries(state.extraFiles)) await fs.writeFile(path.join(subs, name), text);
  const r = await runValidator(['--library-only', '--data', path.join(root, 'data'), '--channels', path.join(root, 'channels.json'), ...args]);
  await fs.rm(root, { recursive: true, force: true });
  return r;
}

function runValidator(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(PROJECT, 'tools', 'validate-content.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}

test('validate: clean generated data passes with no errors and no warnings (including a clip window)', async () => {
  const r = await validatorCase();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 errors, 0 warnings/);
  assert.match(r.out, /Library: 3 videos in 1 channels; 2 with subtitles/);
});

test('validate: structure problems are errors (exit code 1)', async () => {
  const a = idOf(1);
  const cases = [
    ['an index entry whose file is gone', (s) => { s.index = { v: 2, videos: { [a]: { l: 'en', ...s.records[a].stats }, [idOf(2)]: { l: 'zh', ...s.records[idOf(2)].stats, win: [0, 40] } }, none: {} }; s.records[a] = null; }, /listed in index.json but its file is missing/],
    ['a file that is not JSON', (s) => { s.index = { v: 2, videos: { [a]: { l: 'en', ...s.records[a].stats } }, none: {} }; s.records[a] = '{ broken'; }, /unreadable/],
    ['a language that is not en or zh', (s) => { s.records[a].lang = 'fr'; s.index = null; }, /lang "fr" is not en or zh/],
    ['index and file disagree on the language', (s) => { s.records[a].lang = 'zh'; s.index = { v: 2, videos: { [a]: { l: 'en', ...s.records[a].stats }, [idOf(2)]: { l: 'zh', ...s.records[idOf(2)].stats, win: [0, 40] } }, none: {} }; }, /index says en, file says zh/],
    ['pinyin with fewer syllables than characters', (s) => { s.records[a].cues[2][2] = '我们[wǒ] 今天[jīn tiān] 。'; }, /2 characters vs 1 syllables/],
    ['an invalid syllable', (s) => { s.records[a].cues[1][2] = '我们[wǒ mxn] 。'; }, /invalid syllable "mxn"/],
    ['hanzi left outside the pinyin brackets', (s) => { s.records[a].cues[1][2] = '我们[wǒ men] 电影 。'; }, /characters without pinyin: 电影/],
    ['a cue that ends before it starts', (s) => { s.records[a].cues[3][1] = s.records[a].cues[3][0]; }, /ends \(.*\) before it starts/],
    ['cue times that go backwards', (s) => { s.records[a].cues[4][0] = 0.5; s.records[a].cues[4][1] = 1; }, /before the previous line/],
    ['a clip window that is back to front', (s) => { s.records[idOf(2)].win = [80, 10]; s.index = null; }, /win .* must have 0 <= start < end/],
    ['a clip window that is not two numbers', (s) => { s.records[idOf(2)].win = [10]; s.index = null; }, /win must be \[start, end\]/],
    ['a window in the file that the index does not have', (s) => { s.index = { v: 2, videos: { [a]: { l: 'en', ...s.records[a].stats }, [idOf(2)]: { l: 'zh', ...s.records[idOf(2)].stats, win: [0, 40] } }, none: {} }; s.records[a].win = [0, 60]; }, /win .* differ/],
    ['index stats that differ from the file', (s) => { s.index = { v: 2, videos: { [a]: { l: 'en', n: 99, lv: [1, 2, 3, 4], w: 'x' }, [idOf(2)]: { l: 'zh', ...s.records[idOf(2)].stats, win: [0, 40] } }, none: {} }; }, /index n \(99\) differs/],
    ['a file that says another video id', (s) => { s.records[a].vid = 'someoneelse'; }, /file says vid "someoneelse"/],
    ['a video in a channel nobody defined', (s) => { s.library.videos[0].ch = 'nobody'; }, /channel "nobody" is not in the channels table/],
    ['an unknown topic', (s) => { s.library.videos[0].topics = ['food', 'cooking']; }, /unknown topic "cooking"/],
    ['a publish date that is not a date', (s) => { s.library.videos[0].pub = 'last week'; }, /pub "last week" is not a YYYY-MM-DD/],
    ['a guessed publish date that is not a date', (s) => { s.library.videos[0].pubApprox = '3 weeks ago'; }, /pubApprox "3 weeks ago" is not a YYYY-MM-DD/],
    ['a shelf that is not a list of videos', (s) => { s.library.shelf = { x: 1 }; }, /shelf must be a list of video entries/],
    ['a duplicate video', (s) => { s.library.videos.push({ ...s.library.videos[0] }); }, /duplicate video/],
    ['an empty library', (s) => { s.library.videos = []; }, /no videos/],
    ['a channel with an unknown kind', (s) => { s.channels.channels[0].kind = 'vlog'; }, /unknown kind "vlog"/],
    ['a channel with a bad topic', (s) => { s.channels.channels[0].topics = ['nonsense']; }, /unknown topic "nonsense"/],
    ['a channel with a bad id', (s) => { s.channels.channels[0].id = 'nope'; }, /doesn't look like a YouTube channel id/],
  ];
  const results = await Promise.all(cases.map(([, edit]) => validatorCase(edit)));
  cases.forEach(([name, , expected], i) => {
    assert.equal(results[i].code, 1, `${name} should fail:\n${results[i].out}`);
    assert.match(results[i].out, expected, name);
  });
});

test('validate: quality problems are only warnings (exit code 0), and --quiet hides them', async () => {
  const a = idOf(1);
  const thin = await validatorCase((s) => {
    s.records[a] = { v: 2, vid: a, lang: 'zh', stats: { n: 5, lv: [3, 0, 0, 2], w: '我' }, cues: [[4.68, 7.12, '我[wǒ] 无法[wú fǎ] 呼吸[hū xī] 。', "I can't breathe."], [36.36, 38.44, '我[wǒ] 我[wǒ]', 'I I']] };
  });
  assert.equal(thin.code, 0, thin.out);
  assert.match(thin.out, /only 5 words: the app won't count it as having subtitles/);
  assert.match(thin.out, /only a repeated word: 我 我/);
  const quiet = await validatorCase((s) => { s.records[a].stats.n = 5; s.records[a].cues = s.records[a].cues.slice(0, 2); }, { args: ['--quiet'] });
  assert.equal(quiet.code, 0, quiet.out);
  assert.doesNotMatch(quiet.out, /⚠/);

  const extras = await validatorCase((s) => {
    s.extraFiles[`${idOf(9)}.json`] = '{}'; // a file nobody lists
    s.library.videos.push(vid(10, { ch: 'talk', dur: MAX_LIBRARY_SECONDS + 100 })); // too long for the library
    s.library.videos = s.library.videos.filter((v) => v.id !== idOf(2)); // subtitled, but gone from youtube.json
    s.records[a].win = [0, MAX_WHOLE_SECONDS + 60]; s.index = null; // a window that is too long to be a "best bit"
  });
  assert.equal(extras.code, 0, extras.out);
  assert.match(extras.out, /is not listed in index.json \(an orphan file\)/);
  assert.match(extras.out, /1 videos are over the 3600 s limit/);
  assert.match(extras.out, /is not in youtube\.json \(fine if you added it with ＋ Add/);
  assert.match(extras.out, /a clip window should be about 60-90 s/);
});

test('validate: the real channels, library and subtitles in this project pass (warnings are fine)', async () => {
  const r = await runValidator(['--library-only', '--quiet']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 errors/);
});
