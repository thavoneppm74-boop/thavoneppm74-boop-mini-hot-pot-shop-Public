import {
  applySinkIdToTarget,
  loadAudioRoutingSettings,
  resolveEffectiveSinkId,
  subscribeAudioRoutingSettings,
} from './audioSettings';
import { buildAuthHeaders } from './firebaseAuth';
import { resolveVoiceHttpUrl } from './voiceEndpoint';

function resolvePreferredTarget(
  explicitSinkId?: string,
  explicitLabel?: string
): { id: string; label: string } {
  if (explicitSinkId !== undefined) {
    return { id: explicitSinkId, label: explicitLabel || '' };
  }
  const cfg = loadAudioRoutingSettings();
  return {
    id: cfg.assistantOutputDeviceId || '',
    label: cfg.assistantOutputDeviceLabel || '',
  };
}

interface RoutedAudioOutput {
  ctx: AudioContext;
  destination: AudioNode;
  sinkId: string;
  matchedLabel: string;
  method: 'audio-context' | 'media-bridge' | 'os-default';
  ok: boolean;
  error?: string;
  bridgeAudioEl?: HTMLAudioElement;
  cleanup: () => void;
}

export interface AudioTestResult {
  ok: boolean;
  method: string;
  label: string;
  error?: string;
}

/**
 * Creates an AudioContext at the OS native sample rate (never forcing 24kHz when routing to a specific
 * device, since Windows Realtek/USB/HDMI drivers frequently reject AudioContext.setSinkId at 24kHz),
 * AWAITS setSinkId before audio begins, and falls back to a MediaStreamDestination -> <audio> bridge
 * if AudioContext.setSinkId fails.
 */
async function createRoutedAudioOutput(
  explicitSinkId?: string,
  explicitLabel?: string
): Promise<RoutedAudioOutput> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }

  const pref = resolvePreferredTarget(explicitSinkId, explicitLabel);
  const resolved = await resolveEffectiveSinkId(pref.id, pref.label);
  const targetSink = resolved.sinkId;

  if (!targetSink) {
    return {
      ctx,
      destination: ctx.destination,
      sinkId: '',
      matchedLabel: resolved.matchedLabel,
      method: 'os-default',
      ok: true,
      cleanup: () => {
        ctx.close().catch(() => {});
      },
    };
  }

  // 1. Primary path: native AudioContext.setSinkId (awaited BEFORE playback starts)
  const ctxResult = await applySinkIdToTarget(ctx, targetSink);
  if (ctxResult.ok) {
    return {
      ctx,
      destination: ctx.destination,
      sinkId: targetSink,
      matchedLabel: resolved.matchedLabel,
      method: 'audio-context',
      ok: true,
      cleanup: () => {
        ctx.close().catch(() => {});
      },
    };
  }

  // 2. Fallback path: MediaStreamAudioDestinationNode -> hidden <audio> element with setSinkId
  try {
    if (
      typeof ctx.createMediaStreamDestination === 'function' &&
      typeof HTMLAudioElement !== 'undefined'
    ) {
      const mediaDest = ctx.createMediaStreamDestination();
      const audioEl = new Audio();
      audioEl.autoplay = true;
      audioEl.srcObject = mediaDest.stream;
      const elResult = await applySinkIdToTarget(audioEl, targetSink);
      if (elResult.ok) {
        await audioEl.play().catch(() => {});
        return {
          ctx,
          destination: mediaDest,
          sinkId: targetSink,
          matchedLabel: resolved.matchedLabel,
          method: 'media-bridge',
          ok: true,
          bridgeAudioEl: audioEl,
          cleanup: () => {
            try {
              audioEl.pause();
              audioEl.srcObject = null;
            } catch {
              // ignore
            }
            ctx.close().catch(() => {});
          },
        };
      }
      return {
        ctx,
        destination: ctx.destination,
        sinkId: '',
        matchedLabel: resolved.matchedLabel,
        method: 'os-default',
        ok: false,
        error: elResult.error || ctxResult.error,
        cleanup: () => {
          ctx.close().catch(() => {});
        },
      };
    }
  } catch (bridgeErr) {
    return {
      ctx,
      destination: ctx.destination,
      sinkId: '',
      matchedLabel: resolved.matchedLabel,
      method: 'os-default',
      ok: false,
      error: bridgeErr instanceof Error ? bridgeErr.message : ctxResult.error,
      cleanup: () => {
        ctx.close().catch(() => {});
      },
    };
  }

  return {
    ctx,
    destination: ctx.destination,
    sinkId: '',
    matchedLabel: resolved.matchedLabel,
    method: 'os-default',
    ok: false,
    error: ctxResult.error,
    cleanup: () => {
      ctx.close().catch(() => {});
    },
  };
}

export function formatLak(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} ₭`;
}

export function formatNumberWithCommas(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  const str = typeof raw === 'number' ? String(Math.max(0, Math.round(raw))) : String(raw);
  const digits = str.replace(/[^\d]/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function parseNumberInput(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  const digits = String(raw || '').replace(/[^\d]/g, '');
  return digits ? Math.max(0, Math.round(Number(digits) || 0)) : 0;
}

export async function playPaymentChime(
  explicitSinkId?: string,
  explicitLabel?: string
): Promise<AudioTestResult> {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return { ok: false, method: 'none', label: '', error: 'Browser ບໍ່ຮອງຮັບ Web Audio' };
    }
    const out = await createRoutedAudioOutput(explicitSinkId, explicitLabel);
    const { ctx, destination } = out;
    const notes = [587.33, 880, 1174.66]; // D5 -> A5 -> D6 bright cash register chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.09);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.09 + 0.42);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(ctx.currentTime + idx * 0.09);
      osc.stop(ctx.currentTime + idx * 0.09 + 0.45);
    });
    setTimeout(() => {
      out.cleanup();
    }, 1100);
    return {
      ok: out.ok,
      method: out.method,
      label: out.matchedLabel,
      error: out.error,
    };
  } catch (err) {
    return {
      ok: false,
      method: 'error',
      label: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Downsamples arbitrary Float32 mic samples (e.g. 48kHz/44.1kHz) to 16kHz Float32 */
export function downsampleFloat32To16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000) return input;
  const ratio = inputSampleRate / 16000;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    output[i] = count > 0 ? sum / count : input[Math.min(start, input.length - 1)] || 0;
  }
  return output;
}

/** Converts 16kHz Float32 PCM samples to base64 little-endian Int16 PCM */
export function float32ToInt16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Encodes 16kHz Float32 samples into a clean mono 16kHz WAV base64 string (for pre-roll wake clips) */
export function encodeFloat32AsWavBase64(samples: Float32Array, sampleRate = 16000): string {
  const pcmByteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + pcmByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + pcmByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, pcmByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Gapless 24kHz PCM player for Gemini Live API audio output with instant interruption support
 * and live HDMI/USB speaker re-routing via setSinkId (+ <audio> bridge fallback).
 */
export class LivePcmPlayer {
  private output: RoutedAudioOutput | null = null;
  private initPromise: Promise<RoutedAudioOutput> | null = null;
  private pendingChunks: string[] = [];
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private safetyEndTimer: number | null = null;
  private unsubscribeSink: (() => void) | null = null;
  private onDeviceChangeBound: (() => void) | null = null;
  private disposed = false;
  public onPlayingChange?: (playing: boolean) => void;

  constructor() {
    if (typeof window !== 'undefined') {
      this.unsubscribeSink = subscribeAudioRoutingSettings(() => {
        void this.rerouteOutput();
      });
      if (navigator.mediaDevices?.addEventListener) {
        this.onDeviceChangeBound = () => {
          void this.rerouteOutput();
        };
        navigator.mediaDevices.addEventListener('devicechange', this.onDeviceChangeBound);
      }
    }
  }

  private async rerouteOutput(): Promise<void> {
    if (this.disposed || !this.output) return;
    const currentOut = this.output;
    const cfg = loadAudioRoutingSettings();
    const resolved = await resolveEffectiveSinkId(
      cfg.assistantOutputDeviceId,
      cfg.assistantOutputDeviceLabel
    );
    if (this.disposed || this.output !== currentOut) return;
    if (resolved.sinkId === currentOut.sinkId) return;

    // Try live retargeting first
    if (currentOut.method === 'media-bridge' && currentOut.bridgeAudioEl) {
      const res = await applySinkIdToTarget(currentOut.bridgeAudioEl, resolved.sinkId);
      if (res.ok) {
        currentOut.sinkId = resolved.sinkId;
        currentOut.matchedLabel = resolved.matchedLabel;
        return;
      }
    } else if (currentOut.method === 'audio-context') {
      const res = await applySinkIdToTarget(currentOut.ctx, resolved.sinkId);
      if (res.ok) {
        currentOut.sinkId = resolved.sinkId;
        currentOut.matchedLabel = resolved.matchedLabel;
        return;
      }
    }

    // If live switch failed (e.g. switching between OS default and explicit device or needing bridge),
    // rebuild output cleanly on next chunk.
    this.teardownOutput();
    if (this.pendingChunks.length === 0) {
      void this.ensureOutput();
    }
  }

  private teardownOutput() {
    this.clearSafetyTimer();
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.output) {
      this.output.cleanup();
      this.output = null;
    }
    this.initPromise = null;
    this.nextStartTime = 0;
  }

  private clearSafetyTimer() {
    if (this.safetyEndTimer !== null) {
      window.clearTimeout(this.safetyEndTimer);
      this.safetyEndTimer = null;
    }
  }

  private scheduleSafetyEnd() {
    this.clearSafetyTimer();
    const ctx = this.output?.ctx;
    const remainingMs =
      ctx && ctx.state !== 'closed'
        ? Math.max(400, (this.nextStartTime - ctx.currentTime) * 1000)
        : 1500;
    const waitMs = Math.min(18000, remainingMs + 1000);
    this.safetyEndTimer = window.setTimeout(() => {
      this.safetyEndTimer = null;
      if (this.activeSources.size > 0) {
        for (const src of this.activeSources) {
          try {
            src.disconnect();
          } catch {
            // ignore
          }
        }
        this.activeSources.clear();
        if (this.output?.ctx && this.output.ctx.state !== 'closed') {
          this.nextStartTime = this.output.ctx.currentTime;
        }
        this.onPlayingChange?.(false);
      }
    }, waitMs);
  }

  private async ensureOutput(): Promise<RoutedAudioOutput> {
    if (this.output && this.output.ctx.state !== 'closed') {
      if (this.output.ctx.state === 'suspended') {
        await this.output.ctx.resume().catch(() => {});
      }
      if (this.output.bridgeAudioEl?.paused) {
        await this.output.bridgeAudioEl.play().catch(() => {});
      }
      return this.output;
    }
    if (!this.initPromise) {
      this.initPromise = createRoutedAudioOutput().then((out) => {
        if (this.disposed) {
          out.cleanup();
          return out;
        }
        this.output = out;
        this.nextStartTime = out.ctx.currentTime;
        this.flushPendingChunks();
        return out;
      });
    }
    return this.initPromise;
  }

  private flushPendingChunks() {
    if (!this.output || this.output.ctx.state === 'closed' || this.disposed) return;
    const queued = this.pendingChunks.splice(0, this.pendingChunks.length);
    for (const chunk of queued) {
      this.scheduleChunkOnOutput(this.output, chunk);
    }
  }

  private scheduleChunkOnOutput(out: RoutedAudioOutput, base64Pcm: string) {
    try {
      const { ctx, destination } = out;
      if (ctx.state === 'closed') return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const binary = atob(base64Pcm);
      const len = binary.length;
      if (len < 2) return;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
      }

      const sampleCount = Math.floor(bytes.length / 2);
      const floatSamples = new Float32Array(sampleCount);
      const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
      for (let i = 0; i < sampleCount; i++) {
        floatSamples[i] = view.getInt16(i * 2, true) / 32768;
      }

      // Create 24kHz buffer — Web Audio resamples automatically to the native output rate!
      const audioBuf = ctx.createBuffer(1, sampleCount, 24000);
      audioBuf.copyToChannel(floatSamples, 0);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(destination);

      const now = ctx.currentTime;
      if (this.nextStartTime < now + 0.015) {
        this.nextStartTime = now + 0.015;
      }
      const startAt = this.nextStartTime;
      this.nextStartTime = startAt + audioBuf.duration;

      if (this.activeSources.size === 0) {
        this.onPlayingChange?.(true);
      }
      this.activeSources.add(src);
      this.scheduleSafetyEnd();
      src.onended = () => {
        this.activeSources.delete(src);
        if (this.activeSources.size === 0) {
          this.clearSafetyTimer();
          this.onPlayingChange?.(false);
        }
      };
      src.start(startAt);
    } catch {
      // ignore malformed chunk
    }
  }

  async resume(): Promise<void> {
    if (this.disposed) return;
    try {
      await this.ensureOutput();
    } catch {
      // ignore resume errors
    }
  }

  enqueueBase64Pcm(base64Pcm: string) {
    if (this.disposed) return;
    if (!this.output || this.output.ctx.state === 'closed') {
      // Buffer until routed sinkId is awaited & locked so first syllable never leaks to HDMI
      if (this.pendingChunks.length < 200) {
        this.pendingChunks.push(base64Pcm);
      }
      void this.ensureOutput();
      return;
    }
    this.scheduleChunkOnOutput(this.output, base64Pcm);
  }

  interrupt() {
    this.pendingChunks.length = 0;
    this.clearSafetyTimer();
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.output?.ctx && this.output.ctx.state !== 'closed') {
      this.nextStartTime = this.output.ctx.currentTime;
    }
    this.onPlayingChange?.(false);
  }

  dispose() {
    this.disposed = true;
    this.interrupt();
    if (this.unsubscribeSink) {
      this.unsubscribeSink();
      this.unsubscribeSink = null;
    }
    if (this.onDeviceChangeBound && typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', this.onDeviceChangeBound);
      this.onDeviceChangeBound = null;
    }
    this.teardownOutput();
  }
}

function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => {
    window.clearTimeout(timer);
  });
}

async function playAudioElementSafe(
  audio: HTMLAudioElement,
  maxWaitMs = 15000,
  explicitSinkId?: string,
  explicitLabel?: string
): Promise<void> {
  const pref = resolvePreferredTarget(explicitSinkId, explicitLabel);
  if (pref.id) {
    const resolved = await resolveEffectiveSinkId(pref.id, pref.label);
    if (resolved.sinkId) {
      await applySinkIdToTarget(audio, resolved.sinkId);
    }
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, maxWaitMs);
    audio.onended = finish;
    audio.onerror = finish;
    audio.play().catch(finish);
  });
}

export async function playStreamingTts(
  text: string,
  lang = 'lo-LA',
  explicitSinkId?: string,
  explicitLabel?: string
): Promise<void> {
  if (!text.trim()) return;
  try {
    let headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
    let res = await fetchWithTimeout(
      resolveVoiceHttpUrl('/api/voice/tts-stream'),
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, lang }),
      },
      10000
    );
    if (res.status === 401) {
      headers = await buildAuthHeaders({ 'Content-Type': 'application/json' }, true);
      if (headers.Authorization) {
        res = await fetchWithTimeout(
          resolveVoiceHttpUrl('/api/voice/tts-stream'),
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ text, lang }),
          },
          10000
        );
      }
    }
    const fallbackHint = res.headers.get('X-TTS-Fallback');
    if (res.status === 204 || fallbackHint === 'browser') {
      await playBase64Audio(undefined, undefined, text, lang, explicitSinkId, explicitLabel);
      return;
    }
    if (fallbackHint === 'cache') {
      const cachedRes = await fetchWithTimeout(
        resolveVoiceHttpUrl('/api/voice/tts'),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ text, lang }),
        },
        8000
      );
      if (cachedRes.ok) {
        const data = (await cachedRes.json()) as { audioBase64?: string | null; audioMimeType?: string };
        await playBase64Audio(
          data.audioBase64 || undefined,
          data.audioMimeType,
          text,
          lang,
          explicitSinkId,
          explicitLabel
        );
        return;
      }
      await playBase64Audio(undefined, undefined, text, lang, explicitSinkId, explicitLabel);
      return;
    }
    if (!res.ok || !res.body) {
      await playBase64Audio(undefined, undefined, text, lang, explicitSinkId, explicitLabel);
      return;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('audio/mpeg') || contentType.includes('audio/wav')) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      try {
        const audio = new Audio(url);
        await playAudioElementSafe(
          audio,
          Math.min(20000, Math.max(4000, text.length * 220)),
          explicitSinkId,
          explicitLabel
        );
      } finally {
        URL.revokeObjectURL(url);
      }
      return;
    }

    // AWAIT routed sinkId BEFORE reading/playing PCM chunks so nothing leaks to HDMI!
    const out = await createRoutedAudioOutput(explicitSinkId, explicitLabel);
    const { ctx, destination } = out;
    const reader = res.body.getReader();

    let nextStartTime = ctx.currentTime + 0.04;
    let leftoverByte: number | null = null;
    let lastEndTime = nextStartTime;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;

      let bytes = value;
      if (leftoverByte !== null) {
        const merged = new Uint8Array(bytes.length + 1);
        merged[0] = leftoverByte;
        merged.set(bytes, 1);
        bytes = merged;
        leftoverByte = null;
      }
      if (bytes.length % 2 === 1) {
        leftoverByte = bytes[bytes.length - 1];
        bytes = bytes.slice(0, bytes.length - 1);
      }
      if (bytes.length < 2) continue;

      const sampleCount = bytes.length / 2;
      const floatSamples = new Float32Array(sampleCount);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < sampleCount; i++) {
        floatSamples[i] = view.getInt16(i * 2, true) / 32768;
      }

      const audioBuf = ctx.createBuffer(1, sampleCount, 24000);
      audioBuf.copyToChannel(floatSamples, 0);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(destination);

      const startAt = Math.max(ctx.currentTime + 0.01, nextStartTime);
      src.start(startAt);
      nextStartTime = startAt + audioBuf.duration;
      lastEndTime = nextStartTime;
    }

    const remainingMs = Math.min(18000, Math.max(0, (lastEndTime - ctx.currentTime) * 1000 + 80));
    await new Promise<void>((resolve) => setTimeout(resolve, remainingMs));
    out.cleanup();
  } catch {
    await playBase64Audio(undefined, undefined, text, lang, explicitSinkId, explicitLabel);
  }
}

export async function playBase64Audio(
  base64?: string,
  mimeType = 'audio/wav',
  fallbackText?: string,
  lang = 'lo-LA',
  explicitSinkId?: string,
  explicitLabel?: string
) {
  if (base64) {
    if (mimeType.toLowerCase().includes('audio/pcm')) {
      try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const sampleCount = Math.floor(bytes.length / 2);
        if (sampleCount > 0) {
          const out = await createRoutedAudioOutput(explicitSinkId, explicitLabel);
          const { ctx, destination } = out;
          const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
          const floatSamples = new Float32Array(sampleCount);
          for (let i = 0; i < sampleCount; i++) {
            floatSamples[i] = view.getInt16(i * 2, true) / 32768;
          }
          const audioBuf = ctx.createBuffer(1, sampleCount, 24000);
          audioBuf.copyToChannel(floatSamples, 0);
          const src = ctx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(destination);
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              resolve();
            };
            const timer = window.setTimeout(
              finish,
              Math.min(20000, Math.max(2500, audioBuf.duration * 1000 + 800))
            );
            src.onended = finish;
            src.start();
          });
          out.cleanup();
          return;
        }
      } catch {
        // Fallback to browser synthesis
      }
    } else {
      try {
        const audio = new Audio(`data:${mimeType};base64,${base64}`);
        await playAudioElementSafe(audio, 18000, explicitSinkId, explicitLabel);
        return;
      } catch {
        // Fallback to browser synthesis
      }
    }
  }
  if (fallbackText && 'speechSynthesis' in window) {
    const pref = resolvePreferredTarget(explicitSinkId, explicitLabel);
    if (pref.id) {
      // Browser speechSynthesis cannot target a specific sinkId; it always plays via OS default.
      console.warn(
        '[audio] Falling back to window.speechSynthesis, which uses the OS default speaker and ignores setSinkId.'
      );
    }
    try {
      window.speechSynthesis.cancel();
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve();
        };
        const maxWaitMs = Math.min(12000, Math.max(2200, fallbackText.length * 140));
        const timer = window.setTimeout(() => {
          try {
            window.speechSynthesis.cancel();
          } catch {
            // ignore
          }
          finish();
        }, maxWaitMs);

        const utter = new SpeechSynthesisUtterance(fallbackText);
        utter.lang = lang || 'lo-LA';
        const voices = window.speechSynthesis.getVoices?.() || [];
        const langPrefix = utter.lang.toLowerCase().split('-')[0];
        const exactMatch = voices.find((v) => v.lang.toLowerCase() === utter.lang.toLowerCase());
        const prefixMatch = voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
        if (exactMatch) utter.voice = exactMatch;
        else if (prefixMatch) utter.voice = prefixMatch;
        utter.rate = 1.0;
        utter.onend = finish;
        utter.onerror = finish;
        window.speechSynthesis.speak(utter);
      });
    } catch {
      // Ignore synthesis failure
    }
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function fileToDataUrl(file: File): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      resolve({
        dataUrl,
        base64,
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
