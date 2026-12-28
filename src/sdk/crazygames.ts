export type CrazyAdType = 'midgame' | 'rewarded';

export interface CrazyAdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error?: unknown) => void;
}

export interface CrazyGamesRawSDK {
  environment?: 'crazygames' | 'local' | 'disabled' | string;
  init?: () => Promise<void> | void;
  ad?: {
    requestAd?: (type: CrazyAdType, callbacks: CrazyAdCallbacks) => void;
  };
  game?: {
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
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
}

export interface AdRequestResult {
  shown: boolean;
  reason?: 'sdk_unavailable' | 'first_run_skipped' | 'cooldown' | 'ad_error' | 'completed';
}

export const DEFAULT_MIDGAME_COOLDOWN_MS = 120_000;

export class CrazyGamesSDKWrapper {
  private sdk: CrazyGamesRawSDK | null = null;
  private initialized = false;
  private gameplayActive = false;
  private lastMidgameAt = -Infinity;
  private lastGameplayStartAt = -Infinity;
  private lastGameplayStopAt = -Infinity;
  private readonly now: () => number;
  private readonly midgameCooldownMs: number;
  private readonly minRunForMidgame: number;
  private readonly explicitSdk?: CrazyGamesRawSDK | null;
  private initSettled = false;

  constructor(options: CrazySDKOptions = {}) {
    this.explicitSdk = options.sdk;
    this.now = options.now ?? (() => Date.now());
    this.midgameCooldownMs = options.midgameCooldownMs ?? DEFAULT_MIDGAME_COOLDOWN_MS;
    this.minRunForMidgame = options.minRunForMidgame ?? 2;
    if (options.sdk !== undefined) {
      this.sdk = options.sdk;
    }    // Injected SDKs (tests) are ready immediately; the browser SDK becomes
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
      return this.isAvailable();
    } catch {
      this.initSettled = false;
      return false;
    }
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

  public isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  public gameplayStart(): void {
    if (this.gameplayActive) return;
    this.gameplayActive = true;
    if (!this.isAvailable()) return;
    const t = this.now();
    if (t - this.lastGameplayStartAt < 1050) return;
    this.lastGameplayStartAt = t;
    try {
      this.resolveSdk()?.game?.gameplayStart?.();
    } catch {
      // Safe no-op outside CrazyGames
    }
  }

  public gameplayStop(): void {
    if (!this.gameplayActive) return;
    this.gameplayActive = false;
    if (!this.isAvailable()) return;
    const t = this.now();
    if (t - this.lastGameplayStopAt < 1050) return;
    this.lastGameplayStopAt = t;
    try {
      this.resolveSdk()?.game?.gameplayStop?.();
    } catch {
      // Safe no-op outside CrazyGames
    }
  }

  public happytime(): void {
    if (!this.isAvailable()) return;
    try {
      this.resolveSdk()?.game?.happytime?.();
    } catch {
      // Safe no-op outside CrazyGames
    }
  }

  public canRequestMidgameAd(runNumber: number): { allowed: boolean; reason?: 'sdk_unavailable' | 'first_run_skipped' | 'cooldown' } {
    if (!this.isAvailable() || !this.resolveSdk()?.ad?.requestAd) {
      return { allowed: false, reason: 'sdk_unavailable' };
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

  public requestMidgameAd(
    runNumber: number,
    callbacks: {
      onAdStarted?: () => void;
      onAdFinished?: () => void;
      onAdError?: (error?: unknown) => void;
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
    return new Promise<AdRequestResult>((resolve) => {
      let settled = false;
      const finish = (result: AdRequestResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      try {
        sdk.ad!.requestAd!('midgame', {
          adStarted: () => {
            try { callbacks.onAdStarted?.(); } catch { /* ignore */ }
          },
          adFinished: () => {
            try { callbacks.onAdFinished?.(); } catch { /* ignore */ }
            finish({ shown: true, reason: 'completed' });
          },
          adError: (err) => {
            try { callbacks.onAdError?.(err); } catch { /* ignore */ }
            finish({ shown: false, reason: 'ad_error' });
          },
        });
      } catch (err) {
        try { callbacks.onAdError?.(err); } catch { /* ignore */ }
        finish({ shown: false, reason: 'ad_error' });
      }
    });
  }

  public requestRewardedAd(
    callbacks: {
      onAdStarted?: () => void;
      onAdFinished?: () => void;
      onAdError?: (error?: unknown) => void;
    } = {},
  ): Promise<AdRequestResult> {
    const sdk = this.resolveSdk();
    if (!this.isAvailable() || !sdk?.ad?.requestAd) {
      try { callbacks.onAdError?.('sdk_unavailable'); } catch { /* ignore */ }
      return Promise.resolve({ shown: false, reason: 'sdk_unavailable' });
    }

    return new Promise<AdRequestResult>((resolve) => {
      let settled = false;
      const finish = (result: AdRequestResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      try {
        sdk.ad!.requestAd!('rewarded', {
          adStarted: () => {
            try { callbacks.onAdStarted?.(); } catch { /* ignore */ }
          },
          adFinished: () => {
            try { callbacks.onAdFinished?.(); } catch { /* ignore */ }
            finish({ shown: true, reason: 'completed' });
          },
          adError: (err) => {
            try { callbacks.onAdError?.(err); } catch { /* ignore */ }
            finish({ shown: false, reason: 'ad_error' });
          },
        });
      } catch (err) {
        try { callbacks.onAdError?.(err); } catch { /* ignore */ }
        finish({ shown: false, reason: 'ad_error' });
      }
    });
  }
}

export const crazySDK = new CrazyGamesSDKWrapper();
