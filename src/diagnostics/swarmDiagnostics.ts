import { SwarmExecutionPreset } from '../engine/roleDispatcher';
import { SuperLayoutMode, SuperViewId } from '../store/superAgentStore';

export interface SwarmDiagnosticsSnapshot {
  app: 'QuantaPool';
  timestamp: number;
  origin: string;
  isHttps: boolean;
  webOAuthCallbackUrl: string;
  antigravityUriCallback: string;
  antigravityLocalCallback: string;
  activeView: SuperViewId;
  layoutMode: SuperLayoutMode;
  connectedAccountCount: number;
  readyAccountCount: number;
  providersConnected: string[];
  vaultEncryption: {
    supported: boolean;
    algorithm: 'AES-GCM-256';
    storageBackend: 'localStorage+WebCrypto';
  };
  activePreset: SwarmExecutionPreset;
  multiAiBestAnswer: boolean;
  privacyShield: boolean;
  askBeforeCommands: boolean;
  autoSwitchThresholdPct: number;
  roleOverridesCount: number;
  skillsCount: number;
  activeSkillsCount: number;
  enabledPluginsCount: number;
  serverHealthChecked: boolean;
  serverGeminiConfigured: boolean | null;
  serverGoogleClientIdConfigured: boolean;
  googleClientIdConfigured: boolean;
  sessionCount: number;
  lastBuild: {
    id: string;
    phase: 'planning' | 'building' | 'done' | 'error';
    preset: SwarmExecutionPreset;
    totalWallMs: number | null;
    speedupMultiplier: number;
    totalTokens: number;
    distinctAuditorProvider: boolean;
    healedCount: number;
    errorMessage: string | null;
  } | null;
  lastAvgLatencyMs: number | null;
  lastError: string | null;
  totalCreditsRemainingUsd: number | null;
}

declare global {
  interface Window {
    __SWARM_DIAGNOSTICS__?: Readonly<SwarmDiagnosticsSnapshot>;
  }
}

let currentGetter: (() => SwarmDiagnosticsSnapshot) | null = null;
let installed = false;

/**
 * Installs a read-only, secret-free diagnostic getter on window.__SWARM_DIAGNOSTICS__.
 * External QA tools can inspect live state without ability to mutate store or read keys.
 */
export function registerSwarmDiagnostics(getter: () => SwarmDiagnosticsSnapshot): void {
  currentGetter = getter;
  if (typeof window === 'undefined' || installed) return;
  installed = true;
  Object.defineProperty(window, '__SWARM_DIAGNOSTICS__', {
    configurable: true,
    enumerable: true,
    get() {
      if (!currentGetter) return undefined;
      const snap = currentGetter();
      return Object.freeze({
        ...snap,
        providersConnected: Object.freeze([...snap.providersConnected]),
        vaultEncryption: Object.freeze({ ...snap.vaultEncryption }),
        lastBuild: snap.lastBuild ? Object.freeze({ ...snap.lastBuild }) : null,
      }) as Readonly<SwarmDiagnosticsSnapshot>;
    },
  });
}

export function isWebCryptoVaultSupported(): boolean {
  return typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
}
