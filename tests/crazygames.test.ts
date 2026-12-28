import { describe, expect, it, vi } from 'vitest';
import { CrazyGamesSDKWrapper, type CrazyAdCallbacks, type CrazyGamesRawSDK } from '../src/sdk/crazygames';

describe('CrazyGamesSDKWrapper', () => {
  it('falls back safely when CrazyGames SDK is absent', async () => {
    const wrapper = new CrazyGamesSDKWrapper({ sdk: null });
    expect(wrapper.isAvailable()).toBe(false);
    expect(await wrapper.init()).toBe(false);

    // Lifecycle methods must be safe no-ops
    expect(() => wrapper.gameplayStart()).not.toThrow();
    expect(wrapper.isGameplayActive()).toBe(true);
    expect(() => wrapper.gameplayStop()).not.toThrow();
    expect(wrapper.isGameplayActive()).toBe(false);
    expect(() => wrapper.happytime()).not.toThrow();

    const mid = await wrapper.requestMidgameAd(2);
    expect(mid).toEqual({ shown: false, reason: 'sdk_unavailable' });

    const onError = vi.fn();
    const rew = await wrapper.requestRewardedAd({ onAdError: onError });
    expect(rew).toEqual({ shown: false, reason: 'sdk_unavailable' });
    expect(onError).toHaveBeenCalledWith('sdk_unavailable');
  });

  it('tracks idempotent gameplayStart / gameplayStop and triggers happytime', async () => {
    const init = vi.fn().mockResolvedValue(undefined);
    const gameplayStart = vi.fn();
    const gameplayStop = vi.fn();
    const happytime = vi.fn();
    const mockSdk: CrazyGamesRawSDK = {
      init,
      game: { gameplayStart, gameplayStop, happytime },
    };

    const wrapper = new CrazyGamesSDKWrapper({ sdk: mockSdk });
    expect(wrapper.isAvailable()).toBe(true);
    expect(await wrapper.init()).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);

    wrapper.gameplayStart();
    wrapper.gameplayStart(); // duplicate ignored
    expect(gameplayStart).toHaveBeenCalledTimes(1);

    wrapper.gameplayStop();
    wrapper.gameplayStop(); // duplicate ignored
    expect(gameplayStop).toHaveBeenCalledTimes(1);

    wrapper.happytime();
    expect(happytime).toHaveBeenCalledTimes(1);
  });

  it('skips first run and enforces >= 120s cooldown for midgame ads with pause/mute callbacks', async () => {
    let clock = 10_000;
    const requestAd = vi.fn((_type: string, cb: CrazyAdCallbacks) => {
      cb.adStarted?.();
      cb.adFinished?.();
    });
    const wrapper = new CrazyGamesSDKWrapper({
      sdk: { ad: { requestAd } },
      now: () => clock,
      midgameCooldownMs: 120_000,
    });

    // Run 1 skipped
    const r1 = await wrapper.requestMidgameAd(1);
    expect(r1).toEqual({ shown: false, reason: 'first_run_skipped' });
    expect(requestAd).not.toHaveBeenCalled();

    // Run 2 allowed
    const events: string[] = [];
    const r2 = await wrapper.requestMidgameAd(2, {
      onAdStarted: () => events.push('mute+pause'),
      onAdFinished: () => events.push('unmute+resume'),
    });
    expect(r2).toEqual({ shown: true, reason: 'completed' });
    expect(events).toEqual(['mute+pause', 'unmute+resume']);
    expect(requestAd).toHaveBeenCalledTimes(1);

    // 60s later -> still on cooldown
    clock += 60_000;
    const r3 = await wrapper.requestMidgameAd(3);
    expect(r3).toEqual({ shown: false, reason: 'cooldown' });
    expect(requestAd).toHaveBeenCalledTimes(1);

    // 120s total elapsed -> allowed again
    clock += 60_000;
    const r4 = await wrapper.requestMidgameAd(4);
    expect(r4).toEqual({ shown: true, reason: 'completed' });
    expect(requestAd).toHaveBeenCalledTimes(2);
  });

  it('treats the disabled SDK environment as standalone fallback, and allows local + crazygames', async () => {
    const requestAd = vi.fn();
    const disabledWrapper = new CrazyGamesSDKWrapper({ sdk: { environment: 'disabled', ad: { requestAd } } });
    expect(disabledWrapper.isAvailable()).toBe(false);
    expect(await disabledWrapper.requestMidgameAd(2)).toEqual({ shown: false, reason: 'sdk_unavailable' });

    const localWrapper = new CrazyGamesSDKWrapper({ sdk: { environment: 'local', ad: { requestAd } } });
    expect(localWrapper.isAvailable()).toBe(true);

    const portalWrapper = new CrazyGamesSDKWrapper({ sdk: { environment: 'crazygames', ad: { requestAd } } });
    expect(portalWrapper.isAvailable()).toBe(true);
    expect(requestAd).not.toHaveBeenCalled();
  });

  it('handles rewarded ad success and error callbacks cleanly', async () => {
    let shouldFail = false;
    const requestAd = vi.fn((_type: string, cb: CrazyAdCallbacks) => {
      cb.adStarted?.();
      if (shouldFail) cb.adError?.('adblock');
      else cb.adFinished?.();
    });
    const wrapper = new CrazyGamesSDKWrapper({ sdk: { ad: { requestAd } } });

    const okEvents: string[] = [];
    const ok = await wrapper.requestRewardedAd({
      onAdStarted: () => okEvents.push('start'),
      onAdFinished: () => okEvents.push('reward'),
      onAdError: () => okEvents.push('err'),
    });
    expect(ok).toEqual({ shown: true, reason: 'completed' });
    expect(okEvents).toEqual(['start', 'reward']);

    shouldFail = true;
    const failEvents: string[] = [];
    const fail = await wrapper.requestRewardedAd({
      onAdStarted: () => failEvents.push('start'),
      onAdFinished: () => failEvents.push('reward'),
      onAdError: () => failEvents.push('err'),
    });
    expect(fail).toEqual({ shown: false, reason: 'ad_error' });
    expect(failEvents).toEqual(['start', 'err']);
  });
});

describe('CrazyGamesSDKWrapper pre-init safety', () => {
  it('does not touch SDK module getters before init settles (they throw and log console.error)', async () => {
    let touched = 0;
    let initialized = false;
    const sdk = {
      environment: 'crazygames',
      init: async () => { initialized = true; },
      get ad() { if (!initialized) touched++; return { requestAd: () => {} }; },
      get game() { if (!initialized) touched++; return { gameplayStart: () => {} }; },
    };
    const wrapper = new CrazyGamesSDKWrapper();
    vi.stubGlobal('window', { CrazyGames: { SDK: sdk } });
    try {
      expect(wrapper.isAvailable()).toBe(false);
      expect(() => wrapper.gameplayStart()).not.toThrow();
      expect(wrapper.canRequestMidgameAd(3).allowed).toBe(false);
      expect(touched).toBe(0);
      await wrapper.init();
      expect(initialized).toBe(true);
      expect(wrapper.isAvailable()).toBe(true); // settled after init, portal environment
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
