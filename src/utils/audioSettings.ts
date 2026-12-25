export const AUTO_LAPTOP_SINK = 'auto-laptop';

export interface AudioRoutingSettings {
  /** Audio output deviceId for the main laptop POS & voice assistant ('' = OS default, 'auto-laptop' = prefer built-in speaker over HDMI/USB) */
  assistantOutputDeviceId: string;
  /** Saved human-readable label for fallback matching when Chromium reassigns deviceIds on HDMI reconnect */
  assistantOutputDeviceLabel: string;
  /** Announce incoming bank transfers on the main laptop */
  laptopTransferVoiceEnabled: boolean;
  /** Enable voice announcements on Screen 1 (Customer Bill) */
  customerScreenAudioEnabled: boolean;
  /** Audio output deviceId for Screen 1 ('' = OS default) */
  customerScreenOutputDeviceId: string;
  /** Saved human-readable label for Screen 1 output */
  customerScreenOutputDeviceLabel: string;
  /** Enable voice & chime alerts on Screen 2 (Transfer Monitor) */
  transferScreenAudioEnabled: boolean;
  /** Audio output deviceId for Screen 2 ('' = OS default) */
  transferScreenOutputDeviceId: string;
  /** Saved human-readable label for Screen 2 output */
  transferScreenOutputDeviceLabel: string;
}

export interface AudioOutputDeviceOption {
  deviceId: string;
  label: string;
  rawLabel: string;
  isExternalDisplay: boolean;
  isLaptopSpeaker: boolean;
}

export interface SinkApplyResult {
  ok: boolean;
  sinkId: string;
  error?: string;
}

const STORAGE_KEY = 'mhp_audio_routing_v1';
const CHANNEL_NAME = 'mhp_audio_routing';
const LOCAL_EVENT_NAME = 'mhp:audio-routing-changed';

export const DEFAULT_AUDIO_ROUTING_SETTINGS: AudioRoutingSettings = {
  assistantOutputDeviceId: AUTO_LAPTOP_SINK,
  assistantOutputDeviceLabel: '',
  laptopTransferVoiceEnabled: true,
  customerScreenAudioEnabled: false,
  customerScreenOutputDeviceId: '',
  customerScreenOutputDeviceLabel: '',
  transferScreenAudioEnabled: true,
  transferScreenOutputDeviceId: '',
  transferScreenOutputDeviceLabel: '',
};

const EXTERNAL_DISPLAY_AUDIO_RE =
  /hdmi|display\s*audio|displayport|\bdp\b|nvidia|amd\s+high\s+definition|radeon|monitor|projector|\btv\b|\blg\b|samsung|dell|benq|asus|acer|philips|viewsonic|aoc|msi\b|gigabyte|usb\s*audio/i;

const LAPTOP_SPEAKER_RE =
  /speaker|internal|built[-\s]*in|realtek|conexant|synaptics|intel\s*smart|cirrus|nahimic|bang\s*&\s*olufsen|harman|macbook|laptop|ລຳໂພງ/i;

export function isLikelyExternalDisplayAudio(label: string): boolean {
  const s = (label || '').trim();
  if (!s) return false;
  return EXTERNAL_DISPLAY_AUDIO_RE.test(s);
}

export function isLikelyLaptopSpeaker(label: string): boolean {
  const s = (label || '').trim();
  if (!s) return false;
  if (isLikelyExternalDisplayAudio(s)) return false;
  return LAPTOP_SPEAKER_RE.test(s);
}

let sharedChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedChannel;
}

export function loadAudioRoutingSettings(): AudioRoutingSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AUDIO_ROUTING_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUDIO_ROUTING_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AudioRoutingSettings>;
    return {
      assistantOutputDeviceId:
        typeof parsed.assistantOutputDeviceId === 'string'
          ? parsed.assistantOutputDeviceId
          : AUTO_LAPTOP_SINK,
      assistantOutputDeviceLabel:
        typeof parsed.assistantOutputDeviceLabel === 'string'
          ? parsed.assistantOutputDeviceLabel
          : '',
      laptopTransferVoiceEnabled:
        typeof parsed.laptopTransferVoiceEnabled === 'boolean'
          ? parsed.laptopTransferVoiceEnabled
          : true,
      customerScreenAudioEnabled: Boolean(parsed.customerScreenAudioEnabled),
      customerScreenOutputDeviceId:
        typeof parsed.customerScreenOutputDeviceId === 'string'
          ? parsed.customerScreenOutputDeviceId
          : '',
      customerScreenOutputDeviceLabel:
        typeof parsed.customerScreenOutputDeviceLabel === 'string'
          ? parsed.customerScreenOutputDeviceLabel
          : '',
      transferScreenAudioEnabled:
        typeof parsed.transferScreenAudioEnabled === 'boolean'
          ? parsed.transferScreenAudioEnabled
          : true,
      transferScreenOutputDeviceId:
        typeof parsed.transferScreenOutputDeviceId === 'string'
          ? parsed.transferScreenOutputDeviceId
          : '',
      transferScreenOutputDeviceLabel:
        typeof parsed.transferScreenOutputDeviceLabel === 'string'
          ? parsed.transferScreenOutputDeviceLabel
          : '',
    };
  } catch {
    return { ...DEFAULT_AUDIO_ROUTING_SETTINGS };
  }
}

export function saveAudioRoutingSettings(
  patch: Partial<AudioRoutingSettings>
): AudioRoutingSettings {
  const next: AudioRoutingSettings = {
    ...loadAudioRoutingSettings(),
    ...patch,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    try {
      window.dispatchEvent(new CustomEvent(LOCAL_EVENT_NAME, { detail: next }));
    } catch {
      // ignore
    }
    try {
      getChannel()?.postMessage(next);
    } catch {
      // ignore
    }
  }
  return next;
}

export function subscribeAudioRoutingSettings(
  listener: (next: AudioRoutingSettings) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const onLocal = () => listener(loadAudioRoutingSettings());
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY) listener(loadAudioRoutingSettings());
  };
  const ch = getChannel();
  const onChannelMsg = () => listener(loadAudioRoutingSettings());

  window.addEventListener(LOCAL_EVENT_NAME, onLocal);
  window.addEventListener('storage', onStorage);
  ch?.addEventListener('message', onChannelMsg);

  return () => {
    window.removeEventListener(LOCAL_EVENT_NAME, onLocal);
    window.removeEventListener('storage', onStorage);
    ch?.removeEventListener('message', onChannelMsg);
  };
}

export async function listAudioOutputDevices(): Promise<AudioOutputDeviceOption[]> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    return outputs.map((d, idx) => {
      const rawLabel = (d.label || '').trim();
      return {
        deviceId: d.deviceId,
        rawLabel,
        label:
          rawLabel ||
          (d.deviceId === 'default'
            ? 'ຄ່າເລີ່ມຕົ້ນຂອງລະບົບ (Default)'
            : d.deviceId === 'communications'
              ? 'ລຳໂພງສົນທະນາ (Communications)'
              : `ລຳໂພງ #${idx + 1}`),
        isExternalDisplay: isLikelyExternalDisplayAudio(rawLabel),
        isLaptopSpeaker: isLikelyLaptopSpeaker(rawLabel),
      };
    });
  } catch {
    return [];
  }
}

export function hasRealAudioLabels(list: AudioOutputDeviceOption[]): boolean {
  return list.some((d) => Boolean(d.rawLabel));
}

/**
 * Briefly opens & immediately closes an audio capture stream so Chromium/Electron
 * unlocks full human-readable speaker labels (e.g. "Speakers (Realtek Audio)" vs "HDMI").
 */
export async function unlockAudioOutputLabels(): Promise<{
  devices: AudioOutputDeviceOption[];
  unlocked: boolean;
  error?: string;
}> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      devices: await listAudioOutputDevices(),
      unlocked: false,
      error: 'Browser ນີ້ບໍ່ຮອງຮັບການຂໍສິດເພື່ອອ່ານຊື່ອຸປະກອນສຽງ',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    const devices = await listAudioOutputDevices();
    return { devices, unlocked: hasRealAudioLabels(devices) };
  } catch (err) {
    const devices = await listAudioOutputDevices();
    return {
      devices,
      unlocked: false,
      error:
        err instanceof Error
          ? err.message
          : 'ບໍ່ສາມາດຂໍສິດໄມໂຄຣໂຟນເພື່ອອ່ານຊື່ລຳໂພງໄດ້',
    };
  }
}

/**
 * Resolves a stored speaker preference ('' | 'auto-laptop' | explicit deviceId)
 * into a concrete current deviceId, surviving Chromium deviceId reshuffles after HDMI reconnect.
 */
export async function resolveEffectiveSinkId(
  preferredId?: string,
  preferredLabel?: string
): Promise<{ sinkId: string; matchedLabel: string; mode: 'default' | 'auto-laptop' | 'explicit' | 'label-fallback' }> {
  const id = (preferredId || '').trim();
  const label = (preferredLabel || '').trim();

  if (!id) {
    return { sinkId: '', matchedLabel: 'ຄ່າເລີ່ມຕົ້ນຂອງ Windows / Browser', mode: 'default' };
  }

  const outputs = await listAudioOutputDevices();
  const concreteOutputs = outputs.filter(
    (d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications'
  );

  if (id === AUTO_LAPTOP_SINK) {
    // 1. Prefer explicit built-in / laptop speakers (e.g. Realtek, Internal, Speakers)
    const builtIn = concreteOutputs.find((d) => d.isLaptopSpeaker);
    if (builtIn) {
      return { sinkId: builtIn.deviceId, matchedLabel: builtIn.label, mode: 'auto-laptop' };
    }
    // 2. Else prefer saved label if it wasn't an external HDMI display
    if (label && !isLikelyExternalDisplayAudio(label)) {
      const bySavedLabel = concreteOutputs.find(
        (d) => d.rawLabel.toLowerCase() === label.toLowerCase()
      );
      if (bySavedLabel) {
        return { sinkId: bySavedLabel.deviceId, matchedLabel: bySavedLabel.label, mode: 'auto-laptop' };
      }
    }
    // 3. Else pick any concrete labeled non-HDMI device
    const nonExternal = concreteOutputs.find((d) => d.rawLabel && !d.isExternalDisplay);
    if (nonExternal) {
      return { sinkId: nonExternal.deviceId, matchedLabel: nonExternal.label, mode: 'auto-laptop' };
    }
    return {
      sinkId: '',
      matchedLabel: 'ຄ່າເລີ່ມຕົ້ນຂອງ Windows (ຍັງບໍ່ເຫັນຊື່ລຳໂພງໂນດບຸກ — ກົດ “ດຶງຊື່ລຳໂພງ”)',
      mode: 'default',
    };
  }

  // Exact deviceId match
  const exact = outputs.find((d) => d.deviceId === id);
  if (exact) {
    return { sinkId: exact.deviceId, matchedLabel: exact.label, mode: 'explicit' };
  }

  // Reconnect label match (Chromium sometimes regenerates opaque deviceIds after display plug/unplug)
  if (label) {
    const byLabel = outputs.find(
      (d) => d.rawLabel && d.rawLabel.toLowerCase() === label.toLowerCase()
    );
    if (byLabel) {
      return { sinkId: byLabel.deviceId, matchedLabel: byLabel.label, mode: 'label-fallback' };
    }
  }

  return {
    sinkId: '',
    matchedLabel: label ? `ບໍ່ພົບ “${label}” — ໃຊ້ຄ່າເລີ່ມຕົ້ນ` : 'ຄ່າເລີ່ມຕົ້ນຂອງ Windows / Browser',
    mode: 'default',
  };
}

export function isSetSinkIdSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const ctxProto = (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  )?.prototype as unknown as { setSinkId?: unknown } | undefined;
  const mediaProto =
    typeof HTMLMediaElement !== 'undefined'
      ? (HTMLMediaElement.prototype as unknown as { setSinkId?: unknown })
      : undefined;
  return typeof ctxProto?.setSinkId === 'function' || typeof mediaProto?.setSinkId === 'function';
}

export async function applySinkIdToTarget(
  target: AudioContext | HTMLMediaElement | null | undefined,
  sinkId?: string
): Promise<SinkApplyResult> {
  if (!target) return { ok: false, sinkId: '', error: 'ບໍ່ມີ audio target' };
  const resolved = typeof sinkId === 'string' ? sinkId : '';
  const sinkCapable = target as unknown as { setSinkId?: (id: string) => Promise<void> };
  if (typeof sinkCapable.setSinkId !== 'function') {
    return { ok: false, sinkId: resolved, error: 'Browser ນີ້ບໍ່ຮອງຮັບ setSinkId' };
  }
  try {
    // Empty string resets to the browser/OS default device
    await sinkCapable.setSinkId(resolved);
    return { ok: true, sinkId: resolved };
  } catch (err) {
    return {
      ok: false,
      sinkId: resolved,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatTransferAnnouncementLao(
  senderName: string | undefined,
  bank: string,
  amount: number
): string {
  const fromLabel = (senderName || '').trim() || bank || 'ລູກຄ້າ';
  return `ມີເງິນໂອນເຂົ້າແລ້ວເດີ ຈາກ ${fromLabel} ເປັນຈຳນວນເງິນ ${Math.round(amount).toLocaleString('en-US')} ກີບ`;
}
