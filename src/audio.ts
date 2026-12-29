import type { GamePhase, SimEvent } from './sim/types';

export class NeonAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private driftFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;

  private muted = false;
  private externalMuted = false;
  private platformMuted = false;
  private unlocked = false;
  private nextBassTime = 0;
  private paused = false;
  private previousSpeed = 0;
  private gear = 0;
  private shiftUntil = 0;
  private bassStepIndex = 0;

  constructor(initialMuted: boolean) {
    this.muted = initialMuted;
  }

  public isMuted(): boolean {
    return this.muted || this.platformMuted;
  }

  public isPlatformMuted(): boolean {
    return this.platformMuted;
  }

  private applyMasterGain(): void {
    if (this.masterGain && this.ctx) {
      const target = (this.muted || this.externalMuted || this.platformMuted) ? 0 : 0.42;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  public setExternalMute(muted: boolean): void {
    this.externalMuted = muted;
    this.applyMasterGain();
  }

  public setPlatformMute(muted: boolean): void {
    this.platformMuted = muted;
    this.applyMasterGain();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend().catch(() => {});
    else {
      this.nextBassTime = this.ctx.currentTime;
      void this.ctx.resume().catch(() => {});
    }
  }

  public unlock(): void {
    if (this.paused) return;
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = (this.muted || this.externalMuted || this.platformMuted) ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine synth hum (sawtooth + sub triangle -> lowpass)
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 260;
      engineFilter.Q.value = 2.5;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 68;
      osc.connect(engineFilter);

      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.value = 34;
      sub.connect(engineFilter);

      engineFilter.connect(engineGain);
      engineGain.connect(master);
      osc.start();
      sub.start();

      this.engineOsc = osc;
      this.engineSub = sub;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;

      // Drift tire sparkle noise (looping white noise -> bandpass)
      const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;

      const driftFilter = ctx.createBiquadFilter();
      driftFilter.type = 'bandpass';
      driftFilter.frequency.value = 1450;
      driftFilter.Q.value = 3.2;

      const driftGain = ctx.createGain();
      driftGain.gain.value = 0.0;

      noise.connect(driftFilter);
      driftFilter.connect(driftGain);
      driftGain.connect(master);
      noise.start();

      this.driftFilter = driftFilter;
      this.driftGain = driftGain;

      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      this.unlocked = true;
    } catch {
      // Ignore audio init errors in headless browsers
    }
  }

  public update(
    dt: number,
    phase: GamePhase,
    speedKmh: number,
    drifting: boolean,
    nitroActive: boolean
  ): void {
    if (!this.ctx || !this.engineOsc || !this.engineSub || !this.engineFilter || !this.engineGain) {
      return;
    }
    if (this.paused || phase === 'paused') return;
    const now = this.ctx.currentTime;
    const playing = phase === 'playing';

    const normSpeed = Math.max(0, Math.min(1.6, (speedKmh - 160) / 260));
    const gear = Math.min(6, Math.floor(speedKmh / 65));
    if (gear !== this.gear) { this.shiftUntil = now + 0.12; this.gear = gear; }
    const load = Math.max(-1, Math.min(1, (speedKmh - this.previousSpeed) / Math.max(dt, 0.001) / 90));
    this.previousSpeed = speedKmh;
    const rpm = (speedKmh % 65) / 65;
    const targetFreq = (55 + rpm * 65 + gear * 8 + load * 12 + (nitroActive ? 28 : 0)) * (now < this.shiftUntil ? 0.78 : 1);
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
    this.engineSub.frequency.setTargetAtTime(targetFreq * (nitroActive ? 1.5 : 0.5), now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(
      nitroActive ? 980 : 280 + normSpeed * 380 + Math.max(0, load) * 240,
      now,
      0.06
    );
    this.engineGain.gain.setTargetAtTime(playing ? (nitroActive ? 0.22 : 0.14) : 0.025, now, 0.08);

    if (this.driftGain && this.driftFilter) {
      this.driftGain.gain.setTargetAtTime(playing && drifting ? 0.14 : 0.0, now, 0.04);
      this.driftFilter.frequency.setTargetAtTime(nitroActive ? 2100 : 1450, now, 0.05);
    }

    // Original eight-bar bass arrangement, scheduled against the audio clock.
    if (playing && !this.muted) {
      if (this.nextBassTime < now) this.nextBassTime = now;
      while (this.nextBassTime < now + 0.1) {
        this.playBassNote(this.bassStepIndex++, nitroActive, this.nextBassTime);
        this.nextBassTime += 60 / 128 / 2;
      }
    } else this.nextBassTime = now;
  }

  private playBassNote(step: number, nitroActive: boolean, now: number): void {
    if (!this.ctx || !this.masterGain) return;
    const bar = Math.floor(step / 8) % 8;
    const beat = step % 8;
    const roots = [0, 0, 5, 3, 0, 7, 5, 10];
    const contours = [[0, 12, 0, 7, 0, 0, 10, 7], [0, 0, 7, 12, 0, 10, 7, 3]];
    if (!nitroActive && (beat === 3 || (bar % 2 === 1 && beat === 6))) return;
    const freq = 49 * Math.pow(2, (roots[bar] + contours[bar % 2][beat]) / 12);

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(nitroActive ? 640 : 380, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + 0.16);

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public handleEvents(events: readonly SimEvent[], playerX = 0): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'orb':
          this.playChime(660, 990, 0.09, 0.14);
          break;
        case 'nearMiss': {
          const pan = Math.max(-0.85, Math.min(0.85, (ev.x - playerX) / 4.2));
          this.playChime(520 + ev.combo * 45, 1040 + ev.combo * 55, 0.14, 0.22, 0, pan);
          break;
        }
        case 'boostPad':
          this.playChime(440, 1320, 0.2, 0.22);
          break;
        case 'nitroStart':
          this.playNitroWhoosh();
          break;
        case 'smash':
          this.playExplosion(0.28, 130);
          this.playChime(420, 840, 0.12, 0.18);
          break;
        case 'shieldBreak':
          this.playChime(1800, 140, 0.32, 0.3);
          this.playChime(1250, 260, 0.22, 0.22);
          break;
        case 'crash':
          this.playExplosion(0.65, 62);
          this.playChime(180, 32, 0.6, 0.3);
          break;
        case 'nitroWarning':
          for (let i = 0; i < 4; i++) this.playChime(900 - i * 90, 650 - i * 70, 0.09, 0.2, i * 0.28);
          break;
        case 'driftRelease':
          this.playChime(360, 720, 0.16, 0.18);
          break;
        case 'missionComplete':
          this.playChime(660, 1320, 0.3, 0.2);
          break;
        case 'zoneChange':
          this.playChime(587, 1174, 0.28, 0.18);
          break;
        case 'apexDrift':
          this.playChime(740, 1480, 0.18, 0.18);
          this.playChime(1110, 1660, 0.16, 0.12, 0.04);
          break;
        case 'rampLaunch':
          this.playRampWhoosh();
          break;
        case 'overfly':
          this.playChime(880, 1760, 0.14, 0.18);
          break;
        case 'landingBoost':
          this.playLandingThump();
          break;
        case 'gateBreach':
          this.playExplosion(0.32, 165);
          this.playChime(620, 1440, 0.22, 0.24);
          break;
        case 'sectorEventStart':
          this.playChime(330, 660, 0.22, 0.2, 0);
          this.playChime(440, 880, 0.24, 0.2, 0.12);
          break;
        case 'sectorEventComplete':
          this.playChime(523, 1046, 0.2, 0.2, 0);
          this.playChime(659, 1318, 0.24, 0.2, 0.1);
          break;
        default:
          break;
      }
    }
  }

  private playChime(f0: number, f1: number, dur: number, vol: number, delay = 0, pan = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    if (pan !== 0 && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, now);
      gain.connect(panner);
      panner.connect(this.masterGain);
    } else {
      gain.connect(this.masterGain);
    }
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  private playNitroWhoosh(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.34);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  private playExplosion(dur: number, baseFreq: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Sub boom
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + dur);
    oscGain.gain.setValueAtTime(0.38, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    // Filtered noise burst
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + dur);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.32, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(now);
  }

  private playRampWhoosh(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.28);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  private playLandingThump(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.22);
    this.playChime(480, 960, 0.14, 0.16, 0.03);
  }
}
