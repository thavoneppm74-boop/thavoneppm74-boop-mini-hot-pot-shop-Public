export type VoiceprintSensitivity = 'relaxed' | 'balanced' | 'strict';

export interface OwnerVoiceprint {
  version: 1;
  enrolledAt: string;
  sampleCount: number;
  meanLogBands: number[];
  medianF0Hz: number;
  meanCentroidHz: number;
  meanZcr: number;
}

export interface VoiceFilterConfig {
  quotaSaverMode: boolean;
  ownerFilterEnabled: boolean;
  sensitivity: VoiceprintSensitivity;
}

export interface SpeechFrameAnalysis {
  rms: number;
  zcr: number;
  harmonicity: number;
  f0Hz: number;
  isSpeech: boolean;
  isTransientNoise: boolean;
}

export interface VoiceprintMatchResult {
  matched: boolean;
  score: number;
  spectralSim: number;
  pitchSim: number;
  reason: 'ok' | 'spectral_mismatch' | 'pitch_mismatch' | 'insufficient_speech';
}

const FILTER_CONFIG_KEY = 'mini_hot_pot_voice_filter_config_v1';
const VOICEPRINT_KEY = 'mini_hot_pot_owner_voiceprint_v1';

const SAMPLE_RATE = 16000;
const FFT_SIZE = 512;
const HOP_SIZE = 256;
const NUM_BANDS = 16;
const MIN_FREQ_HZ = 180;
const MAX_FREQ_HZ = 3600;
const MIN_F0_HZ = 75;
const MAX_F0_HZ = 340;

const DEFAULT_CONFIG: VoiceFilterConfig = {
  quotaSaverMode: false,
  ownerFilterEnabled: false,
  sensitivity: 'balanced',
};

const SENSITIVITY_THRESHOLD: Record<VoiceprintSensitivity, number> = {
  relaxed: 0.58,
  balanced: 0.68,
  strict: 0.77,
};

export function loadVoiceFilterConfig(): VoiceFilterConfig {
  try {
    const raw = window.localStorage.getItem(FILTER_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<VoiceFilterConfig>;
    return {
      quotaSaverMode:
        typeof parsed.quotaSaverMode === 'boolean'
          ? parsed.quotaSaverMode
          : DEFAULT_CONFIG.quotaSaverMode,
      ownerFilterEnabled:
        typeof parsed.ownerFilterEnabled === 'boolean'
          ? parsed.ownerFilterEnabled
          : DEFAULT_CONFIG.ownerFilterEnabled,
      sensitivity:
        parsed.sensitivity === 'relaxed' ||
        parsed.sensitivity === 'balanced' ||
        parsed.sensitivity === 'strict'
          ? parsed.sensitivity
          : DEFAULT_CONFIG.sensitivity,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveVoiceFilterConfig(cfg: VoiceFilterConfig): void {
  try {
    window.localStorage.setItem(FILTER_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export function loadOwnerVoiceprint(): OwnerVoiceprint | null {
  try {
    const raw = window.localStorage.getItem(VOICEPRINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OwnerVoiceprint>;
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.meanLogBands) ||
      parsed.meanLogBands.length !== NUM_BANDS ||
      typeof parsed.medianF0Hz !== 'number'
    ) {
      return null;
    }
    return parsed as OwnerVoiceprint;
  } catch {
    return null;
  }
}

export function saveOwnerVoiceprint(vp: OwnerVoiceprint): void {
  try {
    window.localStorage.setItem(VOICEPRINT_KEY, JSON.stringify(vp));
  } catch {
    // ignore
  }
}

export function clearOwnerVoiceprint(): void {
  try {
    window.localStorage.removeItem(VOICEPRINT_KEY);
  } catch {
    // ignore
  }
}

// Precomputed Hamming window & log-spaced band bin ranges for fast 512-pt FFT
const HAMMING = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HAMMING[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
}

const BAND_EDGES_BIN: number[] = (() => {
  const minLog = Math.log(MIN_FREQ_HZ);
  const maxLog = Math.log(MAX_FREQ_HZ);
  const edges: number[] = [];
  for (let b = 0; b <= NUM_BANDS; b++) {
    const f = Math.exp(minLog + ((maxLog - minLog) * b) / NUM_BANDS);
    const bin = Math.max(1, Math.min(FFT_SIZE / 2 - 1, Math.round((f * FFT_SIZE) / SAMPLE_RATE)));
    edges.push(bin);
  }
  return edges;
})();

/** Iterative radix-2 Cooley-Tukey FFT (in-place) */
function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angle = (-2 * Math.PI) / size;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tRe = wRe * re[oddIdx] - wIm * im[oddIdx];
        const tIm = wRe * im[oddIdx] + wIm * re[oddIdx];
        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

/** Normalized autocorrelation pitch estimator over 75–340 Hz */
function estimatePitchAutocorr(
  frame: Float32Array,
  offset: number,
  len: number
): { harmonicity: number; f0Hz: number } {
  const minLag = Math.floor(SAMPLE_RATE / MAX_F0_HZ); // ~47
  const maxLag = Math.min(len - 8, Math.floor(SAMPLE_RATE / MIN_F0_HZ)); // ~213
  if (maxLag <= minLag) return { harmonicity: 0, f0Hz: 0 };

  let zeroLagEnergy = 0;
  for (let i = 0; i < len; i++) {
    const v = frame[offset + i];
    zeroLagEnergy += v * v;
  }
  if (zeroLagEnergy < 1e-6) return { harmonicity: 0, f0Hz: 0 };

  let bestCorr = -1;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let sum = 0;
    let e2 = 0;
    const limit = len - lag;
    for (let i = 0; i < limit; i++) {
      const a = frame[offset + i];
      const b = frame[offset + i + lag];
      sum += a * b;
      e2 += b * b;
    }
    const denom = Math.sqrt(zeroLagEnergy * Math.max(e2, 1e-8));
    const norm = sum / denom;
    if (norm > bestCorr) {
      bestCorr = norm;
      bestLag = lag;
    }
  }

  // Fine +/-1 refinement around bestLag
  if (bestLag > minLag && bestLag < maxLag) {
    for (const lag of [bestLag - 1, bestLag + 1]) {
      let sum = 0;
      let e2 = 0;
      const limit = len - lag;
      for (let i = 0; i < limit; i++) {
        const a = frame[offset + i];
        const b = frame[offset + i + lag];
        sum += a * b;
        e2 += b * b;
      }
      const norm = sum / Math.sqrt(zeroLagEnergy * Math.max(e2, 1e-8));
      if (norm > bestCorr) {
        bestCorr = norm;
        bestLag = lag;
      }
    }
  }

  return {
    harmonicity: Math.max(0, Math.min(1, bestCorr)),
    f0Hz: bestLag > 0 ? SAMPLE_RATE / bestLag : 0,
  };
}

/**
 * Real-time human speech vs background noise (cars, music bass, knocking, clatter) detector.
 * Runs locally on 16kHz PCM audio with zero API cost.
 */
export function analyzeSpeechFrame(
  samples16k: Float32Array,
  noiseFloor: number
): SpeechFrameAnalysis {
  const n = samples16k.length;
  if (n < 256) {
    return {
      rms: 0,
      zcr: 0,
      harmonicity: 0,
      f0Hz: 0,
      isSpeech: false,
      isTransientNoise: false,
    };
  }

  let sumSq = 0;
  let peak = 0;
  let zeroCross = 0;
  for (let i = 0; i < n; i++) {
    const v = samples16k[i];
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
    if (i > 0 && ((samples16k[i - 1] >= 0 && v < 0) || (samples16k[i - 1] < 0 && v >= 0))) {
      zeroCross++;
    }
  }
  const rms = Math.sqrt(sumSq / n);
  const zcr = zeroCross / (n - 1);
  const crestFactor = rms > 1e-6 ? peak / rms : 0;

  // Threshold slightly above ambient noise floor so steady street hum/music doesn't trip while soft Lao speech passes cleanly
  const minSpeechRms = Math.max(0.011, noiseFloor * 1.55);
  if (rms < minSpeechRms) {
    return {
      rms,
      zcr,
      harmonicity: 0,
      f0Hz: 0,
      isSpeech: false,
      isTransientNoise: false,
    };
  }

  // Impulsive knocks/bangs have very high crest factor and low harmonicity
  const pitchWin = Math.min(512, n);
  const pitchStart = Math.max(0, Math.floor((n - pitchWin) / 2));
  const { harmonicity, f0Hz } = estimatePitchAutocorr(samples16k, pitchStart, pitchWin);

  const isTransientNoise = crestFactor > 7.5 && harmonicity < 0.25;
  // Unvoiced consonants can have higher ZCR briefly, so allow speech when strongly periodic OR clear speech energy
  const voicePitchValid = f0Hz >= MIN_F0_HZ && f0Hz <= MAX_F0_HZ;
  const isVoicedHuman = voicePitchValid && harmonicity >= 0.24 && zcr >= 0.01 && zcr <= 0.34;
  const isStrongSpeech =
    voicePitchValid && harmonicity >= 0.2 && zcr >= 0.02 && zcr <= 0.38 && crestFactor < 6.8;
  const isClearLoudSpeech =
    rms >= Math.max(0.032, noiseFloor * 2.5) && crestFactor < 6.0 && zcr >= 0.015 && zcr <= 0.42;

  return {
    rms,
    zcr,
    harmonicity,
    f0Hz,
    isSpeech: !isTransientNoise && (isVoicedHuman || isStrongSpeech || isClearLoudSpeech),
    isTransientNoise,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-8) return 0;
  return dot / denom;
}

/**
 * Extracts a compact volume-independent local voiceprint from 16kHz PCM audio.
 * Returns null if there are not enough voiced human speech frames.
 */
export function extractVoiceprint(
  samples16k: Float32Array,
  minVoicedFrames = 6
): OwnerVoiceprint | null {
  if (samples16k.length < FFT_SIZE * 2) return null;

  // Estimate adaptive noise floor across frames
  const frameEnergies: number[] = [];
  for (let start = 0; start + FFT_SIZE <= samples16k.length; start += HOP_SIZE) {
    let e = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const v = samples16k[start + i];
      e += v * v;
    }
    frameEnergies.push(Math.sqrt(e / FFT_SIZE));
  }
  if (frameEnergies.length < 4) return null;
  const sortedE = [...frameEnergies].sort((a, b) => a - b);
  const p20 = sortedE[Math.floor(sortedE.length * 0.2)] || 0.005;
  const p90 = sortedE[Math.floor(sortedE.length * 0.9)] || 0.05;
  const energyFloor = Math.max(0.014, p20 * 1.8, p90 * 0.22);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);

  const bandSum = new Array<number>(NUM_BANDS).fill(0);
  const f0Values: number[] = [];
  const centroids: number[] = [];
  const zcrs: number[] = [];
  let voicedCount = 0;

  let frameIdx = 0;
  for (let start = 0; start + FFT_SIZE <= samples16k.length; start += HOP_SIZE) {
    const frmRms = frameEnergies[frameIdx++];
    if (frmRms < energyFloor) continue;

    let zc = 0;
    for (let i = 1; i < FFT_SIZE; i++) {
      const prev = samples16k[start + i - 1];
      const cur = samples16k[start + i];
      if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) zc++;
    }
    const zcr = zc / (FFT_SIZE - 1);
    if (zcr < 0.01 || zcr > 0.32) continue;

    const { harmonicity, f0Hz } = estimatePitchAutocorr(samples16k, start, FFT_SIZE);
    if (harmonicity < 0.32 || f0Hz < MIN_F0_HZ || f0Hz > MAX_F0_HZ) continue;

    // Windowed FFT for spectral timbre
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = samples16k[start + i] * HAMMING[i];
      im[i] = 0;
    }
    fftInPlace(re, im);

    const frameLogBands = new Array<number>(NUM_BANDS).fill(0);
    let bandMean = 0;
    let magSum = 0;
    let weightedFreqSum = 0;

    for (let k = 1; k < FFT_SIZE / 2; k++) {
      const freq = (k * SAMPLE_RATE) / FFT_SIZE;
      if (freq < MIN_FREQ_HZ || freq > MAX_FREQ_HZ) continue;
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      magSum += mag;
      weightedFreqSum += mag * freq;
    }

    for (let b = 0; b < NUM_BANDS; b++) {
      const bStart = BAND_EDGES_BIN[b];
      const bEnd = Math.max(bStart + 1, BAND_EDGES_BIN[b + 1]);
      let bPower = 0;
      for (let k = bStart; k < bEnd && k < FFT_SIZE / 2; k++) {
        bPower += re[k] * re[k] + im[k] * im[k];
      }
      const logE = Math.log(bPower / Math.max(1, bEnd - bStart) + 1e-8);
      frameLogBands[b] = logE;
      bandMean += logE;
    }

    // Mean-center each frame for gain/volume/distance invariance
    bandMean /= NUM_BANDS;
    let sqNorm = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const centered = frameLogBands[b] - bandMean;
      frameLogBands[b] = centered;
      sqNorm += centered * centered;
    }
    const norm = Math.sqrt(sqNorm) || 1;
    for (let b = 0; b < NUM_BANDS; b++) {
      bandSum[b] += frameLogBands[b] / norm;
    }

    f0Values.push(f0Hz);
    if (magSum > 1e-6) centroids.push(weightedFreqSum / magSum);
    zcrs.push(zcr);
    voicedCount++;
  }

  if (voicedCount < minVoicedFrames) return null;

  const meanLogBands = bandSum.map((s) => s / voicedCount);
  const normFinal = Math.sqrt(meanLogBands.reduce((s, v) => s + v * v, 0)) || 1;

  return {
    version: 1,
    enrolledAt: new Date().toISOString(),
    sampleCount: voicedCount,
    meanLogBands: meanLogBands.map((v) => Number((v / normFinal).toFixed(5))),
    medianF0Hz: Number(median(f0Values).toFixed(1)),
    meanCentroidHz: Number(
      (centroids.reduce((s, v) => s + v, 0) / Math.max(1, centroids.length)).toFixed(1)
    ),
    meanZcr: Number((zcrs.reduce((s, v) => s + v, 0) / Math.max(1, zcrs.length)).toFixed(4)),
  };
}

/**
 * Matches a candidate speech segment against the enrolled owner voiceprint.
 */
export function matchOwnerVoiceprint(
  candidateSamples16k: Float32Array,
  enrolled: OwnerVoiceprint,
  sensitivity: VoiceprintSensitivity = 'balanced'
): VoiceprintMatchResult {
  const candidate = extractVoiceprint(candidateSamples16k, 4);
  if (!candidate) {
    return {
      matched: false,
      score: 0,
      spectralSim: 0,
      pitchSim: 0,
      reason: 'insufficient_speech',
    };
  }

  const rawCos = cosineSimilarity(candidate.meanLogBands, enrolled.meanLogBands);
  const spectralSim = Math.max(0, Math.min(1, rawCos));

  // Pitch similarity in semitones (log2 ratio); human speaking pitch shifts naturally ±2–3 semitones
  const semitoneDiff =
    enrolled.medianF0Hz > 0 && candidate.medianF0Hz > 0
      ? Math.abs(12 * Math.log2(candidate.medianF0Hz / enrolled.medianF0Hz))
      : 6;
  const pitchSim = Math.max(0, Math.min(1, 1 - Math.max(0, semitoneDiff - 1.5) / 8.5));

  // Slight bonus from centroid closeness (vocal brightness)
  const centroidRatio =
    enrolled.meanCentroidHz > 0 && candidate.meanCentroidHz > 0
      ? Math.abs(Math.log2(candidate.meanCentroidHz / enrolled.meanCentroidHz))
      : 0.5;
  const centroidSim = Math.max(0, Math.min(1, 1 - centroidRatio / 1.2));

  const score = 0.56 * spectralSim + 0.34 * pitchSim + 0.1 * centroidSim;
  const threshold = SENSITIVITY_THRESHOLD[sensitivity];

  if (score >= threshold && spectralSim >= 0.42 && pitchSim >= 0.25) {
    return { matched: true, score, spectralSim, pitchSim, reason: 'ok' };
  }
  return {
    matched: false,
    score,
    spectralSim,
    pitchSim,
    reason: spectralSim < 0.48 ? 'spectral_mismatch' : 'pitch_mismatch',
  };
}
