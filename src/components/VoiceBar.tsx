import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Globe,
  GripHorizontal,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Moon,
  Radio,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  UserCheck,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  PosStatePayload,
  ReplyLanguageCode,
  ReportDraft,
  SavedReportDocument,
  UiCommandDirective,
  VoiceChatMessage,
  VoiceCommandResponse,
} from '../types/pos';
import { VoiceReportPanel } from './VoiceReportPanel';
import {
  downsampleFloat32To16k,
  encodeFloat32AsWavBase64,
  float32ToInt16Base64,
  LivePcmPlayer,
  playStreamingTts,
} from '../utils/audio';
import { executeVoiceScroll } from '../utils/scrollControl';
import { buildAuthHeaders, getFirebaseIdToken } from '../utils/firebaseAuth';
import { isOpenLiveVoiceCommand, parseLocalFallbackCommand } from '../utils/localVoiceParser';
import {
  resolveVoiceHttpUrl,
  resolveVoiceWsUrl,
  setConfiguredVoiceBackendOrigin,
  syncVoiceBackendOriginFromDesktop,
} from '../utils/voiceEndpoint';
import {
  analyzeSpeechFrame,
  clearOwnerVoiceprint,
  extractVoiceprint,
  loadOwnerVoiceprint,
  loadVoiceFilterConfig,
  matchOwnerVoiceprint,
  saveOwnerVoiceprint,
  saveVoiceFilterConfig,
  type OwnerVoiceprint,
  type VoiceFilterConfig,
  type VoiceprintSensitivity,
} from '../utils/voiceFilter';

export const REPLY_LANGUAGE_OPTIONS: Array<{
  code: ReplyLanguageCode;
  short: string;
  label: string;
}> = [
  { code: 'lo-LA', short: 'LA', label: 'ລາວ (ພາສາລາວ)' },
  { code: 'th-TH', short: 'TH', label: 'ໄທ (ภาษาไทย)' },
  { code: 'en-US', short: 'EN', label: 'ອັງກິດ (English)' },
  { code: 'zh-CN', short: 'ZH', label: 'ຈີນ (中文)' },
  { code: 'vi-VN', short: 'VI', label: 'ຫວຽດນາມ (Tiếng Việt)' },
  { code: 'ko-KR', short: 'KO', label: 'ເກົາຫຼີ (한국어)' },
  { code: 'ja-JP', short: 'JA', label: 'ຍີ່ປຸ່ນ (日本語)' },
  { code: 'fr-FR', short: 'FR', label: 'ຝຣັ່ງ (Français)' },
];

export const VOICE_STYLE_OPTIONS: Array<{
  key: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
  label: string;
}> = [
  { key: 'Kore', label: 'ສຽງຍິງ (ອ່ອນໂຍນ)' },
  { key: 'Zephyr', label: 'ສຽງຍິງ (ສົດໃສ)' },
  { key: 'Puck', label: 'ສຽງຊາຍ (ກັນເອງ)' },
  { key: 'Charon', label: 'ສຽງຊາຍ (ທຸ້ມ)' },
];

interface VoiceBarProps {
  assistantName: string;
  assistantVoice: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
  assistantReplyLanguage: ReplyLanguageCode;
  activeTableId: string;
  activeCheckoutModal?: 'qr_checkout' | 'cash_checkout' | 'split_payment' | 'credit' | null;
  speakReply: boolean;
  autoQuotaSaver?: boolean;
  isLocked: boolean;
  compact?: boolean;
  headerSlotEl?: HTMLElement | null;
  onGuardLocked: () => boolean;
  onStateUpdate: (nextState: PosStatePayload) => void;
  onSelectTableFromVoice: (tableId: string) => void;
  onUiDirectives?: (directives: UiCommandDirective[]) => void;
  onVoiceActivity?: () => void;
  onSaveVoiceConfig?: (patch: {
    assistantVoice?: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
    assistantReplyLanguage?: ReplyLanguageCode;
    voiceSpeakReply?: boolean;
    autoQuotaSaver?: boolean;
  }) => Promise<void>;
  onOpenVoiceSettings: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type VoiceLifecycle = 'off' | 'active' | 'standby';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [idx: number]: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const PRE_ROLL_MAX_SAMPLES = 19200; // 1.2s at 16kHz so wake-word start is never clipped

export const VoiceBar: React.FC<VoiceBarProps> = ({
  assistantName,
  assistantVoice,
  assistantReplyLanguage,
  activeTableId,
  activeCheckoutModal = null,
  speakReply,
  autoQuotaSaver = false,
  isLocked,
  compact = false,
  headerSlotEl,
  onGuardLocked,
  onStateUpdate,
  onSelectTableFromVoice,
  onUiDirectives,
  onVoiceActivity,
  onSaveVoiceConfig,
  onOpenVoiceSettings,
  onNotify,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverFullscreen, setPopoverFullscreen] = useState(false);
  const [reportDraft, setReportDraft] = useState<ReportDraft | null>(null);
  const [reportTab, setReportTab] = useState<'draft' | 'archive'>('draft');
  const [lastSavedDoc, setLastSavedDoc] = useState<SavedReportDocument | null>(null);
  const [showCompactSettingsInFull, setShowCompactSettingsInFull] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [lifecycle, setLifecycle] = useState<VoiceLifecycle>('off');
  const [liveConnected, setLiveConnected] = useState(false);
  const [micBoost, setMicBoost] = useState<1 | 2.2 | 3.5>(2.2);
  const [processing, setProcessing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [chatHistory, setChatHistory] = useState<VoiceChatMessage[]>([]);
  const [filterConfig, setFilterConfig] = useState<VoiceFilterConfig>(() =>
    typeof window !== 'undefined'
      ? loadVoiceFilterConfig()
      : { quotaSaverMode: false, ownerFilterEnabled: false, sensitivity: 'balanced' }
  );
  const [ownerVoiceprint, setOwnerVoiceprint] = useState<OwnerVoiceprint | null>(() =>
    typeof window !== 'undefined' ? loadOwnerVoiceprint() : null
  );
  const [enrolling, setEnrolling] = useState(false);
  const [enrollCountdown, setEnrollCountdown] = useState(0);
  const [filterNotice, setFilterNotice] = useState<string | null>(null);
  const [micDiagStatus, setMicDiagStatus] = useState<
    | 'unknown'
    | 'granted'
    | 'prompt'
    | 'denied'
    | 'no_device'
    | 'busy'
    | 'unsupported'
    | 'iframe_blocked'
    | 'testing'
  >('unknown');
  const [micDiagMessage, setMicDiagMessage] = useState<string | null>(null);
  const [micDevices, setMicDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>(() => {
    try {
      return typeof window !== 'undefined'
        ? window.localStorage.getItem('mhp_selected_mic_id') || ''
        : '';
    } catch {
      return '';
    }
  });
  const [testingMic, setTestingMic] = useState(false);
  const [testMicLevel, setTestMicLevel] = useState(0);
  const [micVerifiedName, setMicVerifiedName] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<
    'idle' | 'saver' | 'connecting' | 'live' | 'reconnecting' | 'fallback' | 'misconfigured'
  >('idle');
  const [voiceModeDetail, setVoiceModeDetail] = useState<string | null>(null);
  const [quotaStats, setQuotaStats] = useState<{ free: number; ai: number }>({ free: 0, ai: 0 });
  const autoQuotaSaverRef = useRef(autoQuotaSaver);
  const activateLiveFromVoiceRef = useRef<(() => Promise<boolean>) | null>(null);
  const speechRecFailedRef = useRef(false);
  const [osMicStatus, setOsMicStatus] = useState<string>('unknown');
  const [desktopVoiceUrlInput, setDesktopVoiceUrlInput] = useState('');
  const [showDesktopVoiceConfig, setShowDesktopVoiceConfig] = useState(false);
  const [savingDesktopVoiceUrl, setSavingDesktopVoiceUrl] = useState(false);
  const micDiagStatusRef = useRef(micDiagStatus);
  const selectedMicIdRef = useRef(selectedMicId);
  const micTestCancelRef = useRef(false);
  const voiceModeRef = useRef(voiceMode);
  const reconnectTimerRef = useRef<number | null>(null);
  const wsConnectTimeoutRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const liveConnectingRef = useRef(false);
  const manualCloseWsRef = useRef(false);
  const backendMissingKeyRef = useRef(false);

  const hasBrowserSpeechRec =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
          .webkitSpeechRecognition
    );

  // Audio pipeline refs
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const highpassRef = useRef<BiquadFilterNode | null>(null);
  const lowpassRef = useRef<BiquadFilterNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const livePlayerRef = useRef<LivePcmPlayer | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const filterNoticeTimerRef = useRef<number | null>(null);

  // Circular 1.2s 16kHz PCM ring buffer + active utterance capture buffer
  const ringBufferRef = useRef<Float32Array>(new Float32Array(PRE_ROLL_MAX_SAMPLES));
  const ringWriteIdxRef = useRef(0);
  const ringFilledRef = useRef(false);
  const captureChunksRef = useRef<Float32Array[]>([]);
  const captureCapturingRef = useRef(false);
  const captureStartedAtRef = useRef(0);
  const silenceStartedAtRef = useRef(0);
  const manualOneShotModeRef = useRef(false);
  const noiseFloorRef = useRef(0.01);
  const voicedFrameCountRef = useRef(0);
  const wavCooldownUntilRef = useRef(0);

  // Active Live mode speech gate + speaker verification burst buffer
  const liveGateOpenUntilRef = useRef(0);
  const liveBurstChunksRef = useRef<Float32Array[]>([]);
  const liveBurstVerifyingRef = useRef(false);
  const liveBurstAllowedRef = useRef(false);
  const liveBurstBlockedUntilRef = useRef(0);

  // Live transcript accumulator & clean post-speech standby deferral
  const liveInputTranscriptRef = useRef('');
  const liveOutputTranscriptRef = useRef('');
  const liveSummaryRef = useRef<string[]>([]);
  const pendingStandbyRef = useRef<{ pending: boolean; customMessage?: string }>({ pending: false });
  const liveTurnCompletedRef = useRef(true);
  const standbyGraceTimerRef = useRef<number | null>(null);
  const standbyMaxTimerRef = useRef<number | null>(null);

  // Mutable refs for callbacks
  const lifecycleRef = useRef<VoiceLifecycle>('off');
  const liveConnectedRef = useRef(false);
  const processingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const shouldGreetOnReadyRef = useRef(false);
  const awaitingClarificationRef = useRef(false);
  const lastActivityAtRef = useRef<number>(Date.now());
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popoverDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [popoverOffset, setPopoverOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [draggingPopover, setDraggingPopover] = useState(false);
  const chatHistoryRef = useRef<VoiceChatMessage[]>([]);
  const assistantNameRef = useRef(assistantName);
  const replyLangRef = useRef<ReplyLanguageCode>(assistantReplyLanguage);
  const activeTableIdRef = useRef(activeTableId);
  const activeCheckoutModalRef = useRef<
    'qr_checkout' | 'cash_checkout' | 'split_payment' | 'credit' | null
  >(activeCheckoutModal);
  const prevCheckoutModalRef = useRef<
    'qr_checkout' | 'cash_checkout' | 'split_payment' | 'credit' | null
  >(null);
  const voiceOpenedQrRef = useRef(false);
  const speakReplyRef = useRef(speakReply);
  const micBoostRef = useRef(micBoost);
  const filterConfigRef = useRef<VoiceFilterConfig>(filterConfig);
  const ownerVoiceprintRef = useRef<OwnerVoiceprint | null>(ownerVoiceprint);
  const reportDraftRef = useRef<ReportDraft | null>(reportDraft);
  const popoverFullscreenRef = useRef(popoverFullscreen);

  useEffect(() => {
    popoverFullscreenRef.current = popoverFullscreen;
  }, [popoverFullscreen]);

  useEffect(() => {
    lifecycleRef.current = lifecycle;
  }, [lifecycle]);

  useEffect(() => {
    liveConnectedRef.current = liveConnected;
  }, [liveConnected]);

  useEffect(() => {
    processingRef.current = processing;
  }, [processing]);

  useEffect(() => {
    chatHistoryRef.current = chatHistory;
  }, [chatHistory]);

  useEffect(() => {
    assistantNameRef.current = assistantName;
  }, [assistantName]);

  useEffect(() => {
    replyLangRef.current = assistantReplyLanguage;
  }, [assistantReplyLanguage]);

  useEffect(() => {
    activeTableIdRef.current = activeTableId;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'active_table', tableId: activeTableId }));
    }
  }, [activeTableId]);

  useEffect(() => {
    activeCheckoutModalRef.current = activeCheckoutModal;
    const prev = prevCheckoutModalRef.current;
    prevCheckoutModalRef.current = activeCheckoutModal;
    if (
      (activeCheckoutModal === 'qr_checkout' && prev !== 'qr_checkout') ||
      (activeCheckoutModal === 'cash_checkout' && prev !== 'cash_checkout')
    ) {
      awaitingClarificationRef.current = true;
      const openedByVoice = voiceOpenedQrRef.current;
      voiceOpenedQrRef.current = false;
      if (!openedByVoice && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'modal_state',
            modal: activeCheckoutModal,
            tableId: activeTableIdRef.current,
          })
        );
      }
    } else if (!activeCheckoutModal && (prev === 'qr_checkout' || prev === 'cash_checkout')) {
      voiceOpenedQrRef.current = false;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'modal_state',
            modal: null,
            tableId: activeTableIdRef.current,
          })
        );
      }
    }
  }, [activeCheckoutModal]);

  useEffect(() => {
    speakReplyRef.current = speakReply;
  }, [speakReply]);

  useEffect(() => {
    micBoostRef.current = micBoost;
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = micBoost;
    }
  }, [micBoost]);

  useEffect(() => {
    filterConfigRef.current = filterConfig;
    saveVoiceFilterConfig(filterConfig);
    if (highpassRef.current) {
      highpassRef.current.frequency.value = filterConfig.quotaSaverMode ? 80 : 20;
    }
    if (lowpassRef.current) {
      lowpassRef.current.frequency.value = filterConfig.quotaSaverMode ? 4800 : 7800;
    }
  }, [filterConfig]);

  useEffect(() => {
    ownerVoiceprintRef.current = ownerVoiceprint;
  }, [ownerVoiceprint]);

  useEffect(() => {
    micDiagStatusRef.current = micDiagStatus;
  }, [micDiagStatus]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  useEffect(() => {
    autoQuotaSaverRef.current = autoQuotaSaver;
  }, [autoQuotaSaver]);

  const checkVoiceBackendAndOsMic = useCallback(async () => {
    const resolvedOrigin = await syncVoiceBackendOriginFromDesktop();
    if (resolvedOrigin && !desktopVoiceUrlInput) {
      setDesktopVoiceUrlInput(resolvedOrigin);
    }

    if (typeof window !== 'undefined' && window.desktopAPI?.getMicStatus) {
      try {
        const micInfo = await window.desktopAPI.getMicStatus();
        setOsMicStatus(micInfo.status || 'unknown');
        if (micInfo.status === 'denied' || micInfo.status === 'restricted') {
          setMicDiagStatus('denied');
          setMicDiagMessage(
            'Windows ປິດສິດໄມໂຄຣໂຟນໄວ້ — ກົດ “ເປີດຕັ້ງຄ່າໄມ Windows” ເພື່ອອະນຸຍາດໃຫ້ Mini Hot Pot Shop'
          );
        }
      } catch {
        // ignore desktop IPC error
      }
    }

    try {
      const resp = await fetch(resolveVoiceHttpUrl('/api/voice/health'), { method: 'GET' });
      if (!resp.ok) {
        backendMissingKeyRef.current = false;
        if (voiceModeRef.current === 'idle') {
          setVoiceMode('fallback');
          setVoiceModeDetail(`Backend ບໍ່ຕອບ HTTP ${resp.status} — ໃຊ້ໂໝດຄຳສັ່ງສຳຮອງ`);
        }
        return;
      }
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        backendMissingKeyRef.current = true;
        setVoiceMode('misconfigured');
        setVoiceModeDetail(
          'URL ນີ້ສົ່ງກັບໜ້າ Login (ບໍ່ແມ່ນ Voice Backend API) — ໃຫ້ໃສ່ Public Cloud Run URL ທີ່ Deploy ແລ້ວ'
        );
        return;
      }
      const data = (await resp.json()) as {
        hasGeminiKey?: boolean;
        liveModel?: string;
        requireFirebaseAuth?: boolean;
      };
      if (!data.hasGeminiKey) {
        backendMissingKeyRef.current = true;
        setVoiceMode('misconfigured');
        setVoiceModeDetail(
          typeof window !== 'undefined' && window.desktopAPI?.isDesktop
            ? 'Backend ນີ້ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ໃສ່ HTTPS Voice Backend URL ເພື່ອໃຊ້ Gemini Live (ຫຼື ໃຊ້ຄຳສັ່ງສຳຮອງ)'
            : 'Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — Gemini Live ປິດຊົ່ວຄາວ (ສາມາດໃຊ້ຄຳສັ່ງພື້ນຖານສຳຮອງໄດ້)'
        );
      } else {
        backendMissingKeyRef.current = false;
        if (voiceModeRef.current === 'misconfigured' || voiceModeRef.current === 'idle' || voiceModeRef.current === 'fallback') {
          setVoiceMode('idle');
          setVoiceModeDetail(
            data.requireFirebaseAuth
              ? `ພ້ອມໃຊ້ ${data.liveModel || 'gemini-4-live'} (ຕ້ອງເຂົ້າສູ່ລະບົບ Firebase)`
              : `ພ້ອມໃຊ້ ${data.liveModel || 'gemini-4-live'} (Real-Time)`
          );
        }
      }
    } catch {
      if (lifecycleRef.current !== 'active') {
        setVoiceMode('fallback');
        setVoiceModeDetail('ຂາດການເຊື່ອມຕໍ່ Backend — ກວດອິນເຕີເນັດ ຫຼື HTTPS Backend URL');
      }
    }
  }, [desktopVoiceUrlInput]);

  useEffect(() => {
    void checkVoiceBackendAndOsMic();
  }, [checkVoiceBackendAndOsMic, popoverOpen]);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
    try {
      if (selectedMicId) {
        window.localStorage.setItem('mhp_selected_mic_id', selectedMicId);
      } else {
        window.localStorage.removeItem('mhp_selected_mic_id');
      }
    } catch {
      // ignore storage errors
    }
  }, [selectedMicId]);

  const refreshMicPermissionAndDevices = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicDiagStatus('unsupported');
      setMicDiagMessage(
        !window.isSecureContext
          ? 'ໜ້ານີ້ບໍ່ແມ່ນ HTTPS/localhost — Browser ບໍ່ອະນຸຍາດໃຫ້ເປີດໄມໂຄຣໂຟນ'
          : 'Browser ນີ້ບໍ່ຮອງຮັບໄມໂຄຣໂຟນ — ແນະນຳໃຊ້ Chrome ຫຼື Edge'
      );
      return;
    }

    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (perm.state === 'granted') {
          setMicDiagStatus((prev) => (prev === 'testing' ? prev : 'granted'));
          setMicDiagMessage((prev) =>
            prev && /ຍັງບໍ່ອະນຸຍາດ|ລໍຖ້າ/.test(prev) ? null : prev
          );
        } else if (perm.state === 'denied') {
          setMicDiagStatus('denied');
          setMicDiagMessage(
            'Browser ຕັ້ງຄ່າ Microphone ເປັນ Block — ກົດໄອຄອນ 🔒 ຂ້າງ URL ເພື່ອປ່ຽນເປັນ Allow ແລ້ວກົດ “ກວດໄມ”'
          );
        } else {
          setMicDiagStatus((prev) => (prev === 'testing' ? prev : 'prompt'));
        }
      }
    } catch {
      // Safari / older WebViews may not support permissions.query({name:'microphone'})
    }

    try {
      if (navigator.mediaDevices.enumerateDevices) {
        const list = await navigator.mediaDevices.enumerateDevices();
        const inputs = list
          .filter((d) => d.kind === 'audioinput')
          .map((d, i) => ({
            deviceId: d.deviceId,
            label: d.label || `ໄມໂຄຣໂຟນ ${i + 1}`,
          }));
        setMicDevices(inputs);
        if (inputs.length === 0) {
          setMicDiagStatus('no_device');
          setMicDiagMessage('ບໍ່ພົບໄມໂຄຣໂຟນທີ່ຕໍ່ກັບເຄື່ອງນີ້');
        }
      }
    } catch {
      // ignore enumerate error
    }
  }, []);

  useEffect(() => {
    void refreshMicPermissionAndDevices();
    let permStatus: PermissionStatus | null = null;
    const handlePermChange = () => {
      void refreshMicPermissionAndDevices();
    };
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((p) => {
          permStatus = p;
          p.addEventListener?.('change', handlePermChange);
        })
        .catch(() => {});
    }
    return () => {
      permStatus?.removeEventListener?.('change', handlePermChange);
      micTestCancelRef.current = true;
    };
  }, [refreshMicPermissionAndDevices]);

  const openMicStreamWithFallback = useCallback(async (preferredDeviceId?: string) => {
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const err = new Error('MediaDevices API unavailable');
      err.name = !window.isSecureContext ? 'SecurityError' : 'NotSupportedError';
      throw err;
    }

    const candidates: MediaStreamConstraints[] = [];
    if (preferredDeviceId) {
      candidates.push({
        audio: {
          deviceId: { exact: preferredDeviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      candidates.push({
        audio: { deviceId: { ideal: preferredDeviceId } },
      });
    }
    candidates.push({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    candidates.push({ audio: true });

    let lastErr: unknown = null;
    for (const constraints of candidates) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        lastErr = err;
        const name = (err as { name?: string })?.name || '';
        // Permission denied / security block won't be fixed by relaxing constraints
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          throw err;
        }
      }
    }
    throw lastErr || new Error('Failed to open microphone');
  }, []);

  const describeMicError = useCallback(
    (err: unknown): { status: typeof micDiagStatus; message: string } => {
      const e = err as { name?: string; message?: string } | null;
      const name = e?.name || '';
      const inIframe =
        typeof window !== 'undefined' &&
        (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();

      if (name === 'NotSupportedError' || !navigator.mediaDevices?.getUserMedia) {
        return {
          status: 'unsupported',
          message: !window.isSecureContext
            ? 'ໜ້ານີ້ບໍ່ແມ່ນ HTTPS/localhost — Browser ບລັອກໄມໂຄຣໂຟນ'
            : 'Browser ນີ້ບໍ່ຮອງຮັບໄມໂຄຣໂຟນ — ແນະນຳໃຊ້ Chrome ຫຼື Edge',
        };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return {
          status: 'no_device',
          message: 'ບໍ່ພົບໄມໂຄຣໂຟນໃນເຄື່ອງ — ກະລຸນາສຽບໄມ ຫຼື ກວດການຕັ້ງຄ່າສຽງ Windows',
        };
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        return {
          status: 'busy',
          message:
            'Browser ອະນຸຍາດແລ້ວ ແຕ່ໄມກຳລັງຖືກໃຊ້ໂດຍໂປຣແກຣມອື່ນ ຫຼື ຖືກປິດໃນ Windows Sound Settings',
        };
      }
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
        return {
          status: 'busy',
          message: 'ໄມທີ່ເລືອກບໍ່ຮອງຮັບຄ່ານີ້ — ລອງເລືອກໄມອື່ນໃນລາຍການດ້ານລຸ່ມ',
        };
      }
      if (name === 'SecurityError') {
        return {
          status: 'iframe_blocked',
          message: inIframe
            ? 'ໜ້າ Preview (iframe) ນີ້ບລັອກສິດໄມ — ກະລຸນາເປີດແອັບໃນແທັບໃໝ່ (Open in new tab)'
            : 'ຕ້ອງເປີດຜ່ານ HTTPS ຫຼື http://localhost ເພື່ອໃຊ້ໄມໂຄຣໂຟນ',
        };
      }
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        if (inIframe && micDiagStatusRef.current === 'granted') {
          return {
            status: 'iframe_blocked',
            message:
              'Browser ອະນຸຍາດໄມແລ້ວ ແຕ່ໜ້າ Preview (iframe) ນີ້ຍັງບລັອກຢູ່ — ໃຫ້ເປີດແອັບໃນແທັບໃໝ່ໂດຍກົງ (Chrome/Edge)',
          };
        }
        return {
          status: 'denied',
          message: inIframe
            ? 'Browser ຫຼື ໜ້າ Preview ນີ້ຍັງບໍ່ຍອມຮັບໄມ — ກົດໄອຄອນ 🔒 ຂ້າງ URL ເປີດ Microphone = Allow ຫຼື ເປີດແອັບໃນແທັບໃໝ່'
            : 'Browser ຍັງບໍ່ອະນຸຍາດໄມ — ກົດໄອຄອນ 🔒 ຂ້າງ URL ປ່ຽນ Microphone ເປັນ Allow ແລ້ວກົດ “ກວດໄມ”',
        };
      }
      return {
        status: 'busy',
        message: `ເປີດໄມບໍ່ສຳເລັດ (${name || 'Error'}${e?.message ? `: ${e.message}` : ''})`,
      };
    },
    []
  );

  const handleCheckAndTestMic = useCallback(async () => {
    if (testingMic) {
      micTestCancelRef.current = true;
      return;
    }
    micTestCancelRef.current = false;
    setTestingMic(true);
    setTestMicLevel(0);
    setMicDiagStatus('testing');
    setMicDiagMessage('ກຳລັງກວດສິດ ແລະ ທົດສອບໄມ Browser... ລອງເວົ້າເພື່ອເບິ່ງແຖບສຽງ');

    let testStream: MediaStream | null = null;
    let testCtx: AudioContext | null = null;
    try {
      testStream = await openMicStreamWithFallback(selectedMicIdRef.current || undefined);
      const track = testStream.getAudioTracks()[0];
      const trackSettings = track?.getSettings?.();
      const activeDeviceId = trackSettings?.deviceId || '';
      const activeLabel = track?.label || 'ໄມໂຄຣໂຟນເລີ່ມຕົ້ນ';

      // Refresh labeled device list now that permission is granted!
      if (navigator.mediaDevices.enumerateDevices) {
        const list = await navigator.mediaDevices.enumerateDevices();
        const inputs = list
          .filter((d) => d.kind === 'audioinput')
          .map((d, i) => ({
            deviceId: d.deviceId,
            label: d.label || `ໄມໂຄຣໂຟນ ${i + 1}`,
          }));
        setMicDevices(inputs);
      }
      if (activeDeviceId && !selectedMicIdRef.current) {
        setSelectedMicId(activeDeviceId);
      }
      setMicVerifiedName(activeLabel);

      // Run a 2.2s live audio level meter test to verify sound truly flows
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      testCtx = new AudioCtx();
      if (testCtx.state === 'suspended') await testCtx.resume();
      const src = testCtx.createMediaStreamSource(testStream);
      const analyser = testCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);

      let peak = 0;
      const started = Date.now();
      while (!micTestCancelRef.current && Date.now() - started < 2200) {
        analyser.getByteTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / buf.length);
        const pct = Math.min(100, Math.round(rms * 380));
        if (pct > peak) peak = pct;
        setTestMicLevel(pct);
        await new Promise((r) => window.setTimeout(r, 60));
      }

      setMicDiagStatus('granted');
      if (peak >= 4) {
        setMicDiagMessage(`ພ້ອມໃຊ້ງານ: ${activeLabel} · ຮັບສຽງໄດ້ປົກກະຕິ (Peak ${peak}%)`);
        onNotify(`ກວດໄມສຳເລັດ: ${activeLabel} ພ້ອມໃຊ້ງານແລ້ວ`, 'success');
      } else {
        setMicDiagMessage(
          `ເປີດໄມໄດ້ແລ້ວ (${activeLabel}) ແຕ່ສຽງເບົາຫຼາຍ — ກວດວ່າໄມຖືກ Mute ຢູ່ຫຼືບໍ່`
        );
        onNotify(`ເປີດໄມ ${activeLabel} ໄດ້ແລ້ວ ແຕ່ຍັງບໍ່ໄດ້ຍິນສຽງ`, 'info');
      }
    } catch (err) {
      const info = describeMicError(err);
      setMicDiagStatus(info.status);
      setMicDiagMessage(info.message);
      setMicVerifiedName(null);
      onNotify(info.message, 'error');
    } finally {
      testStream?.getTracks().forEach((t) => t.stop());
      testCtx?.close().catch(() => {});
      setTestingMic(false);
      setTestMicLevel(0);
    }
  }, [describeMicError, onNotify, openMicStreamWithFallback, testingMic]);

  useEffect(() => {
    reportDraftRef.current = reportDraft;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'report_draft', draft: reportDraft }));
    }
  }, [reportDraft]);

  const applyVoicePanelDirectives = useCallback((directives?: UiCommandDirective[]) => {
    if (!directives || directives.length === 0) return;
    for (const d of directives) {
      if (d.voicePanelMode === 'fullscreen') {
        setPopoverOpen(true);
        setPopoverFullscreen(true);
      } else if (d.voicePanelMode === 'minimize') {
        setPopoverFullscreen(false);
        setPopoverOpen(false);
      } else if (d.voicePanelMode === 'open') {
        setPopoverOpen(true);
      } else if (d.voicePanelMode === 'close') {
        setPopoverOpen(false);
        setPopoverFullscreen(false);
      }
      if (d.voiceLiveMode === 'live') {
        void activateLiveFromVoiceRef.current?.();
      }

      if (d.reportDraft) {
        setReportDraft(d.reportDraft);
        setReportTab('draft');
        setPopoverOpen(true);
        setPopoverFullscreen(true);
      }
      if (d.savedDocument) {
        setLastSavedDoc(d.savedDocument);
        setReportTab('archive');
        setPopoverOpen(true);
        setPopoverFullscreen(true);
      } else if (d.openArchiveTab) {
        setReportTab('archive');
        setPopoverOpen(true);
        setPopoverFullscreen(true);
      }
      if (d.scrollAction) {
        const scrollAction = d.scrollAction;
        window.requestAnimationFrame(() => {
          executeVoiceScroll(scrollAction, {
            isVoiceFullscreen: popoverFullscreenRef.current,
          });
        });
      }
    }
  }, []);

  const showFilterNotice = useCallback((msg: string) => {
    setFilterNotice(msg);
    if (filterNoticeTimerRef.current !== null) {
      window.clearTimeout(filterNoticeTimerRef.current);
    }
    filterNoticeTimerRef.current = window.setTimeout(() => {
      setFilterNotice(null);
    }, 3200);
  }, []);

  const appendChat = useCallback((items: VoiceChatMessage[]) => {
    if (items.length === 0) return;
    setChatHistory((prev) => [...prev, ...items].slice(-30));
  }, []);

  const readPreRollSamples = (): Float32Array => {
    const ring = ringBufferRef.current;
    const writeIdx = ringWriteIdxRef.current;
    if (!ringFilledRef.current) {
      return ring.slice(0, writeIdx);
    }
    const out = new Float32Array(PRE_ROLL_MAX_SAMPLES);
    const tailLen = PRE_ROLL_MAX_SAMPLES - writeIdx;
    out.set(ring.subarray(writeIdx), 0);
    out.set(ring.subarray(0, writeIdx), tailLen);
    return out;
  };

  const pushToRingBuffer = (samples16k: Float32Array) => {
    const ring = ringBufferRef.current;
    let idx = ringWriteIdxRef.current;
    for (let i = 0; i < samples16k.length; i++) {
      ring[idx] = samples16k[i];
      idx++;
      if (idx >= PRE_ROLL_MAX_SAMPLES) {
        idx = 0;
        ringFilledRef.current = true;
      }
    }
    ringWriteIdxRef.current = idx;
  };

  const clearStandbyTimers = useCallback(() => {
    if (standbyGraceTimerRef.current !== null) {
      window.clearTimeout(standbyGraceTimerRef.current);
      standbyGraceTimerRef.current = null;
    }
    if (standbyMaxTimerRef.current !== null) {
      window.clearTimeout(standbyMaxTimerRef.current);
      standbyMaxTimerRef.current = null;
    }
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsConnectTimeoutRef.current !== null) {
      window.clearTimeout(wsConnectTimeoutRef.current);
      wsConnectTimeoutRef.current = null;
    }
  }, []);

  const closeLiveWebSocket = useCallback(
    (isManual = true) => {
      clearStandbyTimers();
      if (wsConnectTimeoutRef.current !== null) {
        window.clearTimeout(wsConnectTimeoutRef.current);
        wsConnectTimeoutRef.current = null;
      }
      if (isManual) {
        manualCloseWsRef.current = true;
        clearReconnectTimer();
        reconnectAttemptRef.current = 0;
      }
      pendingStandbyRef.current = { pending: false };
      liveConnectingRef.current = false;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      liveConnectedRef.current = false;
      setLiveConnected(false);
      livePlayerRef.current?.interrupt();
    },
    [clearReconnectTimer, clearStandbyTimers]
  );

  const stopSpeechRecognition = useCallback(() => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onend = null;
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
  }, []);

  const stopAllAudioPipeline = useCallback(() => {
    shouldGreetOnReadyRef.current = false;
    isSpeakingRef.current = false;
    closeLiveWebSocket();
    stopSpeechRecognition();
    livePlayerRef.current?.dispose();
    livePlayerRef.current = null;

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    highpassRef.current = null;
    lowpassRef.current = null;
    gainNodeRef.current = null;
    liveGateOpenUntilRef.current = 0;
    liveBurstChunksRef.current = [];
    liveBurstVerifyingRef.current = false;
    liveBurstAllowedRef.current = false;
    liveBurstBlockedUntilRef.current = 0;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    captureCapturingRef.current = false;
    captureChunksRef.current = [];
    manualOneShotModeRef.current = false;
    setIsRecording(false);
    setMicLevel(0);
  }, [closeLiveWebSocket, stopSpeechRecognition]);

  useEffect(() => {
    return () => {
      if (filterNoticeTimerRef.current !== null) {
        window.clearTimeout(filterNoticeTimerRef.current);
      }
      stopAllAudioPipeline();
    };
  }, [stopAllAudioPipeline]);

  const flushLiveTranscriptTurn = useCallback(() => {
    const inText = liveInputTranscriptRef.current.trim();
    const outText = liveOutputTranscriptRef.current.trim();
    const summary = liveSummaryRef.current;
    liveInputTranscriptRef.current = '';
    liveOutputTranscriptRef.current = '';
    liveSummaryRef.current = [];

    const nowTime = new Date().toLocaleTimeString('lo-LA', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const msgs: VoiceChatMessage[] = [];
    if (inText) {
      msgs.push({
        id: `lu-${Date.now()}`,
        role: 'user',
        text: inText,
        timestamp: nowTime,
      });
    }
    if (outText || summary.length > 0) {
      msgs.push({
        id: `la-${Date.now() + 1}`,
        role: 'assistant',
        text: outText || summary.join(' · '),
        summary: summary.length > 0 ? summary : undefined,
        timestamp: nowTime,
      });
    }
    appendChat(msgs);
  }, [appendChat]);

  const enterStandby = useCallback(
    (speakNotice: boolean, customMessage?: string) => {
      closeLiveWebSocket();
      setLifecycle('standby');
      lifecycleRef.current = 'standby';
      const sleepMsg =
        customMessage ||
        'ຂອບໃຈ ມີຫຍັງລະບອກໄດ້ຕະຫຼອດ ຫຼື ຮ້ອງຊື່ກໍໄດ້ເດີ';

      appendChat([
        {
          id: `sleep-${Date.now()}`,
          role: 'assistant',
          text: sleepMsg,
          timestamp: new Date().toLocaleTimeString('lo-LA', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);

      if (speakNotice && speakReplyRef.current) {
        isSpeakingRef.current = true;
        playStreamingTts(sleepMsg, replyLangRef.current).finally(() => {
          isSpeakingRef.current = false;
        });
      } else {
        isSpeakingRef.current = false;
      }
    },
    [appendChat, closeLiveWebSocket]
  );

  const tryCompletePendingStandby = useCallback(() => {
    if (!pendingStandbyRef.current.pending) return;
    if (lifecycleRef.current !== 'active') {
      pendingStandbyRef.current = { pending: false };
      clearStandbyTimers();
      return;
    }
    if (!liveTurnCompletedRef.current || isSpeakingRef.current) return;

    const customMsg = pendingStandbyRef.current.customMessage;
    pendingStandbyRef.current = { pending: false };
    clearStandbyTimers();
    enterStandby(false, customMsg);
  }, [clearStandbyTimers, enterStandby]);

  const connectLiveWebSocket = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    if (liveConnectingRef.current) return;
    if (backendMissingKeyRef.current) {
      setVoiceMode('misconfigured');
      setVoiceModeDetail(
        typeof window !== 'undefined' && window.desktopAPI?.isDesktop
          ? 'Backend ນີ້ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ໃສ່ HTTPS Voice Backend URL (ໃຊ້ຄຳສັ່ງສຳຮອງຊົ່ວຄາວ)'
          : 'Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ໃຊ້ໂໝດຄຳສັ່ງສຳຮອງຊົ່ວຄາວ'
      );
      return;
    }
    clearReconnectTimer();
    manualCloseWsRef.current = false;
    liveConnectingRef.current = true;
    liveTurnCompletedRef.current = true;
    setVoiceMode(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');
    setVoiceModeDetail(
      reconnectAttemptRef.current > 0
        ? `ກຳລັງເຊື່ອມຕໍ່ Gemini Live ໃໝ່ (ຄັ້ງທີ ${reconnectAttemptRef.current})...`
        : 'ກຳລັງເຊື່ອມຕໍ່ Gemini Live...'
    );

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    if (!livePlayerRef.current) {
      const player = new LivePcmPlayer();
      player.onPlayingChange = (playing) => {
        isSpeakingRef.current = playing;
        if (!playing) {
          lastActivityAtRef.current = Date.now();
          tryCompletePendingStandby();
        }
      };
      livePlayerRef.current = player;
    }
    void livePlayerRef.current.resume();

    const scheduleReconnect = (reason: string) => {
      if (manualCloseWsRef.current || lifecycleRef.current !== 'active') return;
      const attempt = reconnectAttemptRef.current + 1;
      if (attempt > 5) {
        setVoiceMode('fallback');
        setVoiceModeDetail(`${reason} — ໃຊ້ໂໝດສຳຮອງ (Web Speech + ຄຳສັ່ງທ້ອງຖິ່ນ)`);
        return;
      }
      reconnectAttemptRef.current = attempt;
      const delayMs = Math.min(20000, 1500 * Math.pow(2, attempt - 1));
      setVoiceMode('reconnecting');
      setVoiceModeDetail(`${reason} — ລອງເຊື່ອມຕໍ່ໃໝ່ໃນ ${Math.round(delayMs / 1000)} ວິນາທີ...`);
      clearReconnectTimer();
      reconnectTimerRef.current = window.setTimeout(() => {
        if (!manualCloseWsRef.current && lifecycleRef.current === 'active') {
          connectLiveWebSocket();
        }
      }, delayMs);
    };

    void (async () => {
      await syncVoiceBackendOriginFromDesktop();
      const forceRefresh = reconnectAttemptRef.current === 1;
      const idToken = await getFirebaseIdToken(forceRefresh);
      if (manualCloseWsRef.current || lifecycleRef.current !== 'active') {
        liveConnectingRef.current = false;
        return;
      }

      const params = new URLSearchParams({ tableId: activeTableIdRef.current });
      if (idToken) params.set('token', idToken);
      const wsUrl = resolveVoiceWsUrl(params);

      let fatalErrorCode: string | null = null;
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        // Guard against hung firewall/proxy handshakes leaving UI stuck on "connecting".
        wsConnectTimeoutRef.current = window.setTimeout(() => {
          if (wsRef.current === ws && !liveConnectedRef.current) {
            try {
              ws.close(4504, 'Connect timeout');
            } catch {
              // ignore
            }
          }
        }, 10000);

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data) as {
              type: string;
              code?: string;
              model?: string;
              data?: string;
              text?: string;
              state?: PosStatePayload;
              executedSummary?: string[];
              focusTableId?: string;
              uiDirectives?: UiCommandDirective[];
              message?: string;
            };

            if (msg.type === 'ready') {
              if (wsConnectTimeoutRef.current !== null) {
                window.clearTimeout(wsConnectTimeoutRef.current);
                wsConnectTimeoutRef.current = null;
              }
              backendMissingKeyRef.current = false;
              liveConnectingRef.current = false;
              liveConnectedRef.current = true;
              reconnectAttemptRef.current = 0;
              setLiveConnected(true);
              setVoiceMode('live');
              setVoiceModeDetail(`Gemini Live ສົດ (${msg.model || 'gemini-4-live'})`);
              isSpeakingRef.current = false;
              lastActivityAtRef.current = Date.now();
              if (shouldGreetOnReadyRef.current) {
                shouldGreetOnReadyRef.current = false;
                if (speakReplyRef.current) {
                  ws.send(
                    JSON.stringify({
                      type: 'text',
                      text: '[GREETING] ທັກທາຍເຈົ້າຂອງຮ້ານສັ້ນໆດ້ວຍພາສາລາວແທ້: ສະບາຍດີ ມີຫຍັງໃຫ້ຊ່ວຍບໍເຈົ້າ',
                    })
                  );
                } else {
                  appendChat([
                    {
                      id: `greet-${Date.now()}`,
                      role: 'assistant',
                      text: 'ສະບາຍດີ ມີຫຍັງໃຫ້ຊ່ວຍບໍເຈົ້າ',
                      timestamp: new Date().toLocaleTimeString('lo-LA', {
                        hour: '2-digit',
                        minute: '2-digit',
                      }),
                    },
                  ]);
                }
              }
            } else if (msg.type === 'audio' && msg.data) {
              liveTurnCompletedRef.current = false;
              if (speakReplyRef.current) {
                livePlayerRef.current?.enqueueBase64Pcm(msg.data);
              }
            } else if (msg.type === 'interrupted') {
              liveTurnCompletedRef.current = true;
              pendingStandbyRef.current = { pending: false };
              clearStandbyTimers();
              livePlayerRef.current?.interrupt();
              flushLiveTranscriptTurn();
            } else if (msg.type === 'inputTranscript' && msg.text) {
              liveInputTranscriptRef.current += msg.text;
              lastActivityAtRef.current = Date.now();
            } else if (msg.type === 'outputTranscript' && msg.text) {
              liveTurnCompletedRef.current = false;
              liveOutputTranscriptRef.current += msg.text;
              lastActivityAtRef.current = Date.now();
            } else if (msg.type === 'pos_update') {
              lastActivityAtRef.current = Date.now();
              onVoiceActivity?.();
              if (msg.state) onStateUpdate(msg.state);
              if (msg.uiDirectives && msg.uiDirectives.length > 0) {
                if (msg.uiDirectives.some((d) => d.openQrCheckout)) {
                  voiceOpenedQrRef.current = true;
                  awaitingClarificationRef.current = true;
                } else if (msg.uiDirectives.some((d) => d.openModal === 'none')) {
                  voiceOpenedQrRef.current = false;
                  awaitingClarificationRef.current = false;
                }
                applyVoicePanelDirectives(msg.uiDirectives);
                onUiDirectives?.(msg.uiDirectives);
              }
              if (msg.focusTableId) onSelectTableFromVoice(msg.focusTableId);
              if (msg.executedSummary && msg.executedSummary.length > 0) {
                liveSummaryRef.current = [...liveSummaryRef.current, ...msg.executedSummary];
              }
            } else if (msg.type === 'turnComplete') {
              liveTurnCompletedRef.current = true;
              lastActivityAtRef.current = Date.now();
              flushLiveTranscriptTurn();
              if (pendingStandbyRef.current.pending) {
                if (standbyGraceTimerRef.current !== null) {
                  window.clearTimeout(standbyGraceTimerRef.current);
                }
                standbyGraceTimerRef.current = window.setTimeout(() => {
                  tryCompletePendingStandby();
                }, 260);
              }
            } else if (msg.type === 'standby_requested') {
              const standbyText =
                'ຂອບໃຈ ມີຫຍັງລະບອກໄດ້ຕະຫຼອດ ຫຼື ຮ້ອງຊື່ກໍໄດ້ເດີ';
              pendingStandbyRef.current = {
                pending: true,
                customMessage: standbyText,
              };
              if (standbyMaxTimerRef.current !== null) {
                window.clearTimeout(standbyMaxTimerRef.current);
              }
              standbyMaxTimerRef.current = window.setTimeout(() => {
                if (pendingStandbyRef.current.pending && lifecycleRef.current === 'active') {
                  pendingStandbyRef.current = { pending: false };
                  enterStandby(false, standbyText);
                }
              }, 12000);
              tryCompletePendingStandby();
            } else if (msg.type === 'error') {
              liveConnectingRef.current = false;
              liveConnectedRef.current = false;
              setLiveConnected(false);
              if (
                msg.code === 'MISSING_KEY' ||
                msg.code === 'API_KEY_INVALID' ||
                msg.code === 'MODEL_NOT_FOUND' ||
                msg.code === 'LOCKED'
              ) {
                fatalErrorCode = msg.code;
                if (msg.code === 'MISSING_KEY') backendMissingKeyRef.current = true;
                setVoiceMode(msg.code === 'LOCKED' ? 'idle' : 'misconfigured');
                setVoiceModeDetail(msg.message || 'Backend ຍັງບໍ່ພ້ອມສຳລັບ Gemini Live');
                onNotify(msg.message || 'Gemini Live ຍັງບໍ່ພ້ອມ', 'error');
              } else {
                if (msg.message) onNotify(msg.message, 'info');
                setVoiceModeDetail(msg.message || 'ສາຍສຽງສົດຂັດຂ້ອງ');
              }
            } else if (msg.type === 'live_closed') {
              liveConnectingRef.current = false;
              liveConnectedRef.current = false;
              setLiveConnected(false);
            }
          } catch {
            // ignore parse error
          }
        };

        ws.onerror = () => {
          if (wsConnectTimeoutRef.current !== null) {
            window.clearTimeout(wsConnectTimeoutRef.current);
            wsConnectTimeoutRef.current = null;
          }
          liveConnectingRef.current = false;
          liveConnectedRef.current = false;
          setLiveConnected(false);
        };

        ws.onclose = (ev) => {
          if (wsConnectTimeoutRef.current !== null) {
            window.clearTimeout(wsConnectTimeoutRef.current);
            wsConnectTimeoutRef.current = null;
          }
          liveConnectingRef.current = false;
          liveConnectedRef.current = false;
          setLiveConnected(false);
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (fatalErrorCode || manualCloseWsRef.current || lifecycleRef.current !== 'active') {
            return;
          }
          if (ev.code === 4503) {
            backendMissingKeyRef.current = true;
            setVoiceMode('misconfigured');
            setVoiceModeDetail('Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY — ໃສ່ HTTPS Voice Backend URL');
            return;
          }
          if (ev.code === 4401 || ev.code === 4403) {
            setVoiceMode('fallback');
            setVoiceModeDetail('ກະລຸນາເຂົ້າສູ່ລະບົບ Firebase ຫຼື ຕໍ່ອາຍຸກ່ອນໃຊ້ Gemini Live');
            return;
          }
          scheduleReconnect('ສາຍ Gemini Live ຫຼຸດ');
        };
      } catch {
        liveConnectingRef.current = false;
        liveConnectedRef.current = false;
        setLiveConnected(false);
        scheduleReconnect('ບໍ່ສາມາດເຊື່ອມຕໍ່ WebSocket');
      }
    })();
  }, [
    appendChat,
    applyVoicePanelDirectives,
    clearReconnectTimer,
    clearStandbyTimers,
    enterStandby,
    flushLiveTranscriptTurn,
    onNotify,
    onSelectTableFromVoice,
    onStateUpdate,
    onUiDirectives,
    tryCompletePendingStandby,
  ]);

  // Instant automatic recovery when internet connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      if (lifecycleRef.current === 'active' && !liveConnectedRef.current && !manualCloseWsRef.current) {
        reconnectAttemptRef.current = 0;
        connectLiveWebSocket();
      } else {
        void checkVoiceBackendAndOsMic();
      }
    };
    const handleOffline = () => {
      if (lifecycleRef.current === 'active') {
        setVoiceMode('fallback');
        setVoiceModeDetail('ບໍ່ມີອິນເຕີເນັດ — ສະຫຼັບໄປໂໝດສຳຮອງພາຍໃນເຄື່ອງຊົ່ວຄາວ');
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearReconnectTimer();
    };
  }, [checkVoiceBackendAndOsMic, clearReconnectTimer, connectLiveWebSocket]);

  // Auto-sleep idle timer: keep conversation natural (60s in Quota Saver, 90s otherwise)
  useEffect(() => {
    if (lifecycle !== 'active') return;
    const timer = setInterval(() => {
      const idleLimitMs = filterConfigRef.current.quotaSaverMode ? 60000 : 90000;
      if (
        lifecycleRef.current === 'active' &&
        !processingRef.current &&
        !isSpeakingRef.current &&
        Date.now() - lastActivityAtRef.current > idleLimitMs
      ) {
        enterStandby(true);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [enterStandby, lifecycle]);

  const sendVoicePayload = useCallback(
    async (payload: {
      audioBase64?: string;
      mimeType?: string;
      textCommand?: string;
      enforceWakeWord?: boolean;
    }) => {
      if (onGuardLocked()) return;
      onVoiceActivity?.();

      // Instant zero-quota voice command to switch on Real-Time Gemini Live (e.g. "ເປິດໄລ້ສົດ")
      if (payload.textCommand && isOpenLiveVoiceCommand(payload.textCommand)) {
        const alreadyLive =
          lifecycleRef.current === 'active' &&
          liveConnectedRef.current &&
          !autoQuotaSaverRef.current;
        const replyMsg = alreadyLive
          ? 'ຕອນນີ້ຢູ່ໃນໂໝດ Live ສົດ (Real-Time) ແລ້ວເຈົ້າ'
          : 'ເປີດໂໝດ Live ສົດ (Real-Time) ໃຫ້ແລ້ວເຈົ້າ';
        const nowTime = new Date().toLocaleTimeString('lo-LA', {
          hour: '2-digit',
          minute: '2-digit',
        });
        appendChat([
          { id: `u-${Date.now()}`, role: 'user', text: payload.textCommand.trim(), timestamp: nowTime },
          {
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
            text: replyMsg,
            source: 'local',
            timestamp: nowTime,
          },
        ]);
        setQuotaStats((prev) => ({ ...prev, free: prev.free + 1 }));
        lastActivityAtRef.current = Date.now();
        awaitingClarificationRef.current = false;
        const ok = (await activateLiveFromVoiceRef.current?.()) ?? false;
        if (ok && speakReplyRef.current) {
          isSpeakingRef.current = true;
          playStreamingTts(replyMsg, replyLangRef.current || 'lo-LA').finally(() => {
            isSpeakingRef.current = false;
            lastActivityAtRef.current = Date.now();
          });
        }
        return;
      }

      setProcessing(true);

      const wasStandby = lifecycleRef.current === 'standby';
      const effectiveEnforceWake =
        Boolean(payload.enforceWakeWord) && !awaitingClarificationRef.current;

      const tryLocalFallback = (reason: string): boolean => {
        if (!payload.textCommand) return false;
        const local = parseLocalFallbackCommand(payload.textCommand);
        if (!local) return false;
        setVoiceMode('fallback');
        setVoiceModeDetail(`${reason} — ໃຊ້ຄຳສັ່ງສຳຮອງພາຍໃນເຄື່ອງ`);
        const nowTime = new Date().toLocaleTimeString('lo-LA', {
          hour: '2-digit',
          minute: '2-digit',
        });
        appendChat([
          { id: `u-${Date.now()}`, role: 'user', text: payload.textCommand, timestamp: nowTime },
          {
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
            text: local.replyLao,
            source: 'fallback',
            timestamp: nowTime,
          },
        ]);
        setQuotaStats((prev) => ({ ...prev, free: prev.free + 1 }));
        if (local.uiDirectives.length > 0) {
          applyVoicePanelDirectives(local.uiDirectives);
          onUiDirectives?.(local.uiDirectives);
        }
        if (speakReplyRef.current && local.replyLao) {
          isSpeakingRef.current = true;
          playStreamingTts(local.replyLao, replyLangRef.current || 'lo-LA').finally(() => {
            isSpeakingRef.current = false;
          });
        }
        if (local.standbyRequested) {
          closeLiveWebSocket(true);
          setLifecycle('standby');
          lifecycleRef.current = 'standby';
        }
        return true;
      };

      try {
        const sendVoiceCmd = async (forceRefresh: boolean) => {
          const headers = await buildAuthHeaders(
            { 'Content-Type': 'application/json' },
            forceRefresh
          );
          return fetch(resolveVoiceHttpUrl('/api/voice/command'), {
            method: 'POST',
            headers,
            body: JSON.stringify({
              ...payload,
              enforceWakeWord: effectiveEnforceWake,
              activeTableId: activeTableIdRef.current,
              activeModal: activeCheckoutModalRef.current || null,
              activeReportDraft: reportDraftRef.current || null,
              speakReply: speakReplyRef.current,
              history: chatHistoryRef.current
                .slice(-6)
                .map((m) => ({ role: m.role, text: m.text })),
            }),
          });
        };
        let res = await sendVoiceCmd(false);
        if (res.status === 401) {
          const refreshedRes = await sendVoiceCmd(true);
          if (refreshedRes.status !== 401 || refreshedRes.ok) {
            res = refreshedRes;
          }
        }
        const data = (await res.json()) as VoiceCommandResponse & {
          error?: string;
          code?: string;
          standbyRequested?: boolean;
        };
        if (!res.ok) {
          if (res.status === 429 || data.code === 'RATE_LIMITED') {
            wavCooldownUntilRef.current = Date.now() + 20000;
          }
          if (data.code === 'MISSING_KEY' || res.status === 503) {
            if (tryLocalFallback('Backend ຍັງບໍ່ໄດ້ຕັ້ງ GEMINI_API_KEY')) return;
          }
          if (res.status === 401) {
            if (tryLocalFallback('ສິດ Firebase ໝົດອາຍຸ ຫຼື ຕ້ອງເຂົ້າສູ່ລະບົບໃໝ່')) return;
            setVoiceMode('fallback');
            setVoiceModeDetail('ກະລຸນາເຂົ້າສູ່ລະບົບ Firebase ກ່ອນໃຊ້ຜູ້ຊ່ວຍສຽງ');
          }
          onNotify(data.error || 'ປະມວນຜົນຄຳສັ່ງສຽງບໍ່ສຳເລັດ', 'error');
          return;
        }

        if (effectiveEnforceWake && !data.wakeWordDetected) {
          wavCooldownUntilRef.current = Date.now() + 2000;
          return;
        }

        lastActivityAtRef.current = Date.now();
        awaitingClarificationRef.current = Boolean(data.needsClarification);

        const nowTime = new Date().toLocaleTimeString('lo-LA', {
          hour: '2-digit',
          minute: '2-digit',
        });
        const newMessages: VoiceChatMessage[] = [];
        if (data.transcript) {
          newMessages.push({
            id: `u-${Date.now()}`,
            role: 'user',
            text: data.transcript,
            timestamp: nowTime,
          });
        }
        if (data.replyLao) {
          const msgSource = data.source || (data.quotaUsed === false ? 'local' : 'gemini');
          if (msgSource === 'local' || msgSource === 'memory') {
            setQuotaStats((prev) => ({ ...prev, free: prev.free + 1 }));
          } else {
            setQuotaStats((prev) => ({ ...prev, ai: prev.ai + 1 }));
          }
          newMessages.push({
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
            text: data.replyLao,
            summary: data.executedSummary,
            needsClarification: data.needsClarification,
            source: msgSource,
            timestamp: nowTime,
          });
        }
        appendChat(newMessages);

        if (data.state) {
          onStateUpdate(data.state);
        }
        if (data.uiDirectives && data.uiDirectives.length > 0) {
          applyVoicePanelDirectives(data.uiDirectives);
          onUiDirectives?.(data.uiDirectives);
        }
        const focusAction = (data.actions || []).find(
          (a) =>
            a.type === 'SHOW_BILL' ||
            a.type === 'ADD_ITEM' ||
            a.type === 'TRANSFER_TABLE' ||
            a.type === 'CHECKOUT_TABLE' ||
            a.type === 'OPEN_SPLIT_PAYMENT' ||
            a.type === 'SPLIT_PAYMENT' ||
            a.type === 'RECORD_DEBT' ||
            a.type === 'CREATE_MENU_ITEM' ||
            a.type === 'SELECT_TABLE'
        );
        if (focusAction?.tableId) {
          onSelectTableFromVoice(focusAction.toTableId || focusAction.tableId);
        }

        const currentLang = replyLangRef.current || 'lo-LA';

        if (data.standbyRequested) {
          if (speakReplyRef.current && data.replyLao) {
            isSpeakingRef.current = true;
            await playStreamingTts(data.replyLao, currentLang).finally(() => {
              isSpeakingRef.current = false;
            });
          }
          closeLiveWebSocket();
          setLifecycle('standby');
          lifecycleRef.current = 'standby';
          return;
        }

        if (wasStandby && lifecycleRef.current === 'standby') {
          setLifecycle('active');
          lifecycleRef.current = 'active';
          if (autoQuotaSaverRef.current && hasBrowserSpeechRec) {
            setVoiceMode('saver');
            setVoiceModeDetail('ປະຢັດໂຄຕ້າອັດຕະໂນມັດ (ຟຣີກ່ອນ → AI ຄຳໃໝ່)');
          } else {
            connectLiveWebSocket();
          }
        }

        if (speakReplyRef.current && data.replyLao) {
          isSpeakingRef.current = true;
          playStreamingTts(data.replyLao, currentLang).finally(() => {
            isSpeakingRef.current = false;
            lastActivityAtRef.current = Date.now();
          });
        }
      } catch {
        if (!tryLocalFallback('ຂາດການເຊື່ອມຕໍ່ Backend')) {
          onNotify('ການເຊື່ອມຕໍ່ຄຳສັ່ງສຽງຂັດຂ້ອງ (ກວດ Backend ຫຼື ອິນເຕີເນັດ)', 'error');
        }
      } finally {
        setProcessing(false);
      }
    },
    [
      appendChat,
      applyVoicePanelDirectives,
      closeLiveWebSocket,
      connectLiveWebSocket,
      onGuardLocked,
      onNotify,
      onSelectTableFromVoice,
      onStateUpdate,
      onUiDirectives,
      onVoiceActivity,
    ]
  );

  // Start continuous browser SpeechRecognition as instant wake-word watcher in Standby
  const startStandbySpeechWatcher = useCallback(() => {
    const Win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = Win.SpeechRecognition || Win.webkitSpeechRecognition;
    if (!SR) return;

    stopSpeechRecognition();
    try {
      const rec = new SR();
      rec.lang = replyLangRef.current || 'lo-LA';
      rec.continuous = true;
      rec.interimResults = true;

      rec.onresult = (ev) => {
        if (processingRef.current || isSpeakingRef.current) return;
        speechRecFailedRef.current = false;
        const inFallbackActive =
          lifecycleRef.current === 'active' &&
          !liveConnectedRef.current &&
          (voiceModeRef.current === 'saver' ||
            voiceModeRef.current === 'fallback' ||
            voiceModeRef.current === 'misconfigured');
        if (lifecycleRef.current !== 'standby' && !inFallbackActive) return;

        let combined = '';
        let hasFinal = false;
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          combined += ev.results[i][0]?.transcript || '';
          if (ev.results[i].isFinal) hasFinal = true;
        }
        const text = combined.trim();
        if (!text) return;

        if (inFallbackActive) {
          lastActivityAtRef.current = Date.now();
          if (hasFinal) {
            void sendVoicePayload({ textCommand: text, enforceWakeWord: false });
          }
          return;
        }

        const name = assistantNameRef.current.trim().toLowerCase();
        const nameRoot = name.slice(0, Math.max(2, name.length - 1));
        const lower = text.toLowerCase();
        const isWakePhrase =
          (nameRoot && lower.includes(nameRoot)) ||
          /ໂຕະ|ກັບບ້ານ|ຊື້ກັບ|ບໍ່ນັ່ງ|ເຊັກບິນ|ໄລ່|ຄິດເງິນ|ຕິດໜີ້|ຈ່າຍ|ສ້າງ|ຕັ້ງຄ່າ|ຈໍ|ປະຫວັດ|ສະຫຼຸບ|ຍອດ|ບິນ|ເອົາ|ສັ່ງ|ເພີ່ມ|ລົງບິນ|ເປີດ|ເປິດ|ສະບາຍດີ|ປຸກ|ຕື່ນ|ໄດ້ຍິນ|ໄລ້\s*ສົດ|ໄລ\s*ສົດ|ໄລຟ໌?\s*ສົດ|ລາຍ\s*ສົດ|live|ສຽງ\s*ສົດ|real[\s-]*time|ຂໍ|ຊ່ວຍ/i.test(
            text
          );

        if (isWakePhrase && hasFinal) {
          // If Owner Voiceprint Filter is enabled & enrolled, verify speaker locally using pre-roll buffer (0 API cost)
          if (filterConfigRef.current.ownerFilterEnabled && ownerVoiceprintRef.current) {
            const preRoll = readPreRollSamples();
            const match = matchOwnerVoiceprint(
              preRoll,
              ownerVoiceprintRef.current,
              filterConfigRef.current.sensitivity
            );
            if (!match.matched && match.reason !== 'insufficient_speech') {
              showFilterNotice('ກັ່ນຕອງແລ້ວ: ບໍ່ແມ່ນສຽງເຈົ້າຂອງຮ້ານ');
              return;
            }
          }
          captureCapturingRef.current = false;
          captureChunksRef.current = [];
          void sendVoicePayload({ textCommand: text, enforceWakeWord: true });
        }
      };

      rec.onerror = (ev) => {
        const errCode = ev?.error || '';
        if (errCode && errCode !== 'no-speech' && errCode !== 'aborted') {
          speechRecFailedRef.current = true;
        }
      };

      rec.onend = () => {
        if (lifecycleRef.current !== 'off') {
          const retryMs = speechRecFailedRef.current ? 3000 : 400;
          setTimeout(() => {
            if (lifecycleRef.current !== 'off') {
              try {
                rec.start();
              } catch {
                // ignore
              }
            }
          }, retryMs);
        }
      };

      rec.start();
      speechRecRef.current = rec;
    } catch {
      speechRecFailedRef.current = true;
    }
  }, [sendVoicePayload, showFilterNotice, stopSpeechRecognition]);

  const startSharedAudioGraph = useCallback(
    async (oneShotOnly: boolean) => {
      stopAllAudioPipeline();
      manualOneShotModeRef.current = oneShotOnly;

      const stream = await openMicStreamWithFallback(selectedMicIdRef.current || undefined);
      streamRef.current = stream;
      const activeTrack = stream.getAudioTracks()[0];
      if (activeTrack?.label) {
        setMicVerifiedName(activeTrack.label);
      }
      setMicDiagStatus('granted');
      setMicDiagMessage(
        activeTrack?.label
          ? `ພ້ອມໃຊ້ງານ: ${activeTrack.label}`
          : 'ລະບົບເປີດໃຊ້ໄມໂຄຣໂຟນແລ້ວ'
      );
      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((list) => {
            setMicDevices(
              list
                .filter((d) => d.kind === 'audioinput')
                .map((d, i) => ({
                  deviceId: d.deviceId,
                  label: d.label || `ໄມໂຄຣໂຟນ ${i + 1}`,
                }))
            );
          })
          .catch(() => {});
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);

      // Gentle speech bandpass (80Hz - 4800Hz in optional noise-filter mode) keeps male/deep Lao voice fundamentals intact
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = filterConfigRef.current.quotaSaverMode ? 80 : 20;
      highpass.Q.value = 0.7;
      highpassRef.current = highpass;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = filterConfigRef.current.quotaSaverMode ? 4800 : 7800;
      lowpass.Q.value = 0.7;
      lowpassRef.current = lowpass;

      const gain = ctx.createGain();
      gain.gain.value = micBoostRef.current;
      gainNodeRef.current = gain;

      const processor = ctx.createScriptProcessor(2048, 1, 1);
      processorRef.current = processor;

      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      ringBufferRef.current.fill(0);
      ringWriteIdxRef.current = 0;
      ringFilledRef.current = false;
      captureChunksRef.current = [];
      captureCapturingRef.current = false;
      liveGateOpenUntilRef.current = 0;
      liveBurstChunksRef.current = [];
      liveBurstVerifyingRef.current = false;
      liveBurstAllowedRef.current = false;
      liveBurstBlockedUntilRef.current = 0;

      processor.onaudioprocess = (ev) => {
        if (lifecycleRef.current === 'off' && !manualOneShotModeRef.current) return;

        const inputData = ev.inputBuffer.getChannelData(0);
        const samples16k = downsampleFloat32To16k(inputData, ctx.sampleRate);
        const now = Date.now();
        const cfg = filterConfigRef.current;
        const enrolledVp = ownerVoiceprintRef.current;
        const ownerCheckActive = cfg.ownerFilterEnabled && Boolean(enrolledVp);

        const analysis = analyzeSpeechFrame(samples16k, noiseFloorRef.current);
        const rms = analysis.rms;

        setMicLevel(
          isSpeakingRef.current && lifecycleRef.current === 'standby'
            ? 0
            : Math.min(100, Math.round(rms * 360))
        );

        pushToRingBuffer(samples16k);

        // Update adaptive noise floor only during non-speech quiet frames
        if (!captureCapturingRef.current && !analysis.isSpeech) {
          noiseFloorRef.current = Math.max(
            0.005,
            Math.min(0.055, noiseFloorRef.current * 0.96 + rms * 0.04)
          );
        }

        // === ACTIVE LIVE WEBSOCKET STREAMING ===
        if (
          lifecycleRef.current === 'active' &&
          liveConnectedRef.current &&
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN
        ) {
          // In Real-Time Live mode (when Owner Voiceprint filter is off), stream mic audio continuously so Gemini Live hears every word & supports natural barge-in
          if ((!autoQuotaSaverRef.current || !cfg.quotaSaverMode) && !ownerCheckActive) {
            if (rms > 0.015) {
              lastActivityAtRef.current = now;
            }
            if (wsRef.current.bufferedAmount < 256 * 1024) {
              const b64 = float32ToInt16Base64(samples16k);
              wsRef.current.send(JSON.stringify({ audio: b64 }));
            }
            return;
          }

          // Ignore transient knocks/cars/music while Live WS stays open (0 streamed bytes!)
          if (now < liveBurstBlockedUntilRef.current) {
            return;
          }

          const gateCurrentlyOpen = now < liveGateOpenUntilRef.current;

          if (analysis.isSpeech && !isSpeakingRef.current) {
            if (ownerCheckActive && enrolledVp && !liveBurstAllowedRef.current) {
              // Buffer first ~200ms of speech burst to verify owner's voiceprint locally before streaming
              liveBurstVerifyingRef.current = true;
              liveBurstChunksRef.current.push(new Float32Array(samples16k));
              const bufferedLen = liveBurstChunksRef.current.reduce((s, c) => s + c.length, 0);
              if (bufferedLen >= 3200) {
                const mergedBurst = new Float32Array(bufferedLen);
                let off = 0;
                for (const c of liveBurstChunksRef.current) {
                  mergedBurst.set(c, off);
                  off += c.length;
                }
                const match = matchOwnerVoiceprint(mergedBurst, enrolledVp, cfg.sensitivity);
                liveBurstVerifyingRef.current = false;
                if (match.matched) {
                  liveBurstAllowedRef.current = true;
                  // Keep 1.4s trailing silence open so server VAD immediately detects end-of-turn
                  liveGateOpenUntilRef.current = now + 1400;
                  lastActivityAtRef.current = now;
                  for (const chunk of liveBurstChunksRef.current) {
                    wsRef.current.send(JSON.stringify({ audio: float32ToInt16Base64(chunk) }));
                  }
                  liveBurstChunksRef.current = [];
                } else {
                  liveBurstChunksRef.current = [];
                  liveBurstBlockedUntilRef.current = now + 650;
                  showFilterNotice('ກັ່ນຕອງແລ້ວ: ບໍ່ແມ່ນສຽງເຈົ້າຂອງຮ້ານ');
                }
              }
              return;
            }

            // Human speech allowed -> open/extend speech gate (1.4s tail avoids Live VAD hang)
            if (!gateCurrentlyOpen && !ownerCheckActive) {
              const preRollTail = readPreRollSamples();
              const leadLen = Math.min(preRollTail.length, 4000); // ~250ms crisp pre-onset lead
              if (leadLen > 0) {
                const leadSlice = preRollTail.subarray(preRollTail.length - leadLen);
                wsRef.current.send(JSON.stringify({ audio: float32ToInt16Base64(leadSlice) }));
              }
            }
            liveGateOpenUntilRef.current = now + 1400;
            lastActivityAtRef.current = now;
            wsRef.current.send(JSON.stringify({ audio: float32ToInt16Base64(samples16k) }));
            return;
          }

          if (gateCurrentlyOpen) {
            wsRef.current.send(JSON.stringify({ audio: float32ToInt16Base64(samples16k) }));
            return;
          }

          // Burst ended -> reset verification state for next utterance
          liveBurstAllowedRef.current = false;
          liveBurstVerifyingRef.current = false;
          liveBurstChunksRef.current = [];
          return;
        }

        if (processingRef.current || isSpeakingRef.current || liveConnectingRef.current) return;
        if (lifecycleRef.current === 'active' && voiceModeRef.current === 'reconnecting') return;

        // Keep idle timer alive when the owner is actively speaking in saver mode
        if (
          lifecycleRef.current === 'active' &&
          voiceModeRef.current === 'saver' &&
          analysis.isSpeech
        ) {
          lastActivityAtRef.current = now;
        }

        // === AUTO QUOTA-SAVER ZERO-WASTE PROTECTION ===
        // In Auto Quota-Saver mode (when browser SpeechRecognition is healthy) or Quota Saver standby,
        // avoid duplicate RMS-triggered WAV uploads. Automatically allow WAV wake-word fallback if SpeechRecognition fails!
        if (
          !manualOneShotModeRef.current &&
          ((lifecycleRef.current === 'standby' &&
            cfg.quotaSaverMode &&
            hasBrowserSpeechRec &&
            !speechRecFailedRef.current) ||
            (lifecycleRef.current === 'active' &&
              voiceModeRef.current === 'saver' &&
              hasBrowserSpeechRec &&
              !speechRecFailedRef.current))
        ) {
          return;
        }

        if (!captureCapturingRef.current && now < wavCooldownUntilRef.current) return;

        const triggerThreshold = Math.max(
          lifecycleRef.current === 'standby' ? 0.036 : 0.028,
          noiseFloorRef.current * 2.5
        );
        const triggersSpeech = cfg.quotaSaverMode
          ? analysis.isSpeech && rms > triggerThreshold * 0.85
          : rms > triggerThreshold;

        if (triggersSpeech) {
          silenceStartedAtRef.current = 0;
          voicedFrameCountRef.current += 1;
          if (!captureCapturingRef.current) {
            captureCapturingRef.current = true;
            captureStartedAtRef.current = now;
            voicedFrameCountRef.current = 1;
            setIsRecording(true);
            captureChunksRef.current = [readPreRollSamples(), new Float32Array(samples16k)];
          } else {
            captureChunksRef.current.push(new Float32Array(samples16k));
            if (now - captureStartedAtRef.current > 6500) {
              void finalizeWavCapture();
            }
          }
        } else if (captureCapturingRef.current) {
          captureChunksRef.current.push(new Float32Array(samples16k));
          if (!silenceStartedAtRef.current) {
            silenceStartedAtRef.current = now;
          } else if (now - silenceStartedAtRef.current > 380) {
            void finalizeWavCapture();
          }
        }
      };

      const finalizeWavCapture = async () => {
        if (!captureCapturingRef.current) return;
        captureCapturingRef.current = false;
        setIsRecording(false);
        const chunks = captureChunksRef.current;
        const voicedFrames = voicedFrameCountRef.current;
        captureChunksRef.current = [];
        voicedFrameCountRef.current = 0;
        const totalLen = chunks.reduce((s, c) => s + c.length, 0);

        if (manualOneShotModeRef.current) {
          manualOneShotModeRef.current = false;
          stopAllAudioPipeline();
        }

        const minFrames = filterConfigRef.current.quotaSaverMode ? 4 : 3;
        if (voicedFrames < minFrames || totalLen < 5000) {
          if (filterConfigRef.current.quotaSaverMode && totalLen >= 5000) {
            showFilterNotice('ກັ່ນຕອງແລ້ວ: ສຽງລົບກວນ/ສຽງເຄາະ');
          }
          return;
        }
        const merged = new Float32Array(totalLen);
        let off = 0;
        for (const c of chunks) {
          merged.set(c, off);
          off += c.length;
        }

        // Local Owner Voiceprint check before sending WAV to server (0 API cost!)
        const cfg = filterConfigRef.current;
        const enrolledVp = ownerVoiceprintRef.current;
        if (cfg.ownerFilterEnabled && enrolledVp) {
          const match = matchOwnerVoiceprint(merged, enrolledVp, cfg.sensitivity);
          if (!match.matched) {
            showFilterNotice('ກັ່ນຕອງແລ້ວ: ບໍ່ແມ່ນສຽງເຈົ້າຂອງຮ້ານ');
            return;
          }
        }

        const wavBase64 = encodeFloat32AsWavBase64(merged, 16000);
        await sendVoicePayload({
          audioBase64: wavBase64,
          mimeType: 'audio/wav',
          enforceWakeWord: lifecycleRef.current === 'standby',
        });
      };
    },
    [openMicStreamWithFallback, sendVoicePayload, showFilterNotice, stopAllAudioPipeline]
  );

  // Local 3-second Owner Voiceprint enrollment (100% browser DSP, zero API cost)
  const handleEnrollOwnerVoice = async () => {
    if (enrolling || onGuardLocked()) return;
    if (lifecycleRef.current === 'active') {
      closeLiveWebSocket();
      setLifecycle('standby');
      lifecycleRef.current = 'standby';
    }
    setEnrolling(true);
    setEnrollCountdown(3);
    let enrollStream: MediaStream | null = null;
    let enrollCtx: AudioContext | null = null;
    try {
      enrollStream = await openMicStreamWithFallback(selectedMicIdRef.current || undefined);
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      enrollCtx = new AudioCtx();
      if (enrollCtx.state === 'suspended') await enrollCtx.resume();

      const src = enrollCtx.createMediaStreamSource(enrollStream);
      const hp = enrollCtx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 230;
      const lp = enrollCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3400;
      const proc = enrollCtx.createScriptProcessor(2048, 1, 1);
      const mute = enrollCtx.createGain();
      mute.gain.value = 0;

      const recorded: Float32Array[] = [];
      proc.onaudioprocess = (ev) => {
        const ch = ev.inputBuffer.getChannelData(0);
        recorded.push(downsampleFloat32To16k(ch, enrollCtx!.sampleRate));
      };
      src.connect(hp);
      hp.connect(lp);
      lp.connect(proc);
      proc.connect(mute);
      mute.connect(enrollCtx.destination);

      for (const sec of [3, 2, 1]) {
        setEnrollCountdown(sec);
        await new Promise((r) => window.setTimeout(r, 1000));
      }

      proc.onaudioprocess = null;
      proc.disconnect();

      const totalLen = recorded.reduce((s, c) => s + c.length, 0);
      const merged = new Float32Array(totalLen);
      let off = 0;
      for (const c of recorded) {
        merged.set(c, off);
        off += c.length;
      }

      const vp = extractVoiceprint(merged, 8);
      if (!vp) {
        onNotify('ບັນທຶກບໍ່ຊັດເຈນ — ກະລຸນາເວົ້າດັງຂຶ້ນເລັກນ້ອຍແລ້ວລອງໃໝ່', 'error');
        return;
      }
      saveOwnerVoiceprint(vp);
      setOwnerVoiceprint(vp);
      setFilterConfig((prev) => ({ ...prev, ownerFilterEnabled: true }));
      onNotify('ຈື່ສຽງເຈົ້າຂອງຮ້ານຮຽບຮ້ອຍແລ້ວເຈົ້າ', 'success');
    } catch (err) {
      const info = describeMicError(err);
      setMicDiagStatus(info.status);
      setMicDiagMessage(info.message);
      onNotify(info.message, 'error');
    } finally {
      enrollStream?.getTracks().forEach((t) => t.stop());
      enrollCtx?.close().catch(() => {});
      setEnrolling(false);
      setEnrollCountdown(0);
    }
  };

  const handleClearOwnerVoice = () => {
    clearOwnerVoiceprint();
    setOwnerVoiceprint(null);
    setFilterConfig((prev) => ({ ...prev, ownerFilterEnabled: false }));
    onNotify('ລຶບສຽງເຈົ້າຂອງຮ້ານແລ້ວ', 'info');
  };

  const handleTogglePersistentLive = async () => {
    if (onGuardLocked()) return;
    if (lifecycle !== 'off') {
      setLifecycle('off');
      lifecycleRef.current = 'off';
      stopAllAudioPipeline();
      return;
    }

    try {
      await startSharedAudioGraph(false);
      isSpeakingRef.current = false;
      lastActivityAtRef.current = Date.now();
      setLifecycle('active');
      lifecycleRef.current = 'active';
      if (autoQuotaSaverRef.current && hasBrowserSpeechRec) {
        shouldGreetOnReadyRef.current = false;
        setVoiceMode('saver');
        setVoiceModeDetail('ປະຢັດໂຄຕ້າອັດຕະໂນມັດ (ຟຣີກ່ອນ → AI ຄຳໃໝ່)');
        startStandbySpeechWatcher();
        const greetMsg = 'ສະບາຍດີ ມີຫຍັງໃຫ້ບໍລິການບໍເຈົ້າ';
        appendChat([
          {
            id: `greet-${Date.now()}`,
            role: 'assistant',
            text: greetMsg,
            timestamp: new Date().toLocaleTimeString('lo-LA', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
        ]);
        if (speakReplyRef.current) {
          isSpeakingRef.current = true;
          playStreamingTts(greetMsg, 'lo-LA').finally(() => {
            isSpeakingRef.current = false;
            lastActivityAtRef.current = Date.now();
          });
        }
      } else {
        // Real-Time Live mode: let Gemini Live speak the greeting natively right after WS ready (instant barge-in, zero TTS deadlock)
        stopSpeechRecognition();
        shouldGreetOnReadyRef.current = true;
        connectLiveWebSocket();
      }
    } catch (err) {
      shouldGreetOnReadyRef.current = false;
      const info = describeMicError(err);
      setMicDiagStatus(info.status);
      setMicDiagMessage(info.message);
      onNotify(info.message, 'error');
      setLifecycle('off');
      lifecycleRef.current = 'off';
      stopAllAudioPipeline();
    }
  };

  // Keep browser SpeechRecognition active ONLY when needed (standby / saver / fallback),
  // and release the mic cleanly while Gemini Live WebSocket is connected.
  useEffect(() => {
    const needsWatcher =
      lifecycle === 'standby' ||
      (lifecycle === 'active' &&
        !liveConnected &&
        (voiceMode === 'saver' || voiceMode === 'fallback' || voiceMode === 'misconfigured'));
    if (needsWatcher) {
      startStandbySpeechWatcher();
    } else if (lifecycle === 'active' && liveConnected) {
      stopSpeechRecognition();
    }
  }, [lifecycle, liveConnected, voiceMode, startStandbySpeechWatcher, stopSpeechRecognition]);

  useEffect(() => {
    activateLiveFromVoiceRef.current = async () => {
      if (onGuardLocked()) return false;
      const wasSaver = autoQuotaSaverRef.current;
      autoQuotaSaverRef.current = false;
      if (wasSaver && onSaveVoiceConfig) {
        void onSaveVoiceConfig({ autoQuotaSaver: false });
      }
      lastActivityAtRef.current = Date.now();
      if (lifecycleRef.current === 'active') {
        if (!liveConnectedRef.current && !liveConnectingRef.current) {
          connectLiveWebSocket();
        }
        return true;
      }
      if (lifecycleRef.current === 'standby') {
        if (!streamRef.current) {
          try {
            await startSharedAudioGraph(false);
          } catch (err) {
            const info = describeMicError(err);
            setMicDiagStatus(info.status);
            setMicDiagMessage(info.message);
            onNotify(info.message, 'error');
            setLifecycle('off');
            lifecycleRef.current = 'off';
            stopAllAudioPipeline();
            return false;
          }
        }
        stopSpeechRecognition();
        isSpeakingRef.current = false;
        shouldGreetOnReadyRef.current = true;
        setLifecycle('active');
        lifecycleRef.current = 'active';
        connectLiveWebSocket();
        return true;
      }
      try {
        await startSharedAudioGraph(false);
        stopSpeechRecognition();
        isSpeakingRef.current = false;
        shouldGreetOnReadyRef.current = true;
        setLifecycle('active');
        lifecycleRef.current = 'active';
        connectLiveWebSocket();
        return true;
      } catch (err) {
        shouldGreetOnReadyRef.current = false;
        const info = describeMicError(err);
        setMicDiagStatus(info.status);
        setMicDiagMessage(info.message);
        onNotify(info.message, 'error');
        setLifecycle('off');
        lifecycleRef.current = 'off';
        stopAllAudioPipeline();
        return false;
      }
    };
  }, [
    connectLiveWebSocket,
    describeMicError,
    onGuardLocked,
    onNotify,
    onSaveVoiceConfig,
    startSharedAudioGraph,
    stopAllAudioPipeline,
    stopSpeechRecognition,
  ]);

  const handleToggleManualRecord = async () => {
    if (onGuardLocked()) return;
    if (manualOneShotModeRef.current || isRecording) {
      manualOneShotModeRef.current = false;
      stopAllAudioPipeline();
      return;
    }
    try {
      await startSharedAudioGraph(true);
      setIsRecording(true);
    } catch (err) {
      const info = describeMicError(err);
      setMicDiagStatus(info.status);
      setMicDiagMessage(info.message);
      onNotify(info.message, 'error');
      stopAllAudioPipeline();
    }
  };

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    const cmd = textInput.trim();
    setTextInput('');
    await sendVoicePayload({ textCommand: cmd, enforceWakeWord: false });
  };

  const handleUpdateVoiceOrLang = async (patch: {
    assistantVoice?: 'Kore' | 'Zephyr' | 'Puck' | 'Charon';
    assistantReplyLanguage?: ReplyLanguageCode;
    voiceSpeakReply?: boolean;
    autoQuotaSaver?: boolean;
  }) => {
    if (onGuardLocked() || !onSaveVoiceConfig || savingConfig) return;
    setSavingConfig(true);
    try {
      await onSaveVoiceConfig(patch);
      if (patch.autoQuotaSaver !== undefined) {
        autoQuotaSaverRef.current = patch.autoQuotaSaver;
        if (lifecycleRef.current === 'active') {
          if (patch.autoQuotaSaver && hasBrowserSpeechRec) {
            closeLiveWebSocket();
            setVoiceMode('saver');
            setVoiceModeDetail('ປະຢັດໂຄຕ້າອັດຕະໂນມັດ (ຟຣີກ່ອນ → AI ຄຳໃໝ່)');
          } else {
            connectLiveWebSocket();
          }
        }
        return;
      }
      if (lifecycleRef.current === 'active' && !autoQuotaSaverRef.current) {
        closeLiveWebSocket();
        window.setTimeout(() => {
          if (lifecycleRef.current === 'active' && !autoQuotaSaverRef.current) {
            connectLiveWebSocket();
          }
        }, 120);
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const currentLangOption =
    REPLY_LANGUAGE_OPTIONS.find((l) => l.code === assistantReplyLanguage) ||
    REPLY_LANGUAGE_OPTIONS[0];

  const handleQuickMicToggle = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onGuardLocked()) return;
    if (isRecording || manualOneShotModeRef.current) {
      manualOneShotModeRef.current = false;
      stopAllAudioPipeline();
      return;
    }
    if (lifecycle === 'active') {
      setLifecycle('off');
      lifecycleRef.current = 'off';
      stopAllAudioPipeline();
      return;
    }
    if (lifecycle === 'standby') {
      setLifecycle('active');
      lifecycleRef.current = 'active';
      lastActivityAtRef.current = Date.now();
      if (autoQuotaSaverRef.current && hasBrowserSpeechRec && !speechRecFailedRef.current) {
        setVoiceMode('saver');
        setVoiceModeDetail('ປະຢັດໂຄຕ້າອັດຕະໂນມັດ (ຟຣີກ່ອນ → AI ຄຳໃໝ່)');
      } else {
        connectLiveWebSocket();
      }
      return;
    }
    await handleTogglePersistentLive();
  };

  const isMicOpen = isRecording || lifecycle === 'active';

  const triggerButton = (
    <div
      className={`relative inline-flex items-center gap-1.5 rounded-xl border px-1.5 py-1 transition-all whitespace-nowrap shrink-0 ${
        isMicOpen
          ? 'border-emerald-500 bg-emerald-600 text-white shadow-sm'
          : lifecycle === 'standby'
            ? 'border-amber-400 bg-amber-50 text-amber-900'
            : popoverOpen
              ? 'border-slate-800 bg-slate-900 text-white'
              : 'border-slate-300 bg-white text-slate-800'
      }`}
    >
      {/* Direct Mic On/Off Toggle Icon */}
      <button
        type="button"
        onClick={(e) => void handleQuickMicToggle(e)}
        disabled={isLocked}
        title={
          isMicOpen
            ? 'ໄມເປີດຢູ່ — ກົດເພື່ອປິດໄມ'
            : lifecycle === 'standby'
              ? 'ໄມພັກຢູ່ — ກົດເພື່ອເປີດໄມຕໍ່'
              : 'ໄມປິດຢູ່ — ກົດເພື່ອເປີດສັ່ງສຽງສົດ'
        }
        aria-label={isMicOpen ? 'ປິດໄມໂຄຣໂຟນ' : 'ເປີດໄມໂຄຣໂຟນ'}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-60 ${
          isMicOpen
            ? 'bg-white/20 text-white hover:bg-white/30'
            : lifecycle === 'standby'
              ? 'bg-amber-200/70 text-amber-900 hover:bg-amber-200'
              : popoverOpen
                ? 'bg-white/10 text-rose-300 hover:bg-white/20'
                : 'bg-rose-50 text-rose-600 hover:bg-rose-100'
        }`}
      >
        {isMicOpen ? (
          <Mic className={`h-4 w-4 ${isRecording ? 'animate-pulse' : ''}`} />
        ) : (
          <MicOff className="h-4 w-4" />
        )}
      </button>

      {/* Assistant Name + Small Popup Button Directly Underneath */}
      <div className="flex min-w-0 flex-col items-start justify-center leading-tight pr-0.5">
        <div className="flex items-center gap-1">
          <span className="max-w-[110px] truncate text-[11px] font-bold sm:max-w-[130px]">
            {assistantName}
          </span>
          <span
            className={`rounded px-1 py-0.5 text-[9px] font-bold leading-none ${
              isMicOpen || popoverOpen
                ? 'bg-white/20 text-white'
                : lifecycle === 'standby'
                  ? 'bg-amber-200/80 text-amber-900'
                  : 'bg-slate-100 text-slate-600'
            }`}
          >
            {currentLangOption.short}
          </span>
          {reportDraft && (
            <span
              className="h-2 w-2 rounded-full bg-amber-400 shrink-0"
              title="ມີຮ່າງລາຍງານພ້ອມເປີດເບິ່ງ"
            />
          )}
          {(filterConfig.quotaSaverMode || (filterConfig.ownerFilterEnabled && ownerVoiceprint)) && (
            <ShieldCheck
              className={`h-3 w-3 shrink-0 ${
                isMicOpen || popoverOpen ? 'text-emerald-200' : 'text-emerald-600'
              }`}
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          title={popoverOpen ? 'ປິດໜ້າປັອບອັບຜູ້ຊ່ວຍ' : 'ເປີດໜ້າປັອບອັບຜູ້ຊ່ວຍ'}
          aria-label={popoverOpen ? 'ປິດປັອບອັບຜູ້ຊ່ວຍ' : 'ເປີດປັອບອັບຜູ້ຊ່ວຍ'}
          className={`mt-0.5 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-semibold transition-colors ${
            isMicOpen || popoverOpen
              ? 'bg-white/15 text-white hover:bg-white/25'
              : lifecycle === 'standby'
                ? 'bg-amber-100 text-amber-900 hover:bg-amber-200/80'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
          }`}
        >
          <span>{popoverOpen ? 'ປິດປັອບອັບ' : 'ເປີດປັອບອັບ'}</span>
          {popoverOpen ? (
            <ChevronUp className="h-2.5 w-2.5 shrink-0" />
          ) : (
            <ChevronDown className="h-2.5 w-2.5 shrink-0" />
          )}
        </button>
      </div>
    </div>
  );

  const voiceSettingsSections = (
    <>
      {/* Section 1: Voice Style + Target Reply Language Pre-Settings */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Volume2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>1. ເລືອກສຽງເວົ້າຂອງເຄົາເຕີ້</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {VOICE_STYLE_OPTIONS.map((v) => (
              <button
                key={v.key}
                type="button"
                disabled={savingConfig || isLocked}
                onClick={() => handleUpdateVoiceOrLang({ assistantVoice: v.key })}
                className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                  assistantVoice === v.key
                    ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-emerald-600" />
              <span>2. ພາສາທີ່ໃຫ້ເຄົາເຕີ້ແປ &amp; ອອກສຽງຕອບກັບ</span>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {REPLY_LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                disabled={savingConfig || isLocked}
                onClick={() => handleUpdateVoiceOrLang({ assistantReplyLanguage: opt.code })}
                className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-medium transition-colors ${
                  assistantReplyLanguage === opt.code
                    ? 'border-emerald-600 bg-emerald-600 font-bold text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.label.split(' ')[0]}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            ເມື່ອເວົ້າພາສາລາວເຂົ້າໄປ ລະບົບຈະແປ ແລະ ອອກສຽງເປັນ{' '}
            <strong className="text-slate-800">{currentLangOption.label}</strong>
          </p>
        </div>
      </div>

      {/* Section 1.5: Quota Saver / Noisy Shop Filter + Optional Owner Voiceprint */}
      <div className="mt-3 space-y-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={filterConfig.quotaSaverMode}
            onChange={(e) =>
              setFilterConfig((prev) => ({
                ...prev,
                quotaSaverMode: e.target.checked,
              }))
            }
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>ໂໝດປະຢັດໂຄຕ້າ / ຮ້ານສຽງດັງ</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
              ກັ່ນຕອງສຽງລົດ, ເພງ ແລະ ສຽງເຄາະກໍ່ສ້າງ · ປິດການສົ່ງສຽງສຳຮອງຕອນ Standby · ພັກ 60 ວິນາທີ
            </p>
            {filterConfig.quotaSaverMode && !hasBrowserSpeechRec && (
              <p className="mt-1 text-[10px] text-amber-700">
                Browser ນີ້ບໍ່ຮອງຮັບການຈັບຊື່ອັດຕະໂນມັດຕອນພັກ — ແນະນຳໃຊ້ Chrome/Edge ຫຼື ກົດປຸ່ມ “ປຸກ”.
              </p>
            )}
          </div>
        </label>

        <div className="border-t border-emerald-200/60 pt-2.5">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={filterConfig.ownerFilterEnabled}
              onChange={(e) =>
                setFilterConfig((prev) => ({
                  ...prev,
                  ownerFilterEnabled: e.target.checked,
                }))
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <UserCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>ຈື່ສຽງເຈົ້າຂອງຮ້ານ (ບໍ່ເຕັກ = ໃຊ້ທົ່ວໄປ)</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
                ກວດສຽງໃນເຄື່ອງຟຣີກ່ອນສົ່ງ API — ສຽງຄົນອື່ນ ແລະ ສຽງລົບກວນຈະບໍ່ຖືກສົ່ງໄປຕັດໂຄຕ້າ
              </p>
            </div>
          </label>

          <div className="mt-2 pl-6 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={enrolling || isLocked}
                onClick={handleEnrollOwnerVoice}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
              >
                <Mic className={`h-3.5 w-3.5 ${enrolling ? 'animate-pulse text-red-600' : 'text-emerald-600'}`} />
                {enrolling
                  ? `ກຳລັງຈື່ສຽງ... (${enrollCountdown}s)`
                  : ownerVoiceprint
                    ? 'ບັນທຶກສຽງໃໝ່ (3s)'
                    : 'ບັນທຶກສຽງເຈົ້າຂອງ (3s)'}
              </button>

              {ownerVoiceprint && (
                <>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-[10px] font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" />
                    ຈື່ສຽງແລ້ວ
                  </span>
                  <button
                    type="button"
                    onClick={handleClearOwnerVoice}
                    title="ລຶບສຽງເຈົ້າຂອງຮ້ານ"
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>

            {enrolling && (
              <p className="text-[11px] font-medium text-emerald-800">
                ກະລຸນາເວົ້າຕາມປົກກະຕິ ເຊັ່ນ “ສະບາຍດີ ເປີດຮ້ານແລ້ວເຈົ້າ” ຫຼື ນັບ 1 ຫາ 5...
              </p>
            )}

            {!ownerVoiceprint && filterConfig.ownerFilterEnabled && !enrolling && (
              <p className="text-[11px] text-amber-700">
                ຍັງບໍ່ໄດ້ບັນທຶກສຽງເຈົ້າຂອງ — ກົດປຸ່ມດ້ານເທິງເພື່ອເລີ່ມຈື່ສຽງ
              </p>
            )}

            {ownerVoiceprint && filterConfig.ownerFilterEnabled && (
              <div className="flex items-center gap-1 text-[10px]">
                <span className="text-slate-500 mr-1">ຄວາມເຂັ້ມງວດ:</span>
                {(
                  [
                    ['relaxed', 'ຜ່ອນຜັນ'],
                    ['balanced', 'ປານກາງ'],
                    ['strict', 'ເຂັ້ມງວດ'],
                  ] as Array<[VoiceprintSensitivity, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setFilterConfig((prev) => ({ ...prev, sensitivity: key }))
                    }
                    className={`rounded-md border px-2 py-0.5 font-medium transition-colors ${
                      filterConfig.sensitivity === key
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {filterNotice && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
            {filterNotice}
          </div>
        )}
      </div>
    </>
  );

  const liveActionButtons = (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={isLocked}
        onClick={handleTogglePersistentLive}
        className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
          lifecycle === 'active'
            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
            : lifecycle === 'standby'
              ? 'border border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
              : 'bg-slate-900 text-white hover:bg-slate-800'
        } disabled:opacity-60`}
      >
        {lifecycle === 'active' ? (
          <>
            <Zap className="h-3.5 w-3.5" />
            {liveConnected
              ? 'ກຳລັງສົນທະນາສົດ (ກົດປິດ)'
              : voiceMode === 'connecting' || voiceMode === 'reconnecting'
                ? 'ກຳລັງເຊື່ອມຕໍ່ Live...'
                : 'ກຳລັງຟັງຕະຫຼອດ (ກົດປິດ)'}
          </>
        ) : lifecycle === 'standby' ? (
          <>
            <Moon className="h-3.5 w-3.5" />
            ໂໝດພັກ · ເອີ້ນ “{assistantName}”
          </>
        ) : (
          <>
            <Radio className="h-3.5 w-3.5" />
            ເປີດສັ່ງສຽງສົດ (Real-Time)
          </>
        )}
      </button>

      {lifecycle === 'active' && (
        <button
          type="button"
          onClick={() => enterStandby(false)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Moon className="h-3.5 w-3.5 text-amber-600" />
          ພັກ
        </button>
      )}

      {lifecycle === 'standby' && (
        <button
          type="button"
          onClick={() => {
            setLifecycle('active');
            lifecycleRef.current = 'active';
            lastActivityAtRef.current = Date.now();
            connectLiveWebSocket();
          }}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <Zap className="h-3.5 w-3.5" />
          ປຸກ
        </button>
      )}

      {lifecycle === 'off' && (
        <button
          type="button"
          disabled={processing || isLocked}
          onClick={handleToggleManualRecord}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
            isRecording
              ? 'border-red-600 bg-red-600 text-white'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
          } disabled:opacity-60`}
        >
          {isRecording ? (
            <>
              <MicOff className="h-3.5 w-3.5" />
              ຢຸດຟັງ
            </>
          ) : (
            <>
              <Mic className="h-3.5 w-3.5 text-emerald-600" />
              {processing ? 'ກຳລັງຕອບ...' : 'ກົດເວົ້າ 1 ຄັ້ງ'}
            </>
          )}
        </button>
      )}
    </div>
  );

  const voiceModeStatusBar = (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-medium ${
        voiceMode === 'live' || voiceMode === 'saver'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : voiceMode === 'connecting' || voiceMode === 'reconnecting'
            ? 'border-blue-200 bg-blue-50 text-blue-900'
            : voiceMode === 'misconfigured'
              ? 'border-red-200 bg-red-50 text-red-900'
              : voiceMode === 'fallback'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            voiceMode === 'live'
              ? 'bg-emerald-500 animate-pulse'
              : voiceMode === 'saver'
                ? 'bg-emerald-600'
                : voiceMode === 'connecting' || voiceMode === 'reconnecting'
                  ? 'bg-blue-500 animate-pulse'
                  : voiceMode === 'misconfigured'
                    ? 'bg-red-500'
                    : voiceMode === 'fallback'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
          }`}
        />
        <span className="truncate">
          {voiceMode === 'saver'
            ? `ປະຢັດໂຄຕ້າ (ຟຣີກ່ອນ → AI ຄຳໃໝ່)${quotaStats.free + quotaStats.ai > 0 ? ` · ຟຣີ ${quotaStats.free} / AI ${quotaStats.ai}` : ''}`
            : autoQuotaSaver && hasBrowserSpeechRec && voiceMode === 'idle'
              ? `ພ້ອມແບບປະຢັດໂຄຕ້າ${quotaStats.free + quotaStats.ai > 0 ? ` · ຟຣີ ${quotaStats.free} / AI ${quotaStats.ai}` : ''}`
              : voiceModeDetail ||
                (voiceMode === 'live'
                  ? 'Gemini Live ສົດ (Two-Way Audio)'
                  : voiceMode === 'fallback'
                    ? 'ໂໝດສຳຮອງ (Web Speech + TTS — ບໍ່ແມ່ນ Live ສົດ)'
                    : 'ພ້ອມເຊື່ອມຕໍ່ Gemini Live')}
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onSaveVoiceConfig && hasBrowserSpeechRec && (
          <button
            type="button"
            disabled={savingConfig || isLocked}
            onClick={() => void handleUpdateVoiceOrLang({ autoQuotaSaver: !autoQuotaSaver })}
            className="rounded-md border border-current/20 bg-white/80 px-2 py-0.5 text-[10px] font-semibold hover:bg-white disabled:opacity-50 whitespace-nowrap"
            title="ສະຫຼັບລະຫວ່າງ ໂໝດປະຢັດໂຄຕ້າ (ຟຣີກ່ອນ) ກັບ Live ສົດຕະຫຼອດ"
          >
            {autoQuotaSaver ? 'ສະຫຼັບ Live ສົດ' : 'ສະຫຼັບປະຢັດໂຄຕ້າ'}
          </button>
        )}
        {typeof window !== 'undefined' && window.desktopAPI?.setVoiceBackendUrl && (
          <button
            type="button"
            onClick={() => setShowDesktopVoiceConfig((v) => !v)}
            className="rounded-md border border-current/20 bg-white/80 px-2 py-0.5 text-[10px] font-semibold hover:bg-white whitespace-nowrap"
          >
            ຕັ້ງຄ່າ Backend
          </button>
        )}
        {(voiceMode === 'fallback' || voiceMode === 'misconfigured') && (
          <button
            type="button"
            onClick={() => {
              backendMissingKeyRef.current = false;
              reconnectAttemptRef.current = 0;
              void checkVoiceBackendAndOsMic();
              if (lifecycleRef.current === 'active') connectLiveWebSocket();
            }}
            className="rounded-md border border-current/20 bg-white/80 px-2 py-0.5 text-[10px] font-semibold hover:bg-white"
          >
            ລອງໃໝ່
          </button>
        )}
      </div>
    </div>
  );

  const voiceActionControls = (
    <div className="space-y-2.5">

      {showDesktopVoiceConfig && typeof window !== 'undefined' && window.desktopAPI?.setVoiceBackendUrl && (
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 text-[11px]">
          <div className="font-semibold text-slate-800">
            Production Voice Backend URL (HTTPS — ບໍ່ເກັບ GEMINI_API_KEY ໃນເຄື່ອງ)
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">
            ຕ້ອງໃຊ້ URL ຂອງ Cloud Run Backend ທີ່ Deploy ຕັ້ງຄ່າ <code className="font-mono">GEMINI_API_KEY</code> ແລ້ວ (ຕົວຢ່າງ <code className="font-mono">https://mini-hot-pot-backend-xxxx.run.app</code>) — <strong>ບໍ່ແມ່ນ</strong> ລິ້ງໜ້າ Preview ຂອງ AI Studio.
          </p>
          <div className="flex items-center gap-1.5">
            <input
              type="url"
              value={desktopVoiceUrlInput}
              onChange={(e) => setDesktopVoiceUrlInput(e.target.value)}
              placeholder="https://your-backend.run.app"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={savingDesktopVoiceUrl}
              onClick={async () => {
                if (!window.desktopAPI?.setVoiceBackendUrl) return;
                setSavingDesktopVoiceUrl(true);
                try {
                  const res = await window.desktopAPI.setVoiceBackendUrl(desktopVoiceUrlInput.trim());
                  setConfiguredVoiceBackendOrigin(res.voiceBackendUrl);
                  backendMissingKeyRef.current = false;
                  reconnectAttemptRef.current = 0;
                  setShowDesktopVoiceConfig(false);
                  onNotify(
                    res.voiceBackendUrl
                      ? `ບັນທຶກ Voice Backend ແລ້ວ: ${res.voiceBackendUrl}`
                      : 'ກັບໄປໃຊ້ Local Mode ແລ້ວ',
                    'success'
                  );
                  await checkVoiceBackendAndOsMic();
                  if (lifecycleRef.current === 'active') connectLiveWebSocket();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'ບັນທຶກ URL ບໍ່ສຳເລັດ', 'error');
                } finally {
                  setSavingDesktopVoiceUrl(false);
                }
              }}
              className="shrink-0 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {savingDesktopVoiceUrl ? 'ກຳລັງບັນທຶກ...' : 'ບັນທຶກ'}
            </button>
            <button
              type="button"
              disabled={savingDesktopVoiceUrl}
              onClick={async () => {
                if (!window.desktopAPI?.setVoiceBackendUrl) return;
                setSavingDesktopVoiceUrl(true);
                try {
                  setDesktopVoiceUrlInput('');
                  const res = await window.desktopAPI.setVoiceBackendUrl('');
                  setConfiguredVoiceBackendOrigin(res.voiceBackendUrl);
                  backendMissingKeyRef.current = false;
                  reconnectAttemptRef.current = 0;
                  setShowDesktopVoiceConfig(false);
                  onNotify('ລຶບລິ້ງ Backend ແລ້ວ — ກັບໄປໃຊ້ Local Mode', 'success');
                  await checkVoiceBackendAndOsMic();
                  if (lifecycleRef.current === 'active') connectLiveWebSocket();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'ລຶບ URL ບໍ່ສຳເລັດ', 'error');
                } finally {
                  setSavingDesktopVoiceUrl(false);
                }
              }}
              className="shrink-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              ລຶບລິ້ງ
            </button>
          </div>
        </div>
      )}

      {/* Microphone Permission Check & Live Test Bar */}
      <div
        className={`rounded-xl border px-3 py-2 text-xs transition-colors ${
          micDiagStatus === 'granted'
            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
            : micDiagStatus === 'denied' ||
                micDiagStatus === 'no_device' ||
                micDiagStatus === 'unsupported'
              ? 'border-red-200 bg-red-50/80 text-red-900'
              : micDiagStatus === 'busy' || micDiagStatus === 'iframe_blocked'
                ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                : 'border-slate-200 bg-slate-50/80 text-slate-800'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                micDiagStatus === 'granted'
                  ? 'bg-emerald-500'
                  : micDiagStatus === 'testing'
                    ? 'bg-blue-500 animate-pulse'
                    : micDiagStatus === 'denied' ||
                        micDiagStatus === 'no_device' ||
                        micDiagStatus === 'unsupported'
                      ? 'bg-red-500'
                      : 'bg-amber-500'
              }`}
            />
            <span className="font-semibold truncate">
              {micDiagStatus === 'granted'
                ? `ໄມພ້ອມໃຊ້ງານ${micVerifiedName ? `: ${micVerifiedName}` : ''}`
                : micDiagStatus === 'testing'
                  ? 'ກຳລັງກວດ & ທົດສອບໄມ...'
                  : micDiagStatus === 'denied'
                    ? osMicStatus === 'denied'
                      ? 'Windows ຍັງປິດສິດໄມໂຄຣໂຟນ'
                      : 'ຍັງບໍ່ໄດ້ອະນຸຍາດໄມໂຄຣໂຟນ'
                    : micDiagStatus === 'iframe_blocked'
                      ? 'ໜ້າ Preview ບລັອກສິດໄມ'
                      : micDiagStatus === 'no_device'
                        ? 'ບໍ່ພົບໄມໂຄຣໂຟນ'
                        : micDiagStatus === 'busy'
                          ? 'ໄມຕິດຂັດ / ຖືກໃຊ້ຢູ່'
                          : micDiagStatus === 'unsupported'
                            ? 'ອຸປະກອນບໍ່ຮອງຮັບໄມ'
                            : 'ກວດສອບໄມໂຄຣໂຟນ'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {window.desktopAPI?.openMicSettings && (micDiagStatus === 'denied' || osMicStatus === 'denied') && (
              <button
                type="button"
                onClick={() => void window.desktopAPI?.openMicSettings?.()}
                className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-white px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50"
              >
                ຕັ້ງຄ່າໄມ Windows
              </button>
            )}
            <button
              type="button"
              disabled={isLocked}
              onClick={() => void handleCheckAndTestMic()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${testingMic ? 'animate-spin text-blue-600' : 'text-emerald-600'}`} />
              {testingMic ? 'ຢຸດທົດສອບ' : 'ກວດໄມ / ເປີດສິດ'}
            </button>
          </div>
        </div>

        {testingMic && (
          <div className="mt-1.5 flex items-center gap-2">
            <span className="text-[10px] text-slate-600 shrink-0">ລະດັບສຽງ:</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-white border border-slate-200">
              <div
                className="h-full bg-emerald-500 transition-[width] duration-75"
                style={{ width: `${testMicLevel}%` }}
              />
            </div>
            <span className="w-8 text-right font-mono-nums text-[10px] font-bold text-emerald-700">
              {testMicLevel}%
            </span>
          </div>
        )}

        {micDiagMessage && (
          <p className="mt-1 text-[11px] leading-snug opacity-90">{micDiagMessage}</p>
        )}

        {micDevices.length > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5">
            <span className="text-[10px] opacity-75 shrink-0">ເລືອກໄມ:</span>
            <select
              value={selectedMicId}
              onChange={(e) => setSelectedMicId(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800"
            >
              <option value="">ໄມເລີ່ມຕົ້ນຂອງ Browser</option>
              {micDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px]">
          <span className="px-2 text-slate-500">ໄລຍະໄມ:</span>
          {(
            [
              [1, 'ໃກ້'],
              [2.2, 'ປານກາງ'],
              [3.5, 'ເວົ້າໄກ'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setMicBoost(val)}
              className={`rounded-md px-2 py-1 font-medium transition-colors ${
                micBoost === val
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(isRecording || lifecycle !== 'off') && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">
              {processing
                ? 'ກຳລັງຕອບ...'
                : liveConnected && lifecycle === 'active'
                  ? 'Live ສົດ'
                  : lifecycle === 'standby'
                    ? 'ພັກ'
                    : 'ຟັງ'}
            </span>
            <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full bg-emerald-500 transition-[width] duration-75"
                style={{ width: `${micLevel}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <form onSubmit={handleTextSubmit} className="flex gap-2 pt-1">
        <input
          type="text"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder={
            popoverFullscreen
              ? 'ຕົວຢ່າງ: "ປັບຫົວຂໍ້...", "ສ້າງເປັນ PDF", "ພັກໜ້າຈໍລາຍງານ"...'
              : compact
                ? `ສັ່ງ ${assistantName} ດ້ວຍພາສາລາວ...`
                : `ຕົວຢ່າງ: "ໂຕະ 1 ເຝີ 2, ເປີດໂໝດເຕັມຈໍ"...`
          }
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={processing || !textInput.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          ສົ່ງ
        </button>
      </form>
    </div>
  );

  return (
    <>
      {headerSlotEl ? createPortal(triggerButton, headerSlotEl) : null}

      {popoverOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-950/30"
            onClick={() => {
              setPopoverOpen(false);
              if (popoverFullscreen) setPopoverFullscreen(false);
            }}
          />

          {popoverFullscreen ? (
            /* Fullscreen 2-Column Voice Assistant + Report & Archive Workspace */
            <div
              ref={popoverRef}
              data-voice-fullscreen="true"
              className="fixed inset-2 sm:inset-4 z-50 flex flex-col rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden"
            >
              {/* Fullscreen Header */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
                    <Mic className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">
                      ຜູ້ຊ່ວຍສຽງ &amp; ບົດລາຍງານ: {assistantName}
                    </div>
                    <div className="truncate text-[11px] text-slate-500">
                      ເວົ້າ “ພັກໜ້າຈໍລາຍງານ” ເພື່ອກັບໄປເບິ່ງໜ້າ POS · ເວົ້າ “ສ້າງເປັນ PDF / Word” ເພື່ອບັນທຶກເອກະສານ
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverFullscreen(false);
                      setPopoverOpen(false);
                    }}
                    title="ພັກໜ້າຈໍລາຍງານ (Minimize)"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Minimize2 className="h-4 w-4" />
                    <span className="hidden sm:inline">ພັກໜ້າຈໍ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverFullscreen(false);
                      setPopoverOpen(false);
                      onOpenVoiceSettings();
                    }}
                    title="ຕັ້ງຄ່າຊື່ຜູ້ຊ່ວຍ"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    <Settings2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverFullscreen(false);
                      setPopoverOpen(false);
                    }}
                    title="ປິດ"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Fullscreen 12-Column Body */}
              <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12 overflow-hidden">
                {/* Left Column: Full Conversation Transcript + Voice Controls */}
                <div className="flex min-h-0 flex-col border-b border-slate-200 bg-white lg:col-span-4 lg:border-b-0 lg:border-r overflow-hidden">
                  <div data-voice-scroll="chat" className="flex-1 overflow-y-auto p-3.5 space-y-2">
                    {chatHistory.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3.5 py-6 text-center text-xs text-slate-500">
                        ເລີ່ມເວົ້າຫຼືພິມຄຳສັ່ງເຊັ່ນ:<br />
                        “ສ້າງບົດລາຍງານຍອດຂາຍມື້ນີ້”<br />
                        “ສົ່ງແຈ້ງບິນທີ່ຍັງບໍ່ທັນມາຊຳລະ”<br />
                        “ປັບຈຸດນີ້ຕື່ມ…” ຫຼື “ສ້າງເປັນ PDF”
                      </div>
                    ) : (
                      chatHistory.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                            m.role === 'user'
                              ? 'ml-6 bg-slate-100 text-slate-900'
                              : 'mr-4 border border-emerald-200 bg-emerald-50/70 text-emerald-950'
                          }`}
                        >
                          <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] font-semibold opacity-70">
                            <span className="inline-flex items-center gap-1.5">
                              <span>{m.role === 'user' ? 'ທ່ານ' : assistantName}</span>
                              {m.role === 'assistant' && m.source && (
                                <span className="opacity-85">
                                  ·{' '}
                                  {m.source === 'local'
                                    ? 'ຟຣີ 0 ໂຄຕ້າ'
                                    : m.source === 'memory'
                                      ? 'ຄວາມຈຳ 0 ໂຄຕ້າ'
                                      : m.source === 'fallback'
                                        ? 'ສຳຮອງ 0 ໂຄຕ້າ'
                                        : 'Gemini AI'}
                                </span>
                              )}
                            </span>
                            <span>{m.timestamp}</span>
                          </div>
                          <div>{m.text}</div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Collapsible Quick Settings Drawer */}
                  <div className="border-t border-slate-200 bg-slate-50/60 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowCompactSettingsInFull((v) => !v)}
                      className="flex w-full items-center justify-between px-3.5 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Settings2 className="h-3.5 w-3.5" />
                        ຕັ້ງຄ່າສຽງ, ພາສາ &amp; ປະຢັດໂຄຕ້າ ({currentLangOption.short})
                      </span>
                      {showCompactSettingsInFull ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {showCompactSettingsInFull && (
                      <div className="max-h-56 overflow-y-auto px-3.5 pb-3">
                        {voiceSettingsSections}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5 border-t border-slate-200 bg-white p-3.5 shrink-0">
                    {liveActionButtons}
                    {voiceModeStatusBar}
                    {voiceActionControls}
                  </div>
                </div>

                {/* Right Column: Draft Report Editor & Persistent Archive */}
                <div className="min-h-0 lg:col-span-8 overflow-hidden flex flex-col">
                  <VoiceReportPanel
                    draft={reportDraft}
                    activeTab={reportTab}
                    lastSavedDoc={lastSavedDoc}
                    onChangeTab={setReportTab}
                    onChangeDraft={setReportDraft}
                    onDocumentSaved={(doc) => {
                      setLastSavedDoc(doc);
                      setReportTab('archive');
                    }}
                    onNotify={onNotify}
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Compact Draggable Popover */
            <div
              ref={popoverRef}
              data-voice-popover="true"
              style={{
                transform: `translate3d(${popoverOffset.x}px, ${popoverOffset.y}px, 0)`,
              }}
              className="fixed right-3 top-16 z-50 w-[min(95vw,460px)] max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl sm:right-8"
            >
              {/* Draggable Popover Header */}
              <div
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest('button, input, select, textarea, a')) return;
                  popoverDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: popoverOffset.x,
                    origY: popoverOffset.y,
                  };
                  setDraggingPopover(true);
                  const el = e.currentTarget;
                  el.setPointerCapture?.(e.pointerId);
                  const handleMove = (ev: PointerEvent) => {
                    const drag = popoverDragRef.current;
                    if (!drag) return;
                    const dx = ev.clientX - drag.startX;
                    const dy = ev.clientY - drag.startY;
                    const w = popoverRef.current?.offsetWidth || 440;
                    const h = popoverRef.current?.offsetHeight || 500;
                    const maxX = 16;
                    const minX = -(window.innerWidth - Math.min(w, window.innerWidth) - 24);
                    const minY = -48;
                    const maxY = Math.max(80, window.innerHeight - Math.min(h, 220) - 80);
                    setPopoverOffset({
                      x: Math.max(minX, Math.min(maxX, drag.origX + dx)),
                      y: Math.max(minY, Math.min(maxY, drag.origY + dy)),
                    });
                  };
                  const handleUp = () => {
                    popoverDragRef.current = null;
                    setDraggingPopover(false);
                    window.removeEventListener('pointermove', handleMove);
                    window.removeEventListener('pointerup', handleUp);
                  };
                  window.addEventListener('pointermove', handleMove);
                  window.addEventListener('pointerup', handleUp);
                }}
                title="ລາກເພື່ອຍ້າຍປັອບອັບຜູ້ຊ່ວຍສຽງ"
                className={`flex items-center justify-between border-b border-slate-100 pb-3 select-none touch-none ${
                  draggingPopover ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 shrink-0">
                    <Mic className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 truncate text-sm font-bold text-slate-900">
                      <span>ຜູ້ຊ່ວຍສຽງ: {assistantName}</span>
                      <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ເວົ້າພາສາລາວ → ແປ &amp; ອອກສຽງ {currentLangOption.label} · ລາກຫົວຂໍ້ເພື່ອຍ້າຍ
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPopoverFullscreen(true)}
                    title="ຂະຫຍາຍເຕັມຈໍເພື່ອເບິ່ງລາຍງານ &amp; ຄັງເອກະສານ"
                    className="rounded-lg border border-slate-200 p-1.5 text-emerald-700 hover:bg-emerald-50"
                  >
                    <Maximize2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      onOpenVoiceSettings();
                    }}
                    title="ຕັ້ງຄ່າຊື່ຜູ້ຊ່ວຍ"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    <Settings2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {reportDraft && (
                <button
                  type="button"
                  onClick={() => {
                    setReportTab('draft');
                    setPopoverFullscreen(true);
                  }}
                  className="mt-3 flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-left text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <FileText className="h-4 w-4 shrink-0 text-emerald-700" />
                    <span className="truncate">ເປີດຮ່າງລາຍງານ: {reportDraft.title}</span>
                  </span>
                  <Maximize2 className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}

              <div className="mt-3 space-y-2">
                {liveActionButtons}
                {voiceModeStatusBar}
              </div>

              <div className="mt-3">{voiceSettingsSections}</div>

              <div className="mt-3">
                {voiceActionControls}

                {/* Recent Chat Bubbles */}
                {chatHistory.length > 0 && (
                  <div
                    data-voice-scroll="chat"
                    className="mt-2.5 max-h-40 space-y-1.5 overflow-y-auto border-t border-slate-100 pt-2.5"
                  >
                    {chatHistory.slice(-4).map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-lg px-2.5 py-1.5 text-xs ${
                          m.role === 'user'
                            ? 'bg-slate-100 text-slate-800'
                            : 'border border-emerald-200 bg-emerald-50/70 text-emerald-950'
                        }`}
                      >
                        <span className="font-semibold">
                          {m.role === 'user' ? 'ທ່ານ: ' : `${assistantName}: `}
                        </span>
                        <span>{m.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
};
