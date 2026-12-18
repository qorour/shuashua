// Pitch (tone) tracking for the speaking panel — runs fully on-device. Pure functions so they
// can be unit-tested with synthetic audio.

/** Fundamental frequency of one frame via normalized autocorrelation. 0 = unvoiced/silence. */
export function detectPitch(frame, sampleRate, { min = 70, max = 450 } = {}) {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += frame[i] * frame[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.01) return 0;
  const minLag = Math.floor(sampleRate / max);
  const maxLag = Math.min(n - 1, Math.ceil(sampleRate / min));
  let best = -1, bestLag = 0;
  const corr = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1 && lag < n; lag++) {
    let sum = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < n - lag; i++) { sum += frame[i] * frame[i + lag]; e1 += frame[i] * frame[i]; e2 += frame[i + lag] * frame[i + lag]; }
    corr[lag] = sum / Math.sqrt(e1 * e2 || 1);
  }
  // first strong peak (avoids octave errors from later, equally strong peaks)
  for (let lag = minLag + 1; lag <= maxLag; lag++) {
    if (corr[lag] > 0.6 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      if (corr[lag] > best) { best = corr[lag]; bestLag = lag; }
      if (best > 0.85) break;
    }
  }
  if (!bestLag) return 0;
  const y0 = corr[bestLag - 1], y1 = corr[bestLag], y2 = corr[bestLag + 1];
  const shift = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
  return sampleRate / (bestLag + (Number.isFinite(shift) ? shift : 0));
}

/** [{t, f0}] every `hop` seconds. */
export function pitchTrack(samples, sampleRate, { hop = 0.01, win = 0.04 } = {}) {
  const w = Math.floor(win * sampleRate);
  const step = Math.floor(hop * sampleRate);
  const out = [];
  for (let start = 0; start + w <= samples.length; start += step) {
    out.push({ t: start / sampleRate, f0: detectPitch(samples.subarray(start, start + w), sampleRate) });
  }
  // light median smoothing to remove single-frame jumps
  return out.map((p, i) => {
    if (!p.f0) return p;
    const nb = out.slice(Math.max(0, i - 2), i + 3).map((x) => x.f0).filter(Boolean).sort((a, b) => a - b);
    return { t: p.t, f0: nb[Math.floor(nb.length / 2)] };
  });
}

/** Voiced frames → semitones relative to the speaker's median (so voices of any range compare). */
export function toSemitones(track) {
  const voiced = track.filter((p) => p.f0);
  if (!voiced.length) return [];
  const sorted = voiced.map((p) => p.f0).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const t0 = voiced[0].t, t1 = voiced.at(-1).t || 1;
  return voiced.map((p) => ({ x: (p.t - t0) / (t1 - t0 || 1), y: 12 * Math.log2(p.f0 / median) }));
}

/** Textbook tone shapes (Chao numerals 1–5 → semitones, roughly ±6 around mid voice). */
const CHAO = { 1: [5, 5], 2: [3, 5], 3: [2, 1, 1, 4], 4: [5, 1], 5: [3, 3] };
export function referenceContour(tones) {
  const pts = [];
  tones.forEach((tone, i) => {
    const shape = CHAO[tone] || CHAO[5];
    shape.forEach((v, k) => pts.push({ x: (i + k / (shape.length - 1 || 1) * 0.85 + 0.075) / tones.length, y: (v - 3) * 3 }));
  });
  return pts;
}
