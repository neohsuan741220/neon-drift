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
  private unlocked = false;
  private bassStepAccum = 0;
  private bassStepIndex = 0;

  constructor(initialMuted: boolean) {
    this.muted = initialMuted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.03);
    }
  }

  public unlock(): void {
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
      master.gain.value = this.muted ? 0 : 0.42;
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
    const now = this.ctx.currentTime;
    const playing = phase === 'playing';

    const normSpeed = Math.max(0, Math.min(1.6, (speedKmh - 160) / 260));
    const targetFreq = 62 + normSpeed * 92 + (nitroActive ? 42 : 0);
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
    this.engineSub.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(
      nitroActive ? 980 : 280 + normSpeed * 380,
      now,
      0.06
    );
    this.engineGain.gain.setTargetAtTime(playing ? (nitroActive ? 0.22 : 0.14) : 0.025, now, 0.08);

    if (this.driftGain && this.driftFilter) {
      this.driftGain.gain.setTargetAtTime(playing && drifting ? 0.14 : 0.0, now, 0.04);
      this.driftFilter.frequency.setTargetAtTime(nitroActive ? 2100 : 1450, now, 0.05);
    }

    // Subtle 128 BPM synthwave driving bassline pulse while racing
    if (playing && !this.muted) {
      this.bassStepAccum += dt;
      const stepSec = 60 / 128 / 2; // 8th notes
      if (this.bassStepAccum >= stepSec) {
        this.bassStepAccum -= stepSec;
        this.playBassNote(this.bassStepIndex++, nitroActive);
      }
    }
  }

  private playBassNote(step: number, nitroActive: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const notes = [55, 55, 65.41, 55, 73.42, 73.42, 82.41, 65.41];
    const freq = notes[step % notes.length] * (nitroActive ? 1.122 : 1.0);
    const now = this.ctx.currentTime;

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

  public handleEvents(events: readonly SimEvent[]): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'orb':
          this.playChime(660, 990, 0.09, 0.14);
          break;
        case 'nearMiss':
          this.playChime(520 + ev.combo * 45, 1040 + ev.combo * 55, 0.14, 0.22);
          break;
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
          this.playExplosion(0.36, 95);
          break;
        case 'crash':
          this.playExplosion(0.55, 62);
          break;
        case 'zoneChange':
          this.playChime(587, 1174, 0.28, 0.18);
          break;
        default:
          break;
      }
    }
  }

  private playChime(f0: number, f1: number, dur: number, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(this.masterGain);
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
}
