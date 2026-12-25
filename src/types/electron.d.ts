export interface DesktopMicStatus {
  status: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown' | string;
  platform: string;
  origin: string;
}

export interface DesktopBackendHealth {
  reachable: boolean;
  ok: boolean;
  hasGeminiKey: boolean;
  liveModel: string;
  requireFirebaseAuth: boolean;
  authMode?: string;
  statusCode: number;
  error?: string;
}

export interface DesktopAPI {
  isDesktop: boolean;
  getInfo: () => Promise<{
    isDesktop: boolean;
    appName: string;
    appId: string;
    version: string;
    platform: string;
    hasExtendedDisplay: boolean;
    displayCount: number;
    backendOrigin: string;
    voiceBackendUrl?: string;
    hasGeminiKeyInOsEnv: boolean;
  }>;
  getBackendConfig: () => Promise<{
    backendUrl: string;
    voiceBackendUrl?: string;
    source: 'env' | 'config' | 'default' | 'local';
  }>;
  setBackendConfig: (backendUrl: string, voiceBackendUrl?: string) => Promise<{ ok: boolean; backendUrl: string; voiceBackendUrl?: string }>;
  setVoiceBackendUrl?: (voiceBackendUrl: string) => Promise<{ ok: boolean; voiceBackendUrl: string }>;
  retryConnect: () => Promise<{ ok: boolean }>;
  getMicStatus?: () => Promise<DesktopMicStatus>;
  openMicSettings?: () => Promise<{ ok: boolean }>;
  openSoundSettings?: () => Promise<{ ok: boolean }>;
  checkBackendHealth?: (origin?: string) => Promise<DesktopBackendHealth>;
  openDisplayScreen: (mode: 'customer' | 'transfers' | 'menu') => Promise<{ ok: boolean; error?: string }>;
  windowControl: (action: 'minimize' | 'maximize' | 'close') => Promise<{ ok: boolean; maximized?: boolean }>;
}

declare global {
  interface Window {
    desktopAPI?: DesktopAPI;
  }
}
