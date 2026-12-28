# 刷刷 ShuaShua

Scroll your way to Mandarin fluency: a personal, no-paywall feed for learning Mandarin, pitched at HSK 2–3.
*刷* (shuā) is what Chinese speakers call scrolling a feed (刷视频, 刷手机), so the name means roughly "scroll scroll".

You swipe through short cards, like Reels or Shorts. By default the feed is TikTok-style: real videos back to back, full screen, with one quick learning card every five to eight swipes (Settings → *Feed style* switches to *Mix* or *Study*). Swipe anywhere, tap to pause, double-tap to like, tap the thin bar at the bottom of a video to seek.

- 🎞️ 配音 reels: real footage (cats, dunks, rocket launches, hand-pulled noodles, Shibuya Crossing…) with a short Chinese voiceover and one karaoke caption at a time: hanzi, pinyin and English.
- 📖 Narrated stories and 💬 dialogues with karaoke subtitles: hanzi, pinyin and English. Tap any word for its meaning.
- 🎬 A serialized micro-drama, *My Roommate Is a Panda*, that unlocks one episode at a time.
- 📺 Real YouTube Shorts and videos in Mandarin: street interviews (歪果仁研究协会), vloggers who speak Mandarin (Thomas阿福), food (美食作家王刚, 小高姐, 盗月社, 特别乌啦啦), mini-dramas, Peppa Pig, plus learner channels spoken in Mandarin (many show hanzi + pinyin on screen).
- 💡 Fun facts in simple Chinese, 🧩 grammar snacks, 🔥 internet slang, 🏮 idioms, ✍️ character breakdowns.
- ❓ Quick quizzes, 🔁 flashcard reviews, 🧠 "do you know these?" check-ins, 🎵 tone drills.
- 🎧 Listening drills (hear a whole sentence, pick its meaning, then see it), ⚡ speed rounds (6 words against the clock), 📏 measure-word drills (一 ＿ 猫). These adapt to your level and to whichever skill is weakest (see below).
- 🗣️ Speaking practice: shadow a line, get a character-by-character check, and see your pitch curve next to the textbook tones.
- 🖼️ 看图 picture cards: a full-screen photo, a beat to guess, then the word, its sound and a sentence that uses it.
- 🌏 English clips on your interests (MrBeast, Gordon Ramsay, Kurzgesagt, MKBHD, Mark Wiens, The Tonight Show…) with Chinese subtitles in natural, simple Mandarin at your level.
- ✨ **Every video has ShuaShua's own subtitles**, made on your PC: tap any word for its meaning, tap the line to hear it again, 🐢 slows the video down. A video only joins your feed once its subtitles exist (see below).
- 📌 Your own content: paste a YouTube or Instagram link, add subtitles or a transcript, or paste any Chinese text. It gets pinyin and joins your feed.

There's no account and no server. Everything stays in your browser.

## Run it

Needs Node 18 or newer and Python 3.

```bash
cd shuashua
npm run setup          # first time only: voices, subtitle tools and models (about 5 GB; safe to re-run)
npm run dev            # → http://localhost:8080 (leave it running)
```

`npm run dev` serves the app **and** makes subtitles in the background (about a minute per Short on a laptop CPU). Your feed fills up as they're made; to fill it faster up front, run `npm run subs -- --limit 100` once (e.g. overnight). Open the page over **http(s)**, not by double-clicking `index.html`, because YouTube refuses to play inside `file://` pages. The first start loads the speech and translation models, which takes a little while (on a fresh setup they are downloaded once). While `npm run dev` is making subtitles, `npm run subs` refuses to start (one maker at a time); a second `npm run dev` on the same folder only looks and never writes.

### On your phone (anywhere, no shared Wi-Fi)

Put it online once, free, on GitHub Pages:

```bash
npm run deploy
```

It walks you through it (about 3 minutes): create an empty public repo on github.com and paste its address (or let the GitHub CLI `gh` create it). It then checks that GitHub will accept this PC and, if not, helps you save a sign-in so `npm run dev` can send subtitles by itself later: the GitHub CLI (browser sign-in, nothing stored as text), or a fine-grained access token limited to this repo (Contents and Workflows = Read and write) that git keeps in your computer's keychain. Only if you say yes after a plain-text warning does it use git's `store` helper (the token then sits in `~/.git-credentials` as plain text). The first time only, you switch the repo's *Settings → Pages → Source* to *GitHub Actions* and press Enter; deploy then restarts the site build (with `gh` it does that for you). After the first time, `npm run deploy` no longer sends `data/youtube.json` (the daily GitHub job owns it). Your site is `https://<you>.github.io/<repo>/`. On the phone, open it, then Share → *Add to Home Screen* (iPhone) or menu → *Install app* (Android). **Settings → 📱 Your phone** on the PC shows the address as a QR code.

After that, `npm run dev` sends new subtitles to the site by itself every few videos (switch it off in *Settings → Your phone*, or send them now with the button or `npm run publish`, which only sends `data/subs`, never asks anything, and leaves a rebase or merge you stopped half-way alone; if it reports a missing sign-in, run `npm run deploy` once and it stops retrying until then). Each push redeploys the site in a minute or two; the phone picks up the new videos when it next opens (or via ↻ → *Check for new videos*). Once a day, GitHub also refreshes the video library from the channels in `tools/channels.json`.

`npm run deploy` first runs the checks GitHub will run (the build file, the content check, the tests) and sends nothing when one fails. Then it waits until your site really has the new version and says *Live after 94 s*, or names the step that failed. Ctrl+C or `npm run deploy -- --no-wait` skips the waiting. The automatic subtitle send looks at the site too: *Settings → Your phone* shows whether the last send arrived, and if GitHub can't build the site it says so and keeps the subtitles here until that is fixed. If the PC loses its internet, the subtitle maker waits and carries on with the same video, without counting it as failed.

Commits from this folder use your GitHub "noreply" address, so your email isn't published. Progress is stored per device (see *Your progress* below).

`npm run dev` only listens on this PC (127.0.0.1). For a quick test on the same Wi-Fi start it with `LAN=1 npm run dev`, which also prints a `http://192.168.x.x:8080` address (phones block the microphone and offline mode on plain `http`).

Made for phones: swipe anywhere (even on a video), controls are at least 44 px, every word in a subtitle has a finger-sized tap area, and small phones (down to 320 px wide) and short screens get a tighter layout instead of cut-off cards. Turn the phone sideways and the tabs move to a slim column on the left so videos get the full height. Screen readers hear each card's name ("Video: …, channel"), which buttons are on (Like, Save, Mute), and each setup step; *Settings → Text size* enlarges the Chinese, and the phone's "increase contrast" and "reduce motion" settings are respected.

**On a bad connection** the app opens from its own copy on your phone, so one bar of signal or a GitHub hiccup doesn't stop it. Recordings, subtitles and fonts you have used stay saved, also after an update. A new version loads by itself while the start screen is showing; later you get a note to tap. *Start scrolling* waits up to 3 seconds for your videos, and if they come later the cards ahead are planned again with them.

### Your progress

Everything you do stays in this browser. To use it on your phone and your PC, export on one and import on the other (*Settings → Your data*). Import **combines** the two and shows the result first: nothing you learned is lost, minutes add up, and doing it twice changes nothing. Each device keeps its own settings. *Replace everything here* is there too, if you really want that.

- **Earlier copies:** ShuaShua keeps one copy a day for a week, and one from before each of the last three imports, resets or restores. *Put back* restores one.
- **One tab at a time:** if you open ShuaShua twice, the older tab stops, so it can't overwrite newer progress.
- **Damaged or full storage:** the app tells you and offers a copy or an export. It never quietly starts over.
- Exported files (`shuashua-progress-…`) never go to the public GitHub repo.

*Settings* starts with **Is everything working?**: one line when all is well, else what is wrong and what to do. A dot on **Me** means something needs you.

### Sound

Videos start with sound; tap 🔇 in the corner of any video (or press `M`) to mute. If the browser refuses sound before your first tap, the video plays muted with a "Tap for sound" button.

All lessons are pre-recorded with Microsoft's neural voices (Xiaoxiao, Yunxi and four others, one per character in dialogues), so they sound the same on every device and work offline once played. The files are in `audio/` and `data/audio.json` also stores word timings, which the karaoke subtitles follow. Tricky readings (还 huán, 长 zhǎng, 只 zhī…) are recorded inside a short phrase and played as a slice.

After adding or editing lessons, record the new lines:

```bash
python3 -m venv .venv && .venv/bin/pip install edge-tts   # one time
npm run audio                                              # only renders what's new
```

**Words from subtitles.** Subtitles use far more words than the lessons, and they aren't all recorded ahead of time. The first time you tap one that has no recording while `npm run dev` runs, your PC records it with the same voice (a second or two; the 🔊 button pulses meanwhile). It's saved in `audio/x/` and listed in `data/audio-more.json`, and both go to GitHub with your subtitles, so your phone has it too. Only words and lines you play get recorded, and only dictionary words and lesson text go to GitHub: anything else (a name, a line from a video, text you pasted) stays on this PC, in `.cache/say/`, and your phone says it with its own natural voice.

**Never the robotic voice.** If a word has no recording and the PC can't make one (it's off, or offline), a natural device voice says it (Safari, Chrome, Edge and Android all have one). If there's none, the word sheet says *No recording yet. Play the line above to hear it.* and offers a YouGlish link. Lessons that can't load their recording behave the same way: natural voice, or silent with the captions still moving. A robotic system voice (eSpeak on Linux) is only used if you pick it yourself in **Settings → Device voice**.

The recordings are files served by the app, so they load only while `npm run dev` (or your deployed site) is reachable. The feed downloads recordings a few cards ahead, and **Settings → Save all audio for offline** stores every recording on the device.

`edge-tts` uses Microsoft Edge's free online read-aloud service, which is unofficial.

## How the feed decides what's next

The feed logic is in `js/recommender.js` (when a card comes), `js/taste.js` (what you like) and `js/practice.js` (what to practise). Each card shows a small *why* chip explaining why it's there.

1. **Card type.** In *Scroll* style the feed is paced like TikTok: real videos back to back, and one learning card (a speed round, a quiz, a review, a listening drill, a picture word, now and then a story or a series episode) every five to eight videos. Settings → *Videos in the feed* changes the spacing (*Some* = every 3–5, *Few* = every 1–3), and it drifts with how you treat the learning cards: answer them and they come a little more often, flick past them and they come less. The count carries over between visits. A 配音 reel turns up now and then for variety, but never one you've seen in the last week. *Mix* and *Study* pick card types with weighted dice instead. Every session opens with a video.
2. **What the feed learns.** Your picks are only a first guess. Every reaction to a video (how long you stay, likes, saves, replays, words you tap or star, skips) moves one small score per topic, channel and kind of channel, so a topic you never picked can overtake one you did. Watching is judged in seconds, not by the share of the clip: 20 seconds is interest, 30 is full interest. Gone within 1.2 seconds, or within 3 seconds of a longer video, is a skip. Swipe back to a card and what you do there counts too. **Me** shows what you go for and what you'd rather see less of.
3. **Less of this.** ⋯ on a video has *Less (topic)* and *Mute (channel)*. Only that topic or channel goes down, the cards already lined up change at once, and Undo takes it back. Muted channels are listed in *Settings → Feed*.
4. **Repeats.** New videos always come first. When there are none left, one you liked or watched rests 3 days, a so-so one 7 days, and one you flicked away 45 days. If everything is resting, a favourite may come back after 20 hours, never two in a row (with only a handful of videos, after 3 hours). A repeat always says *Watch it again*. A card counts as seen the moment it's on screen.
5. **Your level and your words.** Among Mandarin and English videos alike, the ones with more words you know come first; *Right at your level* means it is among the easiest of the videos that could come now. Videos with words you're reviewing move up, starred words most of all, and the chip names one (*Has your word 热闹*). Only videos whose subtitles exist are considered at all. A video that refuses to embed gets a "watch on YouTube" button.
6. **What the PC makes next.** The wish list is about a third Mandarin-spoken videos to start with and then follows what you enjoy; *Settings → Feed → Mandarin-spoken videos* fixes it at some, a third or half. Channels take turns, and a long video is judged by its one-minute best bit. When `npm run dev` starts, it also brings the word lists of older subtitles up to date (no models, no internet).
7. **Learning on top of watching.** Subtitle words you had on screen count as sightings in your word model. After you properly watch a reel, story or video, a quick question about a word from it may come up a few cards later, starting with words you tapped.

`node tools/tests/simulate.mjs taste` runs six simulated learners whose real taste differs from their picks, and prints how well the feed finds it.

**Me** also shows today's reviews as a number you can reach, your saved videos and stories, and the last 20 videos you watched. Tap one and it plays in the feed, with its subtitles.

## Skills and difficulty

This logic is in `js/skills.js`. Every drill answer counts towards one skill: 📚 vocabulary, 🎧 listening, 🎵 tones, 🧩 grammar & word order, or 🗣️ speaking. The app keeps a moving accuracy per skill and uses it in two ways:

- **More practice where you're weakest.** A drill's weight is multiplied by up to 2.2× when its skill is below the ~82% target. Quizzes also lean towards the weak skill: more listen-and-pick when listening lags, more cloze and word order when grammar does. The card's chip says so ("🎯 Extra listening practice: you're at 64%").
- **Difficulty that keeps you at about 80–85% correct.** Listening drills pick longer sentences and play them faster as you improve, or shorter and slower if you're struggling. Speed rounds give 4–7 s per word and show pinyin when needed. Sentences are chosen so about 90% of their words are ones you probably know. Your HSK estimate also moves with your answers.

**Me → Your skills** shows the bars and what the feed is focusing on.

## What you know vs. what you don't

This logic is in `js/knowledge.js`.

- Every word has a status: *new*, *learning* or *known*.
  - **Tapping a word** means "teach me this". The app saves its meaning, its reading and the line you met it in (your word notebook, `js/lex.js`), also for words outside the built-in list. Quizzes, speed rounds and reviews then use that line. Tapping a word the app thought you knew puts it back to learning; if you only wanted to hear it, two right answers make it known again.
  - **Seeing a word** on cards you actually watched, without tapping it, slowly raises the odds that you know it. After a few sightings, a check-in card asks you directly.
  - **When you answer matters.** Answered on time, the gaps between reviews grow 1, 3, 7.5, 18.8, 47 days, and a word counts as known from 21 days. Answering again minutes later does not grow the gap, and neither does answering right after you looked the word up. Remembering a word for longer than planned counts for more.
- **Today's portion.** The number on **Review** is one you can finish: up to 20 words a day, at most 8 of them new. Answers in the feed count too. Words you have started come first, then the ones you tapped last. A word you miss 4 times shows its line and its pieces before it asks. After 7 misses it rests until you tap it again (starred words never rest).
- **In the feed** the learning card goes to waiting words first, mostly as speed rounds (6 words, 3 answers each). Once per visit, after about 10 cards, you get *Words you tapped just now*. A question about a clip you watched is kept for two days if you close the app before it comes.
- **Quizzes follow the word:** first in the line where you met it, then on its own, later the other way round. Wrong answers are words you could really mix up, and after a mix-up both are explained (the pairs are in `data/confusables.js`). A hint makes the word come back a little sooner. Tone and word-order questions only train that skill.
- **Review** fills the phone screen, with the grade buttons always at the bottom. A missed word comes back once, about 5 cards later. Undo takes back your last answer. Time spent there counts towards your minutes and streak.
- Words without a saved meaning are looked up in the background, a few at a time. A word no dictionary has (a name, or something the subtitles misheard) stops being a word to learn, unless you starred it.
- Words you haven't met yet get a probability from your estimated level. The estimate starts from the 1-minute check during setup and drifts with how often you look things up and how quizzes go.
- **"Smart" pinyin** only shows pinyin above words you probably don't know yet, so it fades as you learn.
- The **Words** page shows progress per HSK level (based on the HSK 2.0 lists for levels 1–3, plus everyday extras).

### ⭐ Starred words

Star the words that matter to you. Tap ☆ in a word's pop-up, or **press and hold a word** in any subtitle or lesson line. The hold works without pausing the video: a star pops out of the word.

- **The star keeps where you starred it:** the video, the subtitle line and the time, or the lesson line. Star the same word in another video and that moment is kept too. The pop-up lists them under *Where you starred it*, each with **Watch it**, and × forgets one moment. Unstarring can be undone while the pop-up is open.
- **It stands out everywhere:** a gold underline and a small ★ in subtitles, lessons and examples, and ★ in the Words list.
- **It leads in reviews:** a due starred word counts as half as late, so it comes early, and its review gaps grow at 60% of the usual pace (1, 2.2, 4.2, 8, 15, 29 days), so it comes back more often. A starred word you hadn't started yet goes straight into your reviews. Review cards for starred words have a gold ring, show the line you starred them in, and replay that moment. **Review → ⭐ Practise starred** drills all of them, due or not.
- **They come back in the feed:** *⭐ A word you starred* cards show the line where you starred it with the word blanked out. You pick it from four words, other starred words among them, then watch the moment again. Starring words inside a video also counts as liking that video a little.
- **Words → ⭐ Starred** lists them, newest first, with their lines. **Me** shows how many you have.

## Subtitles: made by ShuaShua, on your PC

Every video in the feed has ShuaShua's own subtitles: timed lines of tap-able hanzi with pinyin over every word, and the English line under them, synced to the video. On an English video the English line is what they're saying, so you can match it to the Chinese. Tap **EN** on any video to hide or show the English line. **Settings → Pinyin on videos** (All / Smart / Off) and **English on videos** (Show / Tap / Off) change the defaults. Tap a word for its meaning and to add it to your reviews (the video pauses), tap the line around it to hear it again, ←/→ jump a line, 🐢 (or `S`) slows it to 0.6× (or the nearest speed YouTube offers below that). YouTube's own captions aren't used: they're rate-limited and not interactive.

**Easier to read.** Long lines are shown in parts of about two rows, cut between words (after a comma when there is one near), so they don't hide the video; this happens when the subtitles load, so nothing has to be made again. The box behind them is dark in both themes. While your finger is on the subtitles the line stays put. Hold the phone sideways and the subtitles sit next to a Short instead of on it.

**The word sheet** shows the line you tapped, with every word in it tappable. *Before* and *After* step through the lines and *Play this line* plays it and waits again, on English videos too. Dictionaries and another example are under *More*. Words can be tapped wherever a Chinese line is shown, also in transcripts, the side panel and Review.

**All lines.** On a computer the panel next to a video lists every line and follows along; click a line to jump there, and below it are up to 12 words that are probably new to you. On the phone it's under ⋯ → *All lines*: tap a line to hear just that line. On a computer P and E change pinyin and English for videos while a video is on screen, and for lessons otherwise. On a phone, Back closes a pop-up before it leaves the page.

**Word meanings.** The built-in word list covers HSK 1–3 (about 750 words). Every other word is looked up in **CC-CEDICT**, the open Chinese–English dictionary (about 120,000 words; © MDBG and contributors, [CC BY-SA 4.0](https://cc-cedict.org/wiki/)). It's split into 64 small files in `data/cedict/`, and the app loads one only when you tap a word in it. `npm run dev` downloads and builds it the first time (about 4 MB, once; `npm run dict` does it by hand), and it goes to GitHub with your subtitles. A word the subtitle maker joined up (我们的, 看一下, 忙得不可开交) shows **Made of** with each piece's meaning; tap a piece to open it. The other way round, foreign names the word splitter cuts into single characters (沃 尔 玛, 阿 富 汗) are joined back with the dictionary: 沃尔玛 shows as the name *Walmart* and isn't added to your vocabulary. Words you already know stay separate even when the dictionary lists them as a phrase (我 爱 你). Subtitles made before the dictionary was there are fixed when `npm run dev` starts, and the fixed files go to your phone with the next send.

**How they're made** (`tools/subgen.py`, all on your computer, nothing sent anywhere):

1. **Audio:** [yt-dlp](https://github.com/yt-dlp/yt-dlp) downloads just the video's audio track (with its YouTube helpers `yt-dlp-ejs` + Deno, installed by `npm run setup`).
2. **Speech → text:** [faster-whisper](https://github.com/SYSTRAN/faster-whisper): Whisper *small* for English, *large-v3-turbo* for Mandarin (more accurate on real-world audio). Voice detection skips music; Whisper's known hallucinations ("thanks for watching", "请不吝点赞…") are dropped; Traditional characters become Simplified. Lines are cut at sentence ends and commas, not mid-phrase.
3. **Translation:** a small local LLM, Qwen3-4B-Instruct (via llama.cpp), writes what a Chinese YouTuber would actually say, in simple, everyday Mandarin pitched at your level (the app tells the server your HSK level), or the English line for Mandarin videos. If a line comes back merged or missing, that batch is redone line by line, so subtitles never slip out of sync. Without the LLM it falls back to OPUS-MT (faster, rougher).
4. **Tap-able lines:** the dictionary splits words and adds pinyin (`tools/subs-lib.mjs`), and the result goes to `data/subs/<id>.json` plus a vocabulary profile in `data/subs/index.json` (used to match videos to your level and to your review words).

**Only videos with subtitles are in the feed.** The rest wait their turn. The app sends the server a wish list: the videos it would most like to show you (up to 120; your topics, channels and title words; Shorts first) plus the YouTube links you added in ＋ Add, and those are made next. The server saves the latest list in `.cache/wishlist.json`, so it keeps working on what you like even with no tab open.

**Long videos: the best bit.** Videos up to 2½ minutes are subtitled whole. Longer ones (up to an hour) get one window of about 60–90 seconds, the stretch with the most speech after the intro, and the feed plays just that part on a loop (the "✂️ Best bit" chip). ↻ → *Get subtitles for more videos* (or the same button in Settings) asks for a fresh batch. When subtitled videos run low, a "More videos on the way" card says what's being made, while drills, reels and stories fill in.

- About a minute per Short on a laptop CPU (Whisper ≈ 2× real time for English, ≈ 1× for Mandarin, plus ≈ 25 s of translation). The worker runs at low priority, so it doesn't get in the way.
- It's polite to YouTube: one download at a time with a pause between, at most 400 a day (Settings says when today's limit is reached), and a pause of 10, 20, 40 minutes (up to 2 hours) if YouTube rate-limits or three videos in a row fail. Videos with no speech (music only) or in another language (e.g. Cantonese) are skipped.
- **Settings → Feed → Subtitles** shows how many are ready and what's being made now. Problems go to `.cache/subs.log`.
- `npm run subs` makes a batch up front (`--limit 200`, `--level 2.5`, `--publish`, `--dry-run`). Models can be changed with `SUBS_ASR_EN`, `SUBS_ASR_ZH`, `SUBS_MT=opus` and `SUBS_THREADS`.
- The code: `tools/subgen.py` (speech + translation), `tools/subs-core.mjs` (download, worker, storage), `tools/subs-service.mjs` (the background queue in `npm run dev`), `tools/subs-lib.mjs` (tap-able lines), `js/subs.js` and `js/cards/video.js` (the app side).

## Getting YouTube content in, reliably

- `data/youtube.json` holds about 2,400 videos (over half of them Shorts) from 43 channels: about 400 Mandarin videos from native channels (street interviews, food, vlogs, mini-dramas, Peppa Pig), about 370 from learner channels spoken in Mandarin, about 240 edutainment and about 1,350 English ones on your interests (kind `english`, always shown with Chinese subtitles). Each one was checked with YouTube's oEmbed endpoint to confirm it exists and allows embedding. Videos over an hour are left out.
- The daily GitHub Action is the only writer of `data/youtube.json`. `npm run refresh` / `node tools/refresh-youtube.mjs --deep` only change your local copy (a preview); when subtitles are next sent, GitHub's copy replaces it (yours is kept in `.cache/youtube.local.json`). `--offline` re-applies `tools/channels.json` to the stored library without any network.
- To add or remove channels, edit `tools/channels.json`. Each entry has a level, kind and topics. Pick channels where people talk: the subtitles come from speech recognition on the audio, so music-only videos get skipped (a channel can be marked `"speech": false` or `"lang": "yue"` to skip it).
- **Interactive subtitles for any YouTube video:** in **＋ Add**, paste the link. Your PC makes ShuaShua's own subtitles for it (with `npm run dev` running) and it joins the feed once they exist. You can also paste a `.srt`/`.vtt` file of your own; the app converts it to tap-able hanzi and pinyin subtitles synced to the video. Pinyin comes from [pinyin-pro](https://github.com/zh-lx/pinyin-pro), loaded from jsDelivr the first time you import, then cached.
- **Instagram** reels embed via Instagram's own embed page. Instagram can't be synced the way YouTube can, so an optional transcript shows as tap-able lines under the reel.

## Reel footage

The 配音 reels use openly licensed Wikimedia Commons videos, hot-linked as Commons transcodes (480p WebM, with an H.264 fallback) and credited on each card. They only download while the reel is on screen and loop a 45-second window at most. Searches and pinned files are in `tools/video-queries.json` (`{ "file": "File:…", "t": 15 }` pins a file and skips a slow intro). Run `node tools/fetch-videos.mjs` after changing them. The scripts are in `data/reels.js`, written to match each clip; after editing, run `npm run validate` and `npm run audio`.

## Photos

Story and fact backgrounds and picture cards use openly licensed Wikimedia Commons photos, found through the Openverse API and hot-linked with a credit line on each card. Search terms are in `tools/image-queries.json`; every pick was checked by eye. To swap a photo, change its query or add `{ "pick": 1 }` / `{ "skip": true }` in `tools/image-overrides.json`, then run `node tools/fetch-images.mjs`.

## Reset

The ↻ button at the top of the feed (also in Settings → Refresh & reset):
- 🔀 **Fresh feed:** shuffle a new set of cards.
- 🧹 **Reset the algorithm:** forget what you've seen, liked and skipped; keeps your words and interests.
- 🎯 **Redo setup:** pick your level and interests again; keeps your words.
- 🗑️ **Reset everything.**

Anything but the fresh feed can be undone with *Settings → Your data → Undo reset or import*.

## Adding your own lessons

Content lives in `data/*.js` in a small format where every word carries its pinyin:

```
A: 我[wǒ] 想[xiǎng] 吃[chī] 火锅[huǒ guō|hotpot]！ = I want hotpot!
```

- A line can start with a speaker (`A:`), and ` = ` starts the English.
- Write one pinyin syllable per character.
- `|gloss` is optional for dictionary words. `|@Name` marks a name, which is never tracked as vocabulary.
- After editing, run `npm run validate`. It checks syllable and character alignment, valid pinyin, 一/不 tone sandhi, and any word without a meaning.

## Project layout

```
index.html, css/app.css     app shell + styles (dark/light, phone/desktop)
js/main.js                  layout, routing, keyboard, side panel
js/feed.js                  snap-scrolling feed, dwell tracking
js/recommender.js           the algorithm: which card comes when (pure, testable)
js/taste.js, random.js      what you like and what fits your level; one seeded dice for tests
js/practice.js, lex.js      which word to ask and how; your word notebook (backfill.js fills in meanings)
js/skills.js                per-skill accuracy → weak-skill practice + difficulty
js/knowledge.js             word model + spaced repetition (pure)
js/content.js, text.js      content loading, glossary, word index
js/cards/*                  card types (clip, video, quiz, speak, …)
js/views/*                  setup, words, review, progress, settings, add, the safety screens
js/store.js, merge.js, backup.js   saving, combining two devices, spare copies
js/update.js, health.js     when a new version loads; "is everything working?"
js/transcript.js            every line of a video, following along
js/tts.js, voices.js         recorded neural voices, words recorded on demand, natural device-voice fallback
js/wordsheet.js, cedict.js  the word sheet; the full dictionary (data/cedict/), loaded a piece at a time
js/stars.js, cards/starred.js  ⭐ starred words (and where you starred them); the "word you starred" card
js/moment.js                "Watch the moment": a few seconds of a video in a small player
js/speech.js, pitch.js      speech checks, tone curves
js/images.js, cards/picture.js   photos, reel footage, picture cards
js/subs.js                  loads the subtitles shown under videos (data/subs/)
js/cards/drills.js          listening, speed-round and measure-word drills
audio/                      pre-recorded lesson audio (npm run audio); audio/x/ = words recorded on demand (your own text: .cache/say/)
data/                       dictionary, lessons, reels, measure words, YouTube library
tools/                      dev server (+ automatic subtitles), setup, YouTube refresher, footage fetcher, validator, tests
tools/preflight.mjs, live.mjs, stamp.mjs   checks before sending, is it on the site yet, names each build
```

`npm test` runs the unit tests: pinyin, parsing, spaced repetition, simulated sessions through the recommender (including the TikTok-style mix), the skill model, the drills, speech scoring, and pitch detection on synthetic audio.

## Privacy

Everything you do is saved only in this browser (its local storage, plus spare copies in its database); your words, stars, history and the text you paste never go to a server or to the public repo. What the repo does show: the subtitles your PC makes, also those of videos you add by link, and the recordings of dictionary words you tapped (see *Words from subtitles*). Recording a word or a line on your PC sends its text to Microsoft's voice service. Videos load from YouTube or Instagram. The 🎤 speech check uses your browser's speech recognition; in Chrome and Edge that is processed in their cloud. The record-and-compare mode and the tone curve never leave the device.
