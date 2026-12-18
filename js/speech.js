// Speaking: speech recognition (where the browser has it), recording yourself, and a
// character-level comparison against the target line.
//
// Privacy note: in Chrome/Edge the browser's speech recognition is processed by Google /
// Microsoft servers. Recording-only mode (and the pitch curve) never leaves your device.

const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
export const canRecognize = () => Boolean(SR);
export const canRecord = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined');

export function recognize({ lang = 'zh-CN', onInterim } = {}) {
  if (!SR) return { promise: Promise.reject(new Error('unsupported')), stop() {} };
  const rec = new SR();
  rec.lang = lang;
  rec.interimResults = true;
  rec.maxAlternatives = 3;
  rec.continuous = false;
  let finalText = '';
  let alts = [];
  let failed = null;
  const promise = new Promise((resolve, reject) => {
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { finalText += r[0].transcript; alts = [...r].map((a) => a.transcript); }
        else interim += r[0].transcript;
      }
      onInterim?.(finalText + interim);
    };
    rec.onerror = (e) => { failed = e.error || 'error'; };
    rec.onend = () => (failed && failed !== 'no-speech' && !finalText ? reject(new Error(failed)) : resolve({ text: finalText, alternatives: alts }));
    try { rec.start(); } catch (err) { reject(err); }
  });
  return { promise, stop: () => { try { rec.stop(); } catch { /* already stopped */ } } };
}

export async function record({ maxMs = 8000 } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', ''].find((m) => !m || MediaRecorder.isTypeSupported?.(m));
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const promise = new Promise((resolve) => {
    mr.onstop = () => { stream.getTracks().forEach((t) => t.stop()); resolve(new Blob(chunks, { type: mr.mimeType || 'audio/webm' })); };
  });
  mr.start();
  const timer = setTimeout(() => mr.state !== 'inactive' && mr.stop(), maxMs);
  return { promise, stop: () => { clearTimeout(timer); if (mr.state !== 'inactive') mr.stop(); } };
}

// ── scoring (pure) ──────────────────────────────────────────────────────────
const DIGITS = '零一二三四五六七八九';
/** "18" → "十八", "2026" → "二零二六" (years/long numbers read digit by digit). */
export function digitsToHan(s) {
  return s.replace(/\d+/g, (num) => {
    const n = Number(num);
    if (num.length >= 4 || num.startsWith('0')) return [...num].map((d) => DIGITS[d]).join('');
    if (n < 10) return DIGITS[n];
    if (n < 20) return '十' + (n % 10 ? DIGITS[n % 10] : '');
    if (n < 100) return DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? DIGITS[n % 10] : '');
    const h = Math.floor(n / 100), rest = n % 100;
    return DIGITS[h] + '百' + (rest === 0 ? '' : rest < 10 ? '零' + DIGITS[rest] : (rest < 20 ? '一' : '') + digitsToHan(String(rest)));
  });
}

export const hanOnly = (s) => digitsToHan(s).replace(/[^㐀-鿿]/g, '');

/** Compare what you said with the target, character by character (longest common subsequence). */
export function scoreAttempt(target, heard) {
  const a = [...hanOnly(target)];
  const b = [...hanOnly(heard)];
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const ok = new Array(a.length).fill(false);
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { ok[i] = true; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const matched = ok.filter(Boolean).length;
  const extra = Math.max(0, b.length - matched);
  const score = a.length ? Math.max(0, Math.round((100 * matched) / a.length - (extra * 50) / a.length)) : 0;
  return { score, marks: a.map((ch, k) => ({ ch, ok: ok[k] })), heard: b.join('') };
}
