#!/usr/bin/env node
// One-time setup, safe to re-run: the Python tools behind recorded voices (edge-tts) and ShuaShua's
// own subtitles (yt-dlp for the audio, faster-whisper for speech → text, a small local LLM for the
// translation), plus the pinyin library the subtitle converter uses and the full dictionary (CC-CEDICT). Downloads the models too
// (about 4.5 GB, once) so the first video doesn't wait.
//   npm run setup                # install whatever is missing
//   npm run setup -- --update    # also update yt-dlp + edge-tts (YouTube changes often)
//   npm run setup -- --no-models # skip the model download (npm run dev fetches them when it starts, which then takes a while)
//   npm run setup -- --check     # just report what's there
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, venvExe } from './subs-core.mjs';

// .venv/bin/<tool> on Mac and Linux, .venv\Scripts\<tool>.exe on Windows.
const PY = venvExe('python');
const PIP = venvExe('pip');
const YTDLP = venvExe('yt-dlp');
const DENO = venvExe('deno');
const CHECK = process.argv.includes('--check');
const UPDATE = process.argv.includes('--update');
const ok = (m) => console.log(`  ✓ ${m}`);
const todo = (m) => console.log(`  • ${m}`);
const WIN = process.platform === 'win32'; // npm is npm.cmd there, which only runs through a shell
const sh = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: WIN && cmd === 'npm' }).status === 0;
const quiet = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });

console.log('\n  刷刷 ShuaShua setup\n');
const major = Number(process.versions.node.split('.')[0]);
if (major < 18) { console.error(`  ✗ Node ${process.versions.node} is too old — install Node 18 or newer.`); process.exit(1); }
ok(`Node ${process.versions.node}`);

if (!existsSync(PY)) {
  if (CHECK) todo('Python venv (.venv) missing');
  else {
    // Windows has the "py" launcher; Mac and Linux have python3.
    const found = (process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]).find(([cmd, ...a]) => quiet(cmd, [...a, '--version']).status === 0);
    if (!found) { console.error('  ✗ Python 3 not found — install it (https://www.python.org/downloads/), then re-run npm run setup.'); process.exit(1); }
    todo('creating .venv …');
    if (!sh(found[0], [...found.slice(1), '-m', 'venv', '.venv'])) process.exit(1);
  }
}
if (existsSync(PY)) {
  ok('Python venv (.venv)');
  const has = (mod) => quiet(PY, ['-c', `import ${mod}`]).status === 0;
  const want = [];
  if (UPDATE || !has('edge_tts')) want.push('edge-tts');
  // yt-dlp needs its YouTube helpers (yt-dlp-ejs, in [default]), browser impersonation (curl-cffi)
  // and a JavaScript runtime (Deno, from PyPI) — without them most downloads from YouTube fail.
  if (UPDATE || !existsSync(YTDLP) || !has('yt_dlp_ejs') || !has('curl_cffi')) want.push('yt-dlp[default,curl-cffi]');
  if (UPDATE || !existsSync(DENO)) want.push('deno');
  // Subtitles: speech recognition, Traditional → Simplified, and the OPUS-MT fallback translator.
  if (!has('faster_whisper') || !has('opencc') || !has('sentencepiece')) want.push('faster-whisper', 'av>=12,<14', 'sentencepiece', 'opencc-python-reimplemented');
  if (want.length && CHECK) todo(`missing: ${want.join(', ')}`);
  else if (want.length) { todo(`installing ${want.join(', ')} …`); if (!sh(PIP, ['install', '-q', '-U', ...want])) process.exit(1); }
  // The translator LLM runs on llama.cpp: a prebuilt CPU wheel (no compiler needed).
  if (!has('llama_cpp')) {
    if (CHECK) todo('missing: llama-cpp-python (the subtitle translator; OPUS-MT is used until it\'s there)');
    else {
      todo('installing llama-cpp-python (prebuilt, CPU) …');
      if (!sh(PIP, ['install', '-q', '--only-binary=:all:', 'llama-cpp-python', '--extra-index-url', 'https://abetlen.github.io/llama-cpp-python/whl/cpu'])) todo('couldn\'t install it — subtitles will use the simpler OPUS-MT translator');
    }
  }
  const v = quiet(YTDLP, ['--version']);
  if (v.status === 0) ok(`yt-dlp ${v.stdout.trim()} (downloads a video's audio)`);
  const d = quiet(DENO, ['--version']);
  if (d.status === 0 && has('yt_dlp_ejs')) ok(`${d.stdout.split('\n')[0]} + yt-dlp-ejs (what yt-dlp needs for YouTube)`);
  if (has('faster_whisper')) ok('faster-whisper (speech → text)');
  if (has('llama_cpp')) ok('llama.cpp (subtitle translation)');
  if (has('edge_tts')) ok('edge-tts (recorded voices)');
  // Models: Whisper small (English) + large-v3-turbo (Mandarin), Qwen3-4B (translation), OPUS-MT (fallback).
  if (!CHECK && !process.argv.includes('--no-models') && has('faster_whisper')) {
    todo('downloading the subtitle models (about 4.5 GB the first time; already-downloaded ones are skipped) …');
    const script = [
      'from huggingface_hub import snapshot_download, hf_hub_download',
      'from faster_whisper import download_model',
      "for m in ('small', 'large-v3-turbo'): download_model(m)",
      "for r in ('gaudi/opus-mt-en-zh-ctranslate2', 'gaudi/opus-mt-zh-en-ctranslate2'): snapshot_download(r)",
      "hf_hub_download('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf')",
      "print('ok')",
    ].join('\n');
    if (sh(PY, ['-c', script])) ok('subtitle models downloaded'); else todo('model download failed — npm run dev will fetch what is missing when it starts (that takes a while: about 4.5 GB)');
  } else if (!CHECK && process.argv.includes('--no-models')) todo('models skipped — npm run dev downloads them when it starts, so expect a long first start (about 4.5 GB)');
}

if (!existsSync(path.join(ROOT, 'node_modules', 'pinyin-pro'))) {
  if (CHECK) todo('npm packages missing (pinyin-pro)');
  else { todo('npm install …'); if (!sh('npm', ['install', '--no-fund', '--no-audit'])) process.exit(1); }
}
if (existsSync(path.join(ROOT, 'node_modules', 'pinyin-pro'))) ok('pinyin-pro (subtitle pinyin)');

// The full dictionary for word look-ups (CC-CEDICT → data/cedict/, about 4 MB to download, once).
if (existsSync(path.join(ROOT, 'data', 'cedict', 'meta.json'))) ok('full dictionary (data/cedict/, CC-CEDICT)');
else if (CHECK) todo('full dictionary missing (npm run dev builds it, or: npm run dict)');
else if (sh(process.execPath, [path.join(ROOT, 'tools', 'build-dict.mjs')])) ok('full dictionary (data/cedict/, CC-CEDICT)');
else todo('dictionary not built — npm run dev tries again when it starts');

console.log(CHECK ? '\n' : '\n  All set. Start the app with:  npm run dev   (leave it running: it makes subtitles in the background)\n');
