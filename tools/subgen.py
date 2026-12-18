#!/usr/bin/env python3
"""ShuaShua's own subtitle generator: a video's audio → timed Chinese (+ English) lines, made on
this computer. No YouTube captions involved (YouTube rate-limits those heavily).

  Speech → text  faster-whisper: "small" for English, "large-v3-turbo" for Mandarin (more accurate on
                 real-world audio). Voice-activity detection skips music; known Whisper hallucinations
                 ("thanks for watching", "请不吝点赞…") are dropped. The spoken language is detected on the
                 speech itself (not the first 30 s with the intro music); Cantonese and other languages aren't
                 supported (a video that is clearly one of those gets no subtitles, never made-up Mandarin).
  Long videos    Up to 150 s (WHOLE_SECONDS) a video is subtitled whole. A longer one gets one window of
                 about 75 s: the stretch with the most speech after the first ~10 %, found with VAD. Only
                 that slice is transcribed and translated; cue times stay absolute and "win" says which part.
  Translation    a small local LLM (Qwen3-4B-Instruct via llama.cpp) writing natural, simple Mandarin
                 for a learner at your level (English videos), or the English line (Mandarin videos).
                 Falls back to OPUS-MT if the LLM isn't installed, or can't load right now (tried again
                 after 30 min, so one network hiccup doesn't mean rough subtitles for days).

Modes
  python tools/subgen.py --serve                 JSON lines: one job per stdin line → one result per stdout line
  python tools/subgen.py FILE [--lang en|zh]     one audio file → prints the result (handy for testing)

Job     {"id": "...", "audio": "/path/file.webm", "lang": "en" | "zh" | null, "hint": "en" | "zh" | null,
         "level": 3, "title": "...", "dur": seconds the video should last (or null), "whole": 150}
        lang forces the language; with null it is detected (hint = what the channel usually speaks, used when
        English and Mandarin score about the same). {"cmd": "warm"} loads every model ahead of the first video.
Result  {"id", "ok": true, "lang", "cues": [{"start", "end", "zh", "en"}], "win": [start, end] (long videos only),
         "speech", "secs", "asr", "mt"}
        {"id", "ok": false, "error": "no-speech" | "language" | "failed", "detail"}
        no-speech / language are verdicts about the video (kept 60 days); failed is tried again later.
Progress events (same stream): {"id", "event": "step", "step": "listen" | "translate"}

Settings (environment): SUBS_THREADS, SUBS_ASR_EN, SUBS_ASR_ZH, SUBS_MT=llm|opus, SUBS_LLM_REPO, SUBS_LLM_FILE.
"""
import json
import os
import re
import sys
import time

os.environ.setdefault('HF_HUB_DISABLE_PROGRESS_BARS', '1')
os.environ.setdefault('TOKENIZERS_PARALLELISM', 'false')

THREADS = int(os.environ.get('SUBS_THREADS') or max(2, (os.cpu_count() or 4) - 4))
ASR_EN = os.environ.get('SUBS_ASR_EN', 'small')
ASR_ZH = os.environ.get('SUBS_ASR_ZH', 'large-v3-turbo')
MT = os.environ.get('SUBS_MT', 'llm')
LLM_REPO = os.environ.get('SUBS_LLM_REPO', 'unsloth/Qwen3-4B-Instruct-2507-GGUF')
LLM_FILE = os.environ.get('SUBS_LLM_FILE', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf')
OPUS = {'en-zh': 'gaudi/opus-mt-en-zh-ctranslate2', 'zh-en': 'gaudi/opus-mt-zh-en-ctranslate2'}

SR = 16000  # samples per second (what Whisper and the VAD work with)
WHOLE_SECONDS = 150  # a video up to this long is subtitled whole (tools/subs-core.mjs sends its MAX_WHOLE_SECONDS in the job)
WINDOW_SECONDS = 75  # a longer one: this much, from where the most is said
LLM_RETRY_SECONDS = 30 * 60  # after the translator LLM failed to load (network…), try it again this much later

HAN = re.compile(r'[㐀-鿿]')
# Credits and sign-offs Whisper makes up over music or silence — wrong wherever they appear.
BOGUS = re.compile(r'(字幕(由|製作|制作|提供)|請不吝|请不吝|明镜|明鏡|優優|优优独播|amara\.org)', re.I)
# Things people really do say ("thanks for watching", "记得点赞订阅") and Whisper also makes up. Only a
# hallucination when that is most of the line, or the model wasn't sure of it (see is_hallucination).
SIGNOFF = re.compile(
    r'(thanks? (you )?for watching|please subscribe|subscribe to (my|the|our) channel|like and subscribe|see you (in the )?next (time|video)'
    r'|点赞|點贊|订阅|訂閱|转发|打赏|中文字幕|谢谢观看|謝謝觀看|感谢观看|感謝觀看)',
    re.I)


def log(msg):
    print(msg, file=sys.stderr, flush=True)


SERVING = '--serve' in sys.argv


def emit(obj):
    out = sys.stdout if SERVING or 'event' not in obj else sys.stderr  # one-shot mode: only the result on stdout
    out.write(json.dumps(obj, ensure_ascii=False) + '\n')
    out.flush()


# ── text helpers (pure; tested in tools/tests/test_subgen.py) ──────────────
_t2s = None


def to_simplified(text):
    global _t2s
    if _t2s is None:
        try:
            from opencc import OpenCC
            _t2s = OpenCC('t2s')
        except Exception:  # noqa: BLE001 — optional
            _t2s = False
    return _t2s.convert(text) if _t2s else text


def norm_zh(text):
    """Simplified characters, Chinese punctuation, spaces between hanzi read as pauses (，)."""
    t = to_simplified(str(text or '')).strip()
    t = t.replace(',', '，').replace('?', '？').replace('!', '！').replace(':', '：').replace(';', '；')
    t = re.sub(r'(?<=[㐀-鿿])\s+(?=[㐀-鿿])', '，', t)
    t = re.sub(r'\s*([，。！？、：；])\s*', r'\1', t)
    t = re.sub(r'(?<=[㐀-鿿])\.$', '。', t)
    t = re.sub(r'([，。！？、])\1+', r'\1', t)
    return t.strip('，、 ')


def han_count(text):
    return len(HAN.findall(text))


def size(text, lang):
    return han_count(text) if lang == 'zh' else len(text.split())


LIMITS = {
    # min size to end on a full stop · size to end on a comma · hard max · max seconds · pause that splits
    'en': dict(stop=3, comma=8, max=16, secs=6.0, gap=0.7, least=3),
    'zh': dict(stop=4, comma=8, max=16, secs=5.0, gap=0.55, least=4),
}


def chunk_words(words, lang):
    """[(start, end, text)] words → subtitle-sized chunks [{start, end, text}]: split at sentence ends,
    at commas once a chunk is long enough, at pauses, and — when a chunk gets too long — at its last
    comma or pause rather than mid-phrase (half sentences translate badly)."""
    lim = LIMITS[lang]
    join = (lambda ws: ''.join(w[2] for w in ws).strip()) if lang == 'en' else (lambda ws: ''.join(w[2].strip() for w in ws))
    out, cur = [], []

    def emit_chunk(ws):
        text = join(ws)
        if text:
            out.append({'start': ws[0][0], 'end': ws[-1][1], 'text': text})

    def flush():
        if cur:
            emit_chunk(cur)
        cur.clear()

    def soft_break(i):  # can we end a chunk after word i?
        return bool(re.search(r'[,;:，；：、]$', cur[i][2].strip())) or (i + 1 < len(cur) and cur[i + 1][0] - cur[i][1] > 0.3)

    for w in words:
        if cur and w[0] - cur[-1][1] > lim['gap']:
            flush()
        cur.append(w)
        text, last = join(cur), w[2].strip()
        n, dur = size(text, lang), cur[-1][1] - cur[0][0]
        if (re.search(r'[.!?。！？]["”’]?$', last) and (n >= lim['stop'] or dur > 1.2)) or (re.search(r'[,;:，；：、]$', last) and n >= lim['comma']):
            flush()
        elif n >= lim['max'] or dur >= lim['secs']:
            cut = next((i for i in range(len(cur) - 2, 0, -1) if soft_break(i)
                        and size(join(cur[:i + 1]), lang) >= lim['least'] and size(join(cur[i + 1:]), lang) >= 1), None)
            if cut is None:
                flush()
            else:
                head, rest = cur[:cut + 1], cur[cut + 1:]
                emit_chunk(head)
                cur[:] = rest
    flush()
    # Fold slivers ("Okay." / "哇") into a neighbour when they're close in time.
    merged = []
    for c in out:
        p = merged[-1] if merged else None
        tiny = size(c['text'], lang) < (2 if lang == 'en' else 3) or c['end'] - c['start'] < 0.7
        if p and tiny and c['start'] - p['end'] < 0.8 and size(p['text'], lang) + size(c['text'], lang) <= lim['max'] + 4:
            p['text'] = (p['text'] + ' ' + c['text']) if lang == 'en' else p['text'] + c['text']
            p['end'] = c['end']
        else:
            merged.append(dict(c))
    return merged


def is_hallucination(text, avg_logprob=None, no_speech_prob=None):
    """Made-up credit lines always; sign-off phrases only when they are most of the line (60 %+ of its
    characters) or Whisper was unsure of the line — a real sentence that mentions 转发 is kept."""
    text = text or ''
    if BOGUS.search(text):
        return True
    said = re.sub(r'[\W_]+', '', text)
    covered = sum(len(re.sub(r'[\W_]+', '', m.group(0))) for m in SIGNOFF.finditer(text))
    if not said or not covered:
        return False
    if covered / len(said) >= 0.6:
        return True
    return (avg_logprob is not None and avg_logprob < -0.8) or (no_speech_prob is not None and no_speech_prob > 0.4)


def keep_segment(s):
    if s.compression_ratio > 2.4 or s.avg_logprob < -1.2:
        return False
    if s.no_speech_prob > 0.6 and s.avg_logprob < -0.6:
        return False
    return not is_hallucination(s.text, s.avg_logprob, s.no_speech_prob)


def parse_numbered(text, n):
    """'1. …\\n2. …' → list of n strings (None where a line is missing)."""
    got = {}
    for line in str(text or '').splitlines():
        m = re.match(r'^\s*(\d+)\s*[.、:：)）]\s*(.+?)\s*$', line)
        if m and 1 <= int(m.group(1)) <= n:
            got[int(m.group(1))] = m.group(2)
    return [got.get(i + 1) for i in range(n)]


# ── models (loaded once, kept warm) ─────────────────────────────────────────
_whisper = {}


def whisper(name):
    if name not in _whisper:
        from faster_whisper import WhisperModel
        log(f'loading speech model "{name}" (first time: downloads it)…')
        _whisper[name] = WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=THREADS)
    return _whisper[name]


class LLM:
    """Qwen3-4B-Instruct (GGUF) through llama.cpp: numbered lines in, numbered lines out."""

    def __init__(self):
        from huggingface_hub import hf_hub_download
        from llama_cpp import Llama
        log(f'loading translator {LLM_FILE} (first time: downloads ~2.5 GB)…')
        self.llm = Llama(model_path=hf_hub_download(LLM_REPO, LLM_FILE), n_ctx=4096, n_threads=THREADS, verbose=False)
        self.name = LLM_FILE.split('-Q')[0]

    def _system(self, direction, level):
        if direction == 'en-zh':
            return (f'You translate English video subtitles into Mandarin Chinese (Simplified) for a learner at about HSK {level:g}. '
                    'Write what a Chinese YouTuber would naturally say: short, clear, everyday words, not word-for-word. '
                    'Use Chinese punctuation (，。！？), no spaces between Chinese words, keep names and numbers.')
        return 'You translate Mandarin video subtitles into natural, simple English for a language learner.'

    def _chat(self, system, user, max_tokens):
        r = self.llm.create_chat_completion(messages=[{'role': 'system', 'content': system}, {'role': 'user', 'content': user}],
                                            temperature=0.2, max_tokens=max_tokens)
        return r['choices'][0]['message']['content'].strip()

    def translate(self, lines, direction, level=3, title=''):
        """Numbered batches (fast). If the model merges or drops a line, its numbering can no longer be
        trusted, so that batch is redone one line at a time, with the lines around it as context."""
        system = self._system(direction, level)
        head = f'Video title: {title}\n\n' if title else ''
        out = []
        for i in range(0, len(lines), 16):
            batch = lines[i:i + 16]
            got = parse_numbered(self._chat(system + ' The numbered lines are consecutive parts of one video: translate each line on its own '
                                            '(never merge or split lines) and reply with exactly the same numbers, one per line, '
                                            'as  N. translation  — nothing else.',
                                            head + '\n'.join(f'{k + 1}. {t}' for k, t in enumerate(batch)), 60 + 60 * len(batch)), len(batch))
            if any(g is None for g in got):
                got = [self._one(system, head, lines, i + k) for k in range(len(batch))]
            out += got
        return out

    def _one(self, system, head, lines, i):
        ctx = ''.join(f'(before: {lines[j]})\n' for j in range(max(0, i - 2), i)) + f'>>> {lines[i]}\n' + \
            (f'(after: {lines[i + 1]})\n' if i + 1 < len(lines) else '')
        txt = self._chat(system + ' Translate only the line marked >>> (the others are context). Reply with the translation only.', head + ctx, 120)
        return txt.splitlines()[0].strip().lstrip('>').strip() if txt else None


class Opus:
    """OPUS-MT through CTranslate2: fast, rougher. The fallback when the LLM isn't available."""

    def __init__(self):
        self.models = {}
        self.name = 'opus-mt'

    def _load(self, direction):
        if direction not in self.models:
            import ctranslate2
            import sentencepiece as spm
            from huggingface_hub import snapshot_download
            log(f'loading translator {OPUS[direction]}…')
            d = snapshot_download(OPUS[direction])
            self.models[direction] = (ctranslate2.Translator(d, device='cpu', compute_type='int8', intra_threads=THREADS),
                                      spm.SentencePieceProcessor(os.path.join(d, 'source.spm')),
                                      spm.SentencePieceProcessor(os.path.join(d, 'target.spm')))
        return self.models[direction]

    def translate(self, lines, direction, level=3, title=''):
        tr, sp_s, sp_t = self._load(direction)
        res = tr.translate_batch([sp_s.encode(x, out_type=str) + ['</s>'] for x in lines], beam_size=4, max_decoding_length=200)
        return [sp_t.decode([t for t in r.hypotheses[0] if t != '</s>']) for r in res]


_translators = {}
_llm_failed_at = None


def translator(kind):
    """The translator to use. If the LLM can't be loaded it is OPUS-MT for this job; llama.cpp not being
    installed is permanent (until setup runs), anything else (a network error while downloading the model…)
    is tried again after LLM_RETRY_SECONDS — one hiccup must not mean rougher subtitles for days."""
    global _llm_failed_at
    if kind != 'llm':
        if kind not in _translators:
            _translators[kind] = Opus()
        return _translators[kind]
    if 'llm' in _translators:
        return _translators['llm']
    if _llm_failed_at is not None and time.time() - _llm_failed_at < LLM_RETRY_SECONDS:
        return translator('opus')
    try:
        _translators['llm'] = LLM()
        _llm_failed_at = None
    except ImportError as err:  # llama.cpp isn't installed
        log(f'LLM translator unavailable ({err}); using OPUS-MT')
        _translators['llm'] = translator('opus')
    except Exception as err:  # noqa: BLE001 — network, download or load problem: OPUS now, the LLM again later
        _llm_failed_at = time.time()
        log(f'LLM translator unavailable ({err}); using OPUS-MT for now, trying the LLM again in {LLM_RETRY_SECONDS // 60} min')
        return translator('opus')
    return _translators['llm']


def translate(lines, direction, level, title):
    if not lines:
        return [], 'none'
    main = translator(MT)
    out = main.translate(lines, direction, level, title)
    missing = [i for i, t in enumerate(out) if not t or (direction == 'en-zh' and han_count(t) == 0)]
    if missing:  # anything the LLM skipped: one more go, then OPUS
        again = main.translate([lines[i] for i in missing], direction, level, title) if main.name != 'opus-mt' else [None] * len(missing)
        for i, t in zip(missing, again):
            out[i] = t
        still = [i for i, t in enumerate(out) if not t or (direction == 'en-zh' and han_count(t) == 0)]
        if still:
            fb = translator('opus').translate([lines[i] for i in still], direction)
            for i, t in zip(still, fb):
                out[i] = t
    return out, main.name


# ── what is said, and where ────────────────────────────────────────────────
def speech_spans(audio):
    """Where someone is speaking: [(start, end)] in seconds, from voice-activity detection (silero, bundled
    with faster-whisper). Music and silence are left out."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    found = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=500, speech_pad_ms=100))
    return [(t['start'] / SR, t['end'] / SR) for t in found]


def pick_window(spans, total, length=WINDOW_SECONDS, skip_frac=0.10, min_skip=8.0):
    """The best bit of a long video: the `length`-second stretch with the most speech, ignoring the intro
    (the first ~10 %). → (start, end) in seconds. Tries starting where someone starts talking, and every 5 s."""
    first = max(min_skip, total * skip_frac)
    last = max(first, total - length)
    starts = {round(first, 2)} | {round(s, 2) for s, _ in spans if first <= s <= last}
    t = first
    while t <= last:
        starts.add(round(t, 2))
        t += 5.0

    def spoken(a):
        return sum(max(0.0, min(e, a + length) - max(s, a)) for s, e in spans)

    best = max(sorted(starts), key=spoken)  # ties → the earliest
    return best, min(total, best + length)


def speech_only(audio, spans, limit=90.0):
    """The first `limit` seconds of actual speech, joined up (what the language detector should listen to)."""
    import numpy as np
    parts, total = [], 0.0
    for s, e in spans:
        if total >= limit:
            break
        e = min(e, s + (limit - total))
        parts.append(audio[int(s * SR):int(e * SR)])
        total += e - s
    return np.concatenate(parts) if parts else audio[:0]


def language_probs(model, speech, segments=3):
    """Average language probabilities over up to `segments` 30 s slices of speech → {'en': 0.7, 'zh': 0.2, …}."""
    n = SR * 30
    parts = [speech[i:i + n] for i in range(0, min(len(speech), n * segments), n) if len(speech[i:i + n]) >= SR * 2] or [speech]
    total = {}
    for part in parts:
        _, _, probs = model.detect_language(part, language_detection_segments=1)
        for lang, p in probs:
            total[lang] = total.get(lang, 0.0) + p / len(parts)
    return total


def choose_language(probs, hint=None):
    """English or Mandarin? Whichever of the two scores higher (the channel's usual language, `hint`, decides a
    near tie), but only when one of them is the top language or close to it: a video that is clearly Japanese
    (ja 0.7, zh 0.22) must not be made into made-up Mandarin. → {'lang': 'en' | 'zh'} or a verdict
    {'error': 'language' | 'failed', 'detail': …}:
    Cantonese / another language clearly spoken = 'language' (this video won't get subtitles);
    nothing recognisable (all scores low) = 'failed' (not a verdict: tried again later)."""
    en, zh = probs.get('en', 0.0), probs.get('zh', 0.0)
    top, p = max(probs.items(), key=lambda kv: kv[1]) if probs else (None, 0.0)
    if top == 'yue' and p >= 0.4:
        return {'error': 'language', 'detail': f'Cantonese ({p:.0%}) — only Mandarin is supported'}
    # Another language is on top with real confidence and English / Mandarin are well behind it → not ours.
    # (Under 50 % it is often just music or noise being called "nn", so English / Mandarin still get the benefit.)
    if top not in ('en', 'zh') and p >= 0.5 and max(en, zh) < 0.5 * p:
        return {'error': 'language', 'detail': f'spoken language is {top} ({p:.0%}), not English or Mandarin'}
    if en + zh >= 0.2:
        if abs(en - zh) < 0.1 and hint in ('en', 'zh'):
            return {'lang': hint}
        return {'lang': 'en' if en > zh else 'zh'}
    return {'error': 'failed', 'detail': 'could not tell which language is spoken (every score is low)'}


def detect_language(audio, spans, hint=None):
    """Listen to the speech (not the intro music) and decide. A Mandarin channel is checked with the Mandarin
    model, which also knows Cantonese. Anything else is checked with the small English one first; but "small"
    has no Cantonese, so it would call Cantonese Mandarin: whenever it says Mandarin, the Mandarin model gets
    the last word (it is the one that will transcribe the video anyway)."""
    try:
        speech = speech_only(audio, spans)
        verdict = choose_language(language_probs(whisper(ASR_ZH if hint == 'zh' else ASR_EN), speech), hint)
        if hint != 'zh' and verdict.get('lang') == 'zh':
            verdict = choose_language(language_probs(whisper(ASR_ZH), speech), hint)
        return verdict
    except Exception as err:  # noqa: BLE001 — don't guess: let it be tried again later
        return {'error': 'failed', 'detail': f'language detection failed: {type(err).__name__}: {err}'}


# ── one video ───────────────────────────────────────────────────────────────
def generate(job):
    from faster_whisper.audio import decode_audio
    t0 = time.time()
    jid = job.get('id')
    audio = decode_audio(job['audio'], sampling_rate=SR)
    secs = len(audio) / SR
    if secs < 2:
        return {'id': jid, 'ok': False, 'error': 'no-speech', 'detail': 'audio shorter than 2 s'}
    dur = job.get('dur')
    if dur and secs < 0.85 * float(dur):  # the download stopped early: don't make subtitles for half a video
        return {'id': jid, 'ok': False, 'error': 'failed', 'detail': f'audio is only {secs:.0f} s of a {float(dur):.0f} s video (download cut short)'}
    spans = speech_spans(audio)
    if sum(e - s for s, e in spans) < 2:
        return {'id': jid, 'ok': False, 'error': 'no-speech', 'detail': 'no speech found (music or silence)'}
    whole = float(job.get('whole') or WHOLE_SECONDS)
    win = None  # (start, end) when only part of a long video is done
    if secs > whole:
        win = pick_window(spans, secs)
        spans = [(max(s, win[0]), min(e, win[1])) for s, e in spans if e > win[0] and s < win[1]] or spans
    lang = job.get('lang')
    if lang not in ('en', 'zh'):
        verdict = detect_language(audio, spans, job.get('hint'))
        if 'error' in verdict:
            return {'id': jid, 'ok': False, 'error': verdict['error'], 'detail': verdict['detail']}
        lang = verdict['lang']
    emit({'id': jid, 'event': 'step', 'step': 'listen'})
    asr = ASR_ZH if lang == 'zh' else ASR_EN
    offset, clip = 0.0, audio
    if win:  # only the window (a second of lead-in and two of tail so the first and last sentences are whole)
        offset = max(0.0, win[0] - 1.0)
        clip = audio[int(offset * SR):int(min(secs, win[1] + 2.0) * SR)]
    segments, _ = whisper(asr).transcribe(
        clip, language=lang, task='transcribe', beam_size=5, vad_filter=True, vad_parameters={'min_silence_duration_ms': 400},
        word_timestamps=True, condition_on_previous_text=False,
        initial_prompt='以下是普通话的句子，使用简体中文。' if lang == 'zh' else None)
    words = []
    for s in segments:
        if not keep_segment(s):
            continue
        for w in (s.words or []):
            if w.word.strip():
                words.append((w.start + offset, w.end + offset, to_simplified(w.word) if lang == 'zh' else w.word))
    chunks = [c for c in chunk_words(words, lang) if not is_hallucination(c['text'])]
    if win:  # whole sentences inside the window only: it starts and ends on cue boundaries
        chunks = [c for c in chunks if c['start'] >= win[0] - 0.5 and c['end'] <= win[1] + 1.5]
    speech = sum(c['end'] - c['start'] for c in chunks)
    if speech < 3 or len(chunks) < 2 or (not win and speech < 0.06 * secs):
        return {'id': jid, 'ok': False, 'error': 'no-speech', 'detail': f'{speech:.1f} s of speech in {secs:.0f} s'}
    emit({'id': jid, 'event': 'step', 'step': 'translate'})
    level = float(job.get('level') or 3)
    if lang == 'en':
        zh, mt = translate([c['text'] for c in chunks], 'en-zh', level, job.get('title', ''))
        cues = [{'start': round(c['start'], 2), 'end': round(c['end'], 2), 'zh': norm_zh(z or ''), 'en': c['text']} for c, z in zip(chunks, zh)]
    else:
        texts = [norm_zh(c['text']) for c in chunks]
        en, mt = translate(texts, 'zh-en', level, job.get('title', ''))
        cues = [{'start': round(c['start'], 2), 'end': round(c['end'], 2), 'zh': z, 'en': (e or '').strip()} for c, z, e in zip(chunks, texts, en)]
    cues = [c for c in cues if han_count(c['zh']) > 0]
    if len(cues) < 2:
        return {'id': jid, 'ok': False, 'error': 'failed', 'detail': 'translation produced no Chinese'}
    out = {'id': jid, 'ok': True, 'lang': lang, 'cues': cues, 'speech': round(speech, 1), 'secs': round(time.time() - t0, 1), 'asr': asr, 'mt': mt}
    if win:
        out['win'] = [cues[0]['start'], cues[-1]['end']]
    return out


def warm():
    """Load every model now (downloading what's missing) so the first video doesn't pay for it."""
    problems = []
    steps = (('English speech model', lambda: whisper(ASR_EN)), ('Mandarin speech model', lambda: whisper(ASR_ZH)),
             ('translator', lambda: translator(MT)), ('OPUS-MT en→zh', lambda: translator('opus')._load('en-zh')),
             ('OPUS-MT zh→en', lambda: translator('opus')._load('zh-en')))
    for name, load in steps:
        try:
            load()
        except Exception as err:  # noqa: BLE001 — the rest can still load; a job retries this one
            problems.append(f'{name}: {err}')
            log(f'{name} unavailable ({err})')
    return {'event': 'warm', 'ok': not problems, 'detail': '; '.join(problems), 'mt': translator(MT).name}


def serve():
    try:
        os.nice(10)  # be gentle: this runs in the background while you use the computer
    except Exception:  # noqa: BLE001
        pass
    emit({'event': 'ready', 'threads': THREADS})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            job = json.loads(line)
        except ValueError:
            continue
        if job.get('cmd') == 'warm':  # load the models ahead of the first video
            try:
                emit(warm())
            except Exception as err:  # noqa: BLE001
                emit({'event': 'warm', 'ok': False, 'detail': str(err)})
            continue
        try:
            emit(generate(job))
        except Exception as err:  # noqa: BLE001 — report and keep serving
            emit({'id': job.get('id'), 'ok': False, 'error': 'failed', 'detail': f'{type(err).__name__}: {err}'})


if __name__ == '__main__':
    if '--serve' in sys.argv:
        serve()
    elif len(sys.argv) > 1 and not sys.argv[1].startswith('-'):
        lang = sys.argv[sys.argv.index('--lang') + 1] if '--lang' in sys.argv else None
        print(json.dumps(generate({'id': 'test', 'audio': sys.argv[1], 'lang': lang, 'level': 3}), ensure_ascii=False, indent=1))
    else:
        print(__doc__)
