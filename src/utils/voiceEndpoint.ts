/**
 * Resolves HTTP and WebSocket URLs for Gemini Live / voice API routes.
 * - On web / AI Studio Preview: always uses same-origin relative URLs.
 * - On Electron desktop running in Local POS mode: can route voice calls to a separate
 *   production HTTPS/WSS central backend (storing GEMINI_API_KEY securely server-side)
 *   without breaking local POS storage or offline ordering.
 */

let cachedVoiceBackendOrigin: string | null = null;

function normalizeOrigin(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setConfiguredVoiceBackendOrigin(raw?: string | null): string {
  const normalized = normalizeOrigin(raw);
  cachedVoiceBackendOrigin = normalized;
  return normalized;
}

export function getConfiguredVoiceBackendOrigin(): string {
  if (cachedVoiceBackendOrigin !== null) return cachedVoiceBackendOrigin;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem('mhp_voice_backend_url');
      if (saved) {
        const normalized = normalizeOrigin(saved);
        if (normalized) {
          cachedVoiceBackendOrigin = normalized;
          return normalized;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

export async function syncVoiceBackendOriginFromDesktop(): Promise<string> {
  if (typeof window === 'undefined' || !window.desktopAPI?.getBackendConfig) {
    return getConfiguredVoiceBackendOrigin();
  }
  try {
    const cfg = await window.desktopAPI.getBackendConfig();
    const target = normalizeOrigin(cfg.voiceBackendUrl || cfg.backendUrl || '');
    cachedVoiceBackendOrigin = target;
    return target;
  } catch {
    return getConfiguredVoiceBackendOrigin();
  }
}

/**
 * Returns the full HTTP URL for a voice endpoint such as `/api/voice/health`.
 * Falls back to a relative same-origin path when no remote voice backend is configured.
 */
export function resolveVoiceHttpUrl(apiPath: string): string {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const origin = getConfiguredVoiceBackendOrigin();
  if (!origin) return cleanPath;
  if (typeof window !== 'undefined' && origin === window.location.origin) {
    return cleanPath;
  }
  return `${origin}${cleanPath}`;
}

/**
 * Returns the full WSS/WS URL for `/api/live-voice`.
 */
export function resolveVoiceWsUrl(params?: URLSearchParams): string {
  const qs = params && params.toString() ? `?${params.toString()}` : '';
  const origin = getConfiguredVoiceBackendOrigin();
  if (origin) {
    try {
      const parsed = new URL(origin);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = parsed.pathname.replace(/\/+$/, '');
      return `${wsProto}//${parsed.host}${basePath}/api/live-voice${qs}`;
    } catch {
      // fall through to window.location
    }
  }
  const proto =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
  return `${proto}//${host}/api/live-voice${qs}`;
}
