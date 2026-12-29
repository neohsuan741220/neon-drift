export type CrazyAdType = 'midgame' | 'rewarded';

export type AdErrorCode = 'adsDisabled' | 'adblock' | 'unfilled' | 'timeout' | 'other';

export type AdCapability = 'available' | 'disabled_session' | 'adblock';

export interface CrazyAdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error?: unknown) => void;
}

export interface CrazyGameSettings {
  muteAudio?: boolean;
  disableChat?: boolean;
}

export interface CrazyGamesRawSDK {
  environment?: 'crazygames' | 'local' | 'disabled' | string;
  init?: () => Promise<void> | void;
  ad?: {
    requestAd?: (type: CrazyAdType, callbacks: CrazyAdCallbacks) => void;
    hasAdblock?: () => Promise<boolean>;
  };
  game?: {
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
    settings?: CrazyGameSettings;
    addSettingsChangeListener?: (listener: (settings: CrazyGameSettings) => void) => void;
    removeSettingsChangeListener?: (listener: (settings: CrazyGameSettings) => void) => void;
  };
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK?: CrazyGamesRawSDK;
    };
  }
}

export interface CrazySDKOptions {
  sdk?: CrazyGamesRawSDK | null;
  now?: () => number;
  midgameCooldownMs?: number;
  minRunForMidgame?: number;
  adStartTimeoutMs?: number;
}

export interface AdRequestResult {
  shown: boolean;
  reason?: 'sdk_unavailable' | 'ads_disabled' | 'adblock' | 'first_run_skipped' | 'cooldown' | 'ad_error' | 'completed';
  errorCode?: AdErrorCode;
}

export const DEFAULT_MIDGAME_COOLDOWN_MS = 120_000;
export const DEFAULT_AD_START_TIMEOUT_MS = 12_000;

export function parseAdErrorCode(error: unknown): AdErrorCode {
  let raw = '';
  if (typeof error === 'string') {
    raw = error;
  } else if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    if (typeof rec.code === 'string') raw = rec.code;
    else if (typeof rec.message === 'string') raw = rec.message;
  }
  const lower = raw.toLowerCase();
  if (lower.includes('adsdisabled') || lower.includes('ads_disabled') || lower.includes('disabled')) {
    return 'adsDisabled';
  }
  if (lower.includes('adblock')) {
    return 'adblock';
  }
  if (lower.includes('unfilled') || lower.includes('no fill') || lower.includes('nofill')) {
    return 'unfilled';
  }
  if (lower.includes('timeout')) {
    return 'timeout';
  }
  return 'other';
}

export class CrazyGamesSDKWrapper {
  private sdk: CrazyGamesRawSDK | null = null;
  private initialized = false;
  private desiredGameplayActive = false;
  private reportedGameplayActive = false;
  private gameplaySyncTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMidgameAt = -Infinity;
  private lastGameplayStartAt = -Infinity;
  private lastGameplayStopAt = -Infinity;
  private readonly now: () => number;
  private readonly midgameCooldownMs: number;
  private readonly minRunForMidgame: number;
  private readonly adStartTimeoutMs: number;
  private readonly explicitSdk?: CrazyGamesRawSDK | null;
  private initSettled = false;

  private adCapability: AdCapability = 'available';
  private platformMuted = false;
  private settingsListeners = new Set<(muted: boolean) => void>();
  private boundSettingsListener: ((settings: CrazyGameSettings) => void) | null = null;

  constructor(options: CrazySDKOptions = {}) {
    this.explicitSdk = options.sdk;
    this.now = options.now ?? (() => Date.now());
    this.midgameCooldownMs = options.midgameCooldownMs ?? DEFAULT_MIDGAME_COOLDOWN_MS;
    this.minRunForMidgame = options.minRunForMidgame ?? 2;
    this.adStartTimeoutMs = options.adStartTimeoutMs ?? DEFAULT_AD_START_TIMEOUT_MS;
    if (options.sdk !== undefined) {
      this.sdk = options.sdk;
    }
    // Injected SDKs (tests) are ready immediately; the browser SDK becomes
    // usable only after init() settles.
    this.initSettled = options.sdk !== undefined;
  }

  private resolveSdk(): CrazyGamesRawSDK | null {
    if (this.explicitSdk !== undefined) return this.explicitSdk;
    if (this.sdk) return this.sdk;
    if (typeof window !== 'undefined' && window.CrazyGames?.SDK) {
      this.sdk = window.CrazyGames.SDK;
    }
    return this.sdk;
  }

  public async init(): Promise<boolean> {
    if (this.initialized) return this.isAvailable();
    this.initialized = true;
    const sdk = this.resolveSdk();
    if (!sdk) return false;
    try {
      if (typeof sdk.init === 'function') {
        await sdk.init();
      }
      this.initSettled = true;
      if (this.isAvailable()) {
        this.bindPlatformSettings(sdk);
        // Proactively check adblock if supported by SDK v3
        if (typeof sdk.ad?.hasAdblock === 'function') {
          try {
            const blocked = await sdk.ad.hasAdblock();
            if (blocked && this.adCapability === 'available') {
              this.adCapability = 'adblock';
            }
          } catch {
            // Ignore adblock probe errors
          }
        }
        // Flush any gameplayStart/gameplayStop requested before init settled
        this.syncGameplayState(true);
      }
      return this.isAvailable();
    } catch {
      this.initSettled = false;
      return false;
    }
  }

  private bindPlatformSettings(sdk: CrazyGamesRawSDK): void {
    try {
      const game = sdk.game;
      if (!game) return;
      if (typeof game.settings?.muteAudio === 'boolean') {
        this.setPlatformMuted(game.settings.muteAudio);
      }
      if (typeof game.addSettingsChangeListener === 'function' && !this.boundSettingsListener) {
        this.boundSettingsListener = (settings: CrazyGameSettings) => {
          if (typeof settings?.muteAudio === 'boolean') {
            this.setPlatformMuted(settings.muteAudio);
          }
        };
        game.addSettingsChangeListener(this.boundSettingsListener);
      }
    } catch {
      // Safe no-op if platform settings unavailable
    }
  }

  private setPlatformMuted(muted: boolean): void {
    if (this.platformMuted === muted) return;
    this.platformMuted = muted;
    for (const listener of this.settingsListeners) {
      try {
        listener(muted);
      } catch {
        // ignore listener errors
      }
    }
  }

  public isPlatformMuted(): boolean {
    return this.platformMuted;
  }

  public onPlatformMuteChange(listener: (muted: boolean) => void): () => void {
    this.settingsListeners.add(listener);
    // Sync current state immediately
    try {
      listener(this.platformMuted);
    } catch {
      // ignore
    }
    return () => {
      this.settingsListeners.delete(listener);
    };
  }

  public isAvailable(): boolean {
    const sdk = this.resolveSdk();
    if (!sdk) return false;
    // Until the SDK script's init() resolves, its module getters throw AND log a
    // console.error, so never touch them before initialisation has settled.
    if (!this.initSettled) return false;
    // 'crazygames' (portal) and 'local' (localhost / CrazyGames QA tool) are both usable;
    // only an explicitly disabled SDK is treated as unavailable.
    if (sdk.environment === 'disabled') return false;
    return true;
  }

  public getAdCapability(): AdCapability {
    return this.adCapability;
  }

  public areAdsAvailable(): boolean {
    if (!this.isAvailable()) return false;
    if (!this.resolveSdk()?.ad?.requestAd) return false;
    return this.adCapability === 'available';
  }

  public isGameplayActive(): boolean {
    return this.desiredGameplayActive;
  }

  public isGameplayReportedActive(): boolean {
    return this.reportedGameplayActive;
  }

  private clearGameplaySyncTimer(): void {
    if (this.gameplaySyncTimer !== null) {
      clearTimeout(this.gameplaySyncTimer);
      this.gameplaySyncTimer = null;
    }
  }

  private syncGameplayState(immediate = false): void {
    if (!this.isAvailable()) return;
    if (this.desiredGameplayActive === this.reportedGameplayActive) {
      this.clearGameplaySyncTimer();
      return;
    }

    const t = this.now();
    if (this.desiredGameplayActive) {
      const elapsed = t - this.lastGameplayStartAt;
      if (!immediate && elapsed < 1050) {
        this.scheduleGameplaySync(1050 - elapsed);
        return;
      }
      this.clearGameplaySyncTimer();
      this.lastGameplayStartAt = t;
      try {
        this.resolveSdk()?.game?.gameplayStart?.();
        this.reportedGameplayActive = true;
      } catch {
        // Safe no-op outside CrazyGames
      }
    } else {
      // Never throttle gameplayStop when immediate (e.g., before ad or Game Over)
      const elapsed = t - this.lastGameplayStopAt;
      if (!immediate && elapsed < 1050) {
        this.scheduleGameplaySync(1050 - elapsed);
        return;
      }
      this.clearGameplaySyncTimer();
      this.lastGameplayStopAt = t;
      try {
        this.resolveSdk()?.game?.gameplayStop?.();
        this.reportedGameplayActive = false;
      } catch {
        // Safe no-op outside CrazyGames
      }
    }
  }

  private scheduleGameplaySync(delayMs: number): void {
    if (this.gameplaySyncTimer !== null) return;
    const wait = Math.max(10, Math.ceil(delayMs));
    this.gameplaySyncTimer = setTimeout(() => {
      this.gameplaySyncTimer = null;
      this.syncGameplayState(true);
    }, wait);
  }

  public gameplayStart(): void {
    this.desiredGameplayActive = true;
    this.syncGameplayState(false);
  }

  public gameplayStop(immediate = true): void {
    this.desiredGameplayActive = false;
    this.syncGameplayState(immediate);
  }

  public happytime(): void {
    if (!this.isAvailable()) return;
    try {
      this.resolveSdk()?.game?.happytime?.();
    } catch {
      // Safe no-op outside CrazyGames
    }
  }

  public canRequestMidgameAd(
    runNumber: number,
  ): { allowed: boolean; reason?: 'sdk_unavailable' | 'ads_disabled' | 'adblock' | 'first_run_skipped' | 'cooldown' } {
    if (!this.isAvailable() || !this.resolveSdk()?.ad?.requestAd) {
      return { allowed: false, reason: 'sdk_unavailable' };
    }
    if (this.adCapability === 'disabled_session') {
      return { allowed: false, reason: 'ads_disabled' };
    }
    if (this.adCapability === 'adblock') {
      return { allowed: false, reason: 'adblock' };
    }
    if (runNumber < this.minRunForMidgame) {
      return { allowed: false, reason: 'first_run_skipped' };
    }
    const elapsed = this.now() - this.lastMidgameAt;
    if (elapsed < this.midgameCooldownMs) {
      return { allowed: false, reason: 'cooldown' };
    }
    return { allowed: true };
  }

  private handleAdErrorCode(code: AdErrorCode): void {
    if (code === 'adsDisabled') {
      this.adCapability = 'disabled_session';
    } else if (code === 'adblock') {
      this.adCapability = 'adblock';
    }
  }

  public requestMidgameAd(
    runNumber: number,
    callbacks: {
      onAdStarted?: () => void;
      onAdFinished?: () => void;
      onAdError?: (error?: unknown, code?: AdErrorCode) => void;
    } = {},
  ): Promise<AdRequestResult> {
    const check = this.canRequestMidgameAd(runNumber);
    if (!check.allowed) {
      return Promise.resolve({ shown: false, reason: check.reason });
    }

    const sdk = this.resolveSdk();
    if (!sdk?.ad?.requestAd) {
      return Promise.resolve({ shown: false, reason: 'sdk_unavailable' });
    }

    this.lastMidgameAt = this.now();
    return this.invokeAdRequest(sdk, 'midgame', callbacks);
  }

  public requestRewardedAd(
    callbacks: {
      onAdStarted?: () => void;
      onAdFinished?: () => void;
      onAdError?: (error?: unknown, code?: AdErrorCode) => void;
    } = {},
  ): Promise<AdRequestResult> {
    const sdk = this.resolveSdk();
    if (!this.isAvailable() || !sdk?.ad?.requestAd) {
      try { callbacks.onAdError?.('sdk_unavailable', 'other'); } catch { /* ignore */ }
      return Promise.resolve({ shown: false, reason: 'sdk_unavailable' });
    }
    if (this.adCapability === 'disabled_session') {
      try { callbacks.onAdError?.('adsDisabled', 'adsDisabled'); } catch { /* ignore */ }
      return Promise.resolve({ shown: false, reason: 'ads_disabled', errorCode: 'adsDisabled' });
    }
    if (this.adCapability === 'adblock') {
      try { callbacks.onAdError?.('adblock', 'adblock'); } catch { /* ignore */ }
      return Promise.resolve({ shown: false, reason: 'adblock', errorCode: 'adblock' });
    }

    return this.invokeAdRequest(sdk, 'rewarded', callbacks);
  }

  private invokeAdRequest(
    sdk: CrazyGamesRawSDK,
    type: CrazyAdType,
    callbacks: {
      onAdStarted?: () => void;
      onAdFinished?: () => void;
      onAdError?: (error?: unknown, code?: AdErrorCode) => void;
    },
  ): Promise<AdRequestResult> {
    return new Promise<AdRequestResult>((resolve) => {
      let settled = false;
      let started = false;
      let startWatchdog: ReturnType<typeof setTimeout> | null = null;

      const clearWatchdog = () => {
        if (startWatchdog !== null) {
          clearTimeout(startWatchdog);
          startWatchdog = null;
        }
      };

      const finish = (result: AdRequestResult) => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        resolve(result);
      };

      if (this.adStartTimeoutMs > 0) {
        startWatchdog = setTimeout(() => {
          if (settled || started) return;
          try { callbacks.onAdError?.('timeout', 'timeout'); } catch { /* ignore */ }
          finish({ shown: false, reason: 'ad_error', errorCode: 'timeout' });
        }, this.adStartTimeoutMs);
      }

      try {
        sdk.ad!.requestAd!(type, {
          adStarted: () => {
            if (settled) return;
            started = true;
            clearWatchdog();
            try { callbacks.onAdStarted?.(); } catch { /* ignore */ }
          },
          adFinished: () => {
            if (settled) return;
            try { callbacks.onAdFinished?.(); } catch { /* ignore */ }
            finish({ shown: true, reason: 'completed' });
          },
          adError: (err) => {
            if (settled) return;
            const code = parseAdErrorCode(err);
            this.handleAdErrorCode(code);
            try { callbacks.onAdError?.(err, code); } catch { /* ignore */ }
            finish({ shown: false, reason: 'ad_error', errorCode: code });
          },
        });
      } catch (err) {
        const code = parseAdErrorCode(err);
        this.handleAdErrorCode(code);
        try { callbacks.onAdError?.(err, code); } catch { /* ignore */ }
        finish({ shown: false, reason: 'ad_error', errorCode: code });
      }
    });
  }
}

export const crazySDK = new CrazyGamesSDKWrapper();
