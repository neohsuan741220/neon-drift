import { createMissions, advanceMissions } from './missions';
import { DeterministicRng } from './rng';
import { getUpcomingCurveWarning, sampleCurveSchedule } from './track';
import { computeDerivedStats, type DerivedStats } from './upgrades';
import {
  AIRBORNE_CLEARANCE_Y,
  FIXED_DT,
  GRAVITY,
  ROAD_HALF_WIDTH,
  SECTOR_EVENT_INTERVAL,
  type CarId,
  type RunMission,
  LANE_CENTERS,
  NITRO_MIN_ACTIVATE,
  PLAYER_MAX_X,
  ZONE_DISTANCE,
  ZONE_PALETTES,
  type BoostPad,
  type CreditOrb,
  type GamePhase,
  type InputState,
  type LaserGate,
  type PlayerState,
  type Ramp,
  type RunStats,
  type SectorEventKind,
  type SectorEventState,
  type SimEvent,
  type SimSnapshot,
  type TrafficArchetype,
  type TrafficCar,
  type UpgradeLevels,
} from './types';

const PLAYER_HALF_W = 0.92;
const PLAYER_HALF_L = 2.05;
const PLAYER_VISUAL_HALF_W = 1.14;
export const COMBO_DURATION = 4.2;
const MAX_COMBO = 10;

export class NeonDriftSim {
  private rng: DeterministicRng;
  private accumulator = 0;
  private nextEntityId = 1;
  private upgrades: UpgradeLevels;
  private derived: DerivedStats;

  private phase: GamePhase = 'title';
  private time = 0;
  private zoneIndex = 0;
  private curvature = 0;
  private targetCurvature = 0;
  private upcomingCurve: -1 | 0 | 1 = 0;
  private apexDriftTimer = 0;
  private apexCalloutCooldown = 0;

  private nextSectorEventDist = SECTOR_EVENT_INTERVAL;
  private sectorEventCount = 0;
  private sectorEvent: SectorEventState | null = null;
  private sectorEventElapsed = 0;

  private spawnDistanceAccum = 0;
  private waveCount = 0;
  private corridorLane = 1;
  private wavesInGroup = 0;
  private normalWavesSinceRamp = 0;
  private curveSeed: number | undefined;
  private driftReleaseTimer = 0;
  private nitroWarned = false;
  private timeSinceNitroEnd = Infinity;
  private pendingDistanceCredits = 0;
  private crashTimer = 0;
  private deathCause: string | null = null;
  private missions: RunMission[] = [];
  private passClearances = new Map<number, number>();

  private player: PlayerState;
  private combo = 1;
  private comboTimer = 0;
  private hitstopTimer = 0;
  private shakeIntensity = 0;
  private flashColor: string | null = null;
  private flashAlpha = 0;

  private traffic: TrafficCar[] = [];
  private orbs: CreditOrb[] = [];
  private boostPads: BoostPad[] = [];
  private ramps: Ramp[] = [];
  private laserGates: LaserGate[] = [];
  private stats: RunStats;
  private events: SimEvent[] = [];

  constructor(upgrades: UpgradeLevels, seed = 20261228, private carId: CarId = 'apex') {
    this.rng = new DeterministicRng(seed);
    this.upgrades = { ...upgrades };
    this.derived = computeDerivedStats(this.upgrades, this.carId);
    this.player = this.createInitialPlayer();
    this.stats = this.createInitialStats();
    this.seedTitleTraffic();
  }

  private createInitialPlayer(): PlayerState {
    return {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      airborne: false,
      airTime: 0,
      landingBoostTimer: 0,
      landingBounce: 0,
      apexDrifting: false,
      yaw: 0,
      roll: 0,
      pitch: 0,
      speed: this.derived.baseSpeed,
      baseSpeed: this.derived.baseSpeed,
      maxSpeed: this.derived.maxSpeed,
      nitro: 40,
      nitroCapacity: this.derived.nitroCapacity,
      nitroActive: false,
      driftStage: 'idle',
      driftTravel: 0,
      nitroRemaining: 0,
      drifting: false,
      driftTimer: 0,
      boostTimer: 0,
      shields: this.derived.maxShields,
      maxShields: this.derived.maxShields,
      invulnTimer: 0,
    };
  }

  private createInitialStats(): RunStats {
    return {
      score: 0,
      distance: 0,
      maxSpeedKmh: 0,
      driftReleases: 0,
      driftDistance: 0,
      nearMisses: 0,
      smashes: 0,
      orbsCollected: 0,
      maxCombo: 1,
      creditsEarned: 0,
      rampsCleared: 0,
      overflies: 0,
      apexDrifts: 0,
      sectorEventsSurvived: 0,
    };
  }

  private seedTitleTraffic(): void {
    this.traffic = [];
    this.orbs = [];
    this.boostPads = [];
    this.ramps = [];
    this.laserGates = [];
    for (let i = 0; i < 6; i++) {
      const lane = i % 4;
      this.traffic.push({
        id: this.nextEntityId++,
        lane,
        x: LANE_CENTERS[lane],
        z: -45 - i * 32,
        speed: 34 + (i % 3) * 6,
        width: 1.9,
        length: 4.2,
        archetype: (['coupe', 'cybertruck', 'interceptor'] as const)[i % 3],
        colorIndex: i % 5,
        nearMissed: false,
        smashed: false,
      });
    }
  }

  public setUpgrades(upgrades: UpgradeLevels): void {
    this.upgrades = { ...upgrades };
    this.derived = computeDerivedStats(this.upgrades, this.carId);
    if (this.phase !== 'playing') {
      this.player.maxShields = this.derived.maxShields;
      this.player.shields = this.derived.maxShields;
      this.player.nitroCapacity = this.derived.nitroCapacity;
    }
  }

  public setCar(carId: CarId): void {
    if (this.phase === 'playing' || this.phase === 'paused' || this.phase === 'crashing') return;
    this.carId = carId;
    this.setUpgrades(this.upgrades);
  }

  public pause(): void { if (this.phase === 'playing') this.phase = 'paused'; }
  public resume(): void { if (this.phase === 'paused') this.phase = 'playing'; }

  public revive(): boolean {
    if (this.phase !== 'gameover' && this.phase !== 'crashing') return false;
    if (this.pendingDistanceCredits > 0) {
      this.stats.creditsEarned = Math.max(0, this.stats.creditsEarned - this.pendingDistanceCredits);
      this.pendingDistanceCredits = 0;
    }
    this.phase = 'playing';
    this.crashTimer = 0;
    this.deathCause = null;
    this.player.shields = 1;
    this.player.invulnTimer = 2.6;
    this.player.y = 0;
    this.player.vy = 0;
    this.player.airborne = false;
    this.player.airTime = 0;
    this.player.speed = Math.max(this.derived.baseSpeed, this.player.speed * 0.85);
    this.traffic = this.traffic.filter((c) => c.z <= -32 || c.z >= 16);
    this.laserGates = this.laserGates.filter((g) => g.z <= -32 || g.z >= 16);
    this.ramps = this.ramps.filter((r) => r.z <= -32 || r.z >= 16);
    this.shakeIntensity = 0;
    this.flashAlpha = 0;
    return true;
  }

  public startRun(seed?: number, runIndex = 0): void {
    this.missions = createMissions(runIndex);
    this.deathCause = null;
    this.crashTimer = 0;
    this.driftReleaseTimer = 0;
    this.nitroWarned = false;
    this.timeSinceNitroEnd = Infinity;
    this.pendingDistanceCredits = 0;
    this.corridorLane = 1;
    this.wavesInGroup = 0;
    this.normalWavesSinceRamp = 0;
    this.curvature = 0;
    this.targetCurvature = 0;
    this.upcomingCurve = 0;
    this.apexDriftTimer = 0;
    this.apexCalloutCooldown = 0;
    this.nextSectorEventDist = SECTOR_EVENT_INTERVAL;
    this.sectorEventCount = 0;
    this.sectorEvent = null;
    this.sectorEventElapsed = 0;
    this.passClearances.clear();
    if (seed !== undefined) {
      this.rng = new DeterministicRng(seed);
      // Explicit seed: deterministic RNG + seed-varied curve schedule (>400 m).
      this.curveSeed = seed >>> 0;
    } else {
      // No seed (legacy/unit-test path): keep canonical curve schedule.
      this.curveSeed = undefined;
    }
    this.accumulator = 0;
    this.nextEntityId = 1;
    this.phase = 'playing';
    this.time = 0;
    this.zoneIndex = 0;
    this.spawnDistanceAccum = 0;
    this.waveCount = 0;
    this.derived = computeDerivedStats(this.upgrades, this.carId);
    this.player = this.createInitialPlayer();
    this.stats = this.createInitialStats();
    this.combo = 1;
    this.comboTimer = 0;
    this.hitstopTimer = 0;
    this.shakeIntensity = 0;
    this.flashColor = null;
    this.flashAlpha = 0;
    this.traffic = [];
    this.orbs = [];
    this.boostPads = [];
    this.ramps = [];
    this.laserGates = [];
    this.events = [];

    // Seed an inviting opening sightline (orbs + distant traffic)
    this.spawnOrbLine(LANE_CENTERS[1], -55, 4, 0.35);
    this.spawnTrafficCar(3, -95);
    this.spawnTrafficCar(0, -135);
    this.spawnBoostPad(2, -115);
  }

  public returnToTitle(): void {
    this.phase = 'title';
    this.events = [];
    this.stats = this.createInitialStats();
    this.deathCause = null;
    this.crashTimer = 0;
    this.curvature = 0;
    this.targetCurvature = 0;
    this.upcomingCurve = 0;
    this.sectorEvent = null;
    this.accumulator = 0;
    this.player = this.createInitialPlayer();
    this.player.nitro = 40;
    this.seedTitleTraffic();
  }

  /**
   * Advances simulation using a deterministic fixed 120 Hz accumulator.
   * Clamps frame dt to avoid spiral-of-death on tab switch.
   */
  public step(frameDt: number, input: InputState): SimEvent[] {
    this.events = [];
    if (this.phase === 'paused') return this.events;
    const clampedDt = Math.min(Math.max(frameDt, 0), 0.1);
    this.accumulator += clampedDt;

    while (this.accumulator >= FIXED_DT - 1e-9) {
      this.stepFixed(FIXED_DT, input);
      this.accumulator -= FIXED_DT;
      if (this.accumulator < 1e-9) this.accumulator = 0;
    }

    return this.events;
  }

  /** Advances exactly one fixed timestep (useful for deterministic testing). */
  public stepFixed(dt: number, input: InputState): void {
    if (this.phase === 'paused') return;
    this.time += dt;

    // Decay screen shake & flash
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 3.2);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.8);
    if (this.flashAlpha <= 0.001) {
      this.flashAlpha = 0;
      this.flashColor = null;
    }

    if (this.phase === 'title') {
      this.stepTitleAutopilot(dt);
      return;
    }

    if (this.phase === 'crashing') {
      this.crashTimer = Math.max(0, this.crashTimer - dt);
      this.player.speed *= Math.pow(0.04, dt);
      this.player.yaw += dt * 0.35;
      if (this.crashTimer <= 1e-9) this.phase = 'gameover';
      return;
    }

    if (this.phase === 'gameover') {
      this.player.speed = Math.max(12, this.player.speed - 28 * dt);
      this.player.vx *= Math.pow(0.05, dt);
      this.player.yaw *= Math.pow(0.05, dt);
      this.player.roll *= Math.pow(0.05, dt);
      return;
    }

    // Brief hitstop on big impacts (smash / shield break)
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    const p = this.player;
    const steer = Math.max(-1, Math.min(1, input.steer));

    // Update Track Curvature & Upcoming Curve Telegraph
    if (this.sectorEvent?.kind === 'apex_rush') {
      this.sectorEventElapsed += dt;
      this.targetCurvature = Math.sin(this.sectorEventElapsed * 0.85) * 0.88;
      this.upcomingCurve = this.targetCurvature > 0.25 ? 1 : this.targetCurvature < -0.25 ? -1 : 0;
    } else {
      const seg = sampleCurveSchedule(this.stats.distance, this.curveSeed);
      this.targetCurvature = seg.targetCurvature;
      this.upcomingCurve = getUpcomingCurveWarning(this.stats.distance, p.speed, this.curvature, this.curveSeed);
    }
    this.curvature += (this.targetCurvature - this.curvature) * Math.min(1, 1.35 * dt);

    // Nitro activation & drain
    if (input.nitro && !p.nitroActive && p.nitro >= NITRO_MIN_ACTIVATE) {
      p.nitroActive = true;
      this.nitroWarned = false;
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.45);
      this.triggerFlash('#00f0ff', 0.32);
      this.events.push({ type: 'nitroStart' });
    }

    if (p.nitroActive) {
      p.nitro -= this.derived.nitroDrainRate * dt;
      if (p.nitro <= 0) {
        p.nitro = 0;
        p.nitroActive = false;
        this.timeSinceNitroEnd = 0;
        this.events.push({ type: 'nitroEnd' });
      }
    } else if (Number.isFinite(this.timeSinceNitroEnd)) {
      this.timeSinceNitroEnd += dt;
    }

    p.nitroRemaining = p.nitroActive ? p.nitro / this.derived.nitroDrainRate : 0;
    if (p.nitroActive && p.nitroRemaining <= 1.2 && !this.nitroWarned) {
      this.nitroWarned = true;
      this.events.push({ type: 'nitroWarning' });
    }

    // Timers
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);
    if (p.landingBoostTimer > 0) p.landingBoostTimer = Math.max(0, p.landingBoostTimer - dt);
    if (p.landingBounce > 0) p.landingBounce = Math.max(0, p.landingBounce - dt * 4.5);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (this.apexCalloutCooldown > 0) this.apexCalloutCooldown = Math.max(0, this.apexCalloutCooldown - dt);
    if (this.combo > 1) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
        this.comboTimer = 0;
      }
    }

    // Speed progression with distance
    const progression = Math.min(1, this.stats.distance / 5500);
    let targetSpeed = this.derived.baseSpeed + (this.derived.maxSpeed - this.derived.baseSpeed) * progression;
    if (p.boostTimer > 0) targetSpeed += 24;
    if (p.landingBoostTimer > 0) targetSpeed *= 1.18;
    if (p.nitroActive) targetSpeed *= this.derived.nitroSpeedBonus;

    // Drifting slightly trims raw speed unless in Nitro or airborne, rewarding skill
    const isDrifting = !p.airborne && input.drift && Math.abs(steer) > 0.12;
    p.drifting = isDrifting;
    if (isDrifting && !p.nitroActive) {
      targetSpeed *= 0.94;
    }

    const speedLerp = p.nitroActive ? 7.5 : 3.2;
    const prevSpeed = p.speed;
    p.speed += (targetSpeed - p.speed) * Math.min(1, speedLerp * dt);
    const accel = (p.speed - prevSpeed) / dt;

    // Lateral steering + Drift physics + Centrifugal force on curves
    const maxLatSpeed = isDrifting ? 15.8 : 11.2;
    const steerAuthority = this.derived.steerAccel * (p.airborne ? 0.65 : isDrifting ? 1.45 : 1.0);
    // Centrifugal force pushes player toward outside of turn (-sign(curvature))
    const centrifugalVx = p.airborne
      ? 0
      : Math.max(-5.2, Math.min(5.2, -this.curvature * (p.speed / 72) * 4.8));
    const targetVx = steer * maxLatSpeed + centrifugalVx;
    const dv = targetVx - p.vx;
    const maxDv = steerAuthority * dt;
    if (Math.abs(dv) <= maxDv) {
      p.vx = targetVx;
    } else {
      p.vx += Math.sign(dv) * maxDv;
    }

    const previousX = p.x;
    p.x += p.vx * dt;
    if (p.x < -PLAYER_MAX_X) {
      p.x = -PLAYER_MAX_X;
      p.vx = Math.max(0, p.vx);
    } else if (p.x > PLAYER_MAX_X) {
      p.x = PLAYER_MAX_X;
      p.vx = Math.min(0, p.vx);
    }

    // Airtime vertical physics
    if (p.airborne) {
      p.y += p.vy * dt;
      p.vy -= GRAVITY * dt;
      p.airTime += dt;
      if (p.y <= 0) {
        p.y = 0;
        p.vy = 0;
        p.airborne = false;
        p.landingBoostTimer = 1.0;
        p.landingBounce = 1.0;
        this.stats.rampsCleared += 1;
        this.bumpCombo(1);
        const pts = Math.round(250 * this.combo * this.derived.scoreMultiplier);
        this.stats.score += pts;
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.3);
        this.triggerFlash('#00f0ff', 0.2);
        this.events.push({
          type: 'landingBoost',
          x: p.x,
          z: 0,
          airTime: p.airTime,
          points: pts,
        });
      }
    }

    // Car visual attitude (yaw, roll, pitch)
    const targetYaw = isDrifting
      ? -steer * 0.42 - (p.vx / maxLatSpeed) * 0.1
      : -(p.vx / 14) * 0.16;
    const targetRoll = (p.vx / 14) * (isDrifting ? 0.24 : 0.14);
    const targetPitch = p.airborne
      ? Math.max(-0.22, Math.min(0.28, p.vy * 0.019))
      : Math.max(-0.08, Math.min(0.1, -accel * 0.0012));

    p.yaw += (targetYaw - p.yaw) * Math.min(1, 12 * dt);
    p.roll += (targetRoll - p.roll) * Math.min(1, 11 * dt);
    p.pitch += (targetPitch - p.pitch) * Math.min(1, 9 * dt);

    const lateralSpeed = Math.abs(p.x - previousX) / dt;
    const scraping = Math.abs(p.x) >= ROAD_HALF_WIDTH - 1.5;
    const slipping = isDrifting && !scraping && lateralSpeed > 0.6 && Math.abs(p.yaw) > 0.1;
    p.drifting = slipping;

    const isApex =
      slipping &&
      Math.abs(this.curvature) >= 0.22 &&
      Math.sign(steer) === Math.sign(this.curvature);
    p.apexDrifting = isApex;

    if (scraping || p.airborne) {
      this.resetDrift();
      if (scraping) this.comboTimer = Math.max(0, this.comboTimer - dt * 2);
    } else if (slipping) {
      if (p.driftStage === 'idle' || p.driftStage === 'releasing') {
        this.resetDrift();
        p.driftStage = 'entry';
      }
      p.driftTimer += dt;
      p.driftTravel += lateralSpeed * dt;
      this.stats.driftDistance += p.speed * dt;
      if (p.driftTimer >= 0.22 && p.driftTravel >= 1) p.driftStage = 'sustained';
      if (p.driftStage === 'sustained' && !p.nitroActive) {
        const apexMult = isApex ? 1.5 : 1.0;
        p.nitro = Math.min(
          p.nitroCapacity,
          p.nitro + this.derived.driftNitroRate * apexMult * Math.min(1, lateralSpeed / 7.5) * dt
        );
      }
      if (isApex) {
        this.apexDriftTimer += dt;
        this.stats.score += p.speed * dt * 1.1 * this.combo * this.derived.scoreMultiplier;
        if (this.apexDriftTimer >= 0.35 && this.apexCalloutCooldown <= 0) {
          this.apexDriftTimer = 0;
          this.apexCalloutCooldown = 1.6;
          this.stats.apexDrifts += 1;
          this.bumpCombo(1);
          const pts = Math.round(220 * this.combo * this.derived.scoreMultiplier);
          this.stats.score += pts;
          this.events.push({ type: 'apexDrift', x: p.x, z: 0, points: pts, combo: this.combo });
        }
      } else {
        this.apexDriftTimer = Math.max(0, this.apexDriftTimer - dt * 2);
      }
    } else if (!input.drift && p.driftStage === 'sustained') {
      p.driftStage = 'releasing';
      this.driftReleaseTimer = 0.8;
    } else if (p.driftStage === 'releasing') {
      this.driftReleaseTimer -= dt;
      if (Math.abs(steer) < 0.12 && Math.abs(p.vx - centrifugalVx) < 1.2 && Math.abs(p.yaw) < 0.12) {
        const bonus = Math.min(18, 6 + p.driftTravel * 2);
        const earnedNitro = p.nitroActive ? 0 : Math.min(p.nitroCapacity - p.nitro, bonus);
        p.nitro += earnedNitro;
        this.bumpCombo(1);
        this.stats.driftReleases++;
        this.events.push({ type: 'driftRelease', nitro: earnedNitro });
        this.resetDrift();
      } else if (this.driftReleaseTimer <= 0 || input.drift) this.resetDrift();
    } else if (!input.drift) this.resetDrift();

    if (!input.drift && !scraping && !p.nitroActive) {
      p.nitro = Math.min(p.nitroCapacity, p.nitro + 1.6 * dt);
    }

    // Distance & Score
    const dz = p.speed * dt;
    this.stats.distance += dz;
    const kmh = p.speed * 3.6;
    if (kmh > this.stats.maxSpeedKmh) this.stats.maxSpeedKmh = kmh;

    const nitroScoreBonus = p.nitroActive ? 1.75 : 1.0;
    const sectorBonus = this.sectorEvent ? this.sectorEvent.scoreMultiplier : 1.0;
    this.stats.score += dz * 1.4 * this.combo * this.derived.scoreMultiplier * nitroScoreBonus * sectorBonus;

    // Zone progression
    const newZone = Math.floor(this.stats.distance / ZONE_DISTANCE) % ZONE_PALETTES.length;
    if (newZone !== this.zoneIndex) {
      this.zoneIndex = newZone;
      this.events.push({
        type: 'zoneChange',
        zoneIndex: this.zoneIndex,
        zoneName: ZONE_PALETTES[this.zoneIndex].name,
      });
    }

    // Sector High-Tension Events (every 600m, synced with 1200m zone transitions)
    this.updateSectorEvent(dt);

    // Spawn waves based on distance traveled
    this.spawnDistanceAccum += dz;
    const waveSpacing = this.sectorEvent?.kind === 'laser_gauntlet'
      ? 86
      : 100 - progression * 15;
    while (this.spawnDistanceAccum >= waveSpacing) {
      this.spawnDistanceAccum -= waveSpacing;
      this.spawnWave();
    }

    // Update entities & check collisions
    this.updateRamps(dz);
    this.updateTraffic(dt, dz);
    if (this.phase !== 'playing') return;
    this.updateOrbs(dt, dz);
    this.updateBoostPads(dz);
    this.updateLaserGates(dz);
    for (const mission of advanceMissions(this.missions, this.stats)) {
      this.events.push({ type: 'missionComplete', label: mission.label, reward: mission.reward });
    }
  }

  private updateSectorEvent(dt: number): void {
    if (this.sectorEvent) {
      this.sectorEvent.remaining -= dt;
      if (this.sectorEvent.remaining <= 0) {
        const finished = this.sectorEvent;
        this.sectorEvent = null;
        this.sectorEventElapsed = 0;
        // Schedule the next event relative to when this one ENDS, so high-speed
        // runs always get >= SECTOR_EVENT_INTERVAL of normal highway in between.
        this.nextSectorEventDist = Math.max(this.nextSectorEventDist, this.stats.distance + SECTOR_EVENT_INTERVAL);
        this.stats.sectorEventsSurvived += 1;
        const bonus = Math.round(750 * this.derived.scoreMultiplier);
        this.stats.score += bonus;
        this.stats.creditsEarned += 60;
        this.triggerFlash('#00ff9d', 0.28);
        this.events.push({
          type: 'sectorEventComplete',
          kind: finished.kind,
          title: finished.title,
          bonus,
        });
      }
      return;
    }

    if (this.stats.distance >= this.nextSectorEventDist) {
      const kind: SectorEventKind = this.sectorEventCount % 2 === 0 ? 'laser_gauntlet' : 'apex_rush';
      this.sectorEventCount += 1;
      this.sectorEventElapsed = 0;
      const duration = 14;
      const title = kind === 'laser_gauntlet' ? 'LASER GAUNTLET' : 'APEX RUSH';
      const subtitle =
        kind === 'laser_gauntlet'
          ? 'THREAD THE GREEN GAP · OR SHATTER WITH NITRO'
          : 'CARVE THE INSIDE APEX · 1.5× SECTOR BONUS';
      this.sectorEvent = {
        kind,
        title,
        subtitle,
        remaining: duration,
        duration,
        scoreMultiplier: kind === 'apex_rush' ? 1.5 : 1.25,
      };
      this.events.push({
        type: 'sectorEventStart',
        kind,
        title,
        subtitle,
        duration,
      });
    }
  }

  private resetDrift(): void {
    this.player.driftStage = 'idle';
    this.player.driftTravel = 0;
    this.player.driftTimer = 0;
    this.player.apexDrifting = false;
    this.apexDriftTimer = 0;
  }

  private stepTitleAutopilot(dt: number): void {
    const p = this.player;
    p.speed = 68;
    this.curvature = Math.sin(this.time * 0.28) * 0.45;
    this.targetCurvature = this.curvature;
    const targetX = Math.sin(this.time * 0.55) * 3.2;
    const prevX = p.x;
    p.x += (targetX - p.x) * Math.min(1, 2.5 * dt);
    p.vx = (p.x - prevX) / dt;
    p.yaw = -p.vx * 0.03;
    p.roll = p.vx * 0.025;
    p.pitch = 0;
    p.drifting = false;
    p.apexDrifting = false;
    p.nitroActive = false;

    const dz = p.speed * dt;
    this.stats.distance += dz;

    for (const car of this.traffic) {
      car.z += (p.speed - car.speed) * dt;
      if (car.z > 24) {
        car.z = -210 - this.rng.range(0, 40);
        car.lane = this.rng.int(0, 3);
        car.x = LANE_CENTERS[car.lane];
      }
    }
  }

  private bumpCombo(amount: number): void {
    this.combo = Math.min(MAX_COMBO, this.combo + amount);
    this.comboTimer = COMBO_DURATION;
    if (this.combo > this.stats.maxCombo) {
      this.stats.maxCombo = this.combo;
    }
  }

  private triggerFlash(color: string, alpha: number): void {
    this.flashColor = color;
    this.flashAlpha = Math.max(this.flashAlpha, alpha);
  }

  private spawnGauntletLaserGate(openLane: number, spawnZ: number): void {
    // Left laser segment covering all lanes < openLane
    if (openLane > 0) {
      const leftCount = openLane;
      const leftCenterX = (LANE_CENTERS[0] + LANE_CENTERS[openLane - 1]) * 0.5;
      const leftWidth = leftCount * 3.0 - 0.36;
      this.laserGates.push({
        id: this.nextEntityId++,
        x: leftCenterX,
        z: spawnZ,
        width: leftWidth,
        smashed: false,
        gapLane: openLane,
        gapX: LANE_CENTERS[openLane],
        isGauntlet: true,
      });
    }
    // Right laser segment covering all lanes > openLane
    if (openLane < 3) {
      const rightCount = 3 - openLane;
      const rightCenterX = (LANE_CENTERS[openLane + 1] + LANE_CENTERS[3]) * 0.5;
      const rightWidth = rightCount * 3.0 - 0.36;
      this.laserGates.push({
        id: this.nextEntityId++,
        x: rightCenterX,
        z: spawnZ,
        width: rightWidth,
        smashed: false,
        gapLane: openLane,
        gapX: openLane === 0 ? LANE_CENTERS[openLane] : undefined,
        isGauntlet: true,
      });
    }
    this.spawnOrbLine(LANE_CENTERS[openLane], spawnZ + 8, 4, 0);
  }

  private spawnWave(): void {
    this.waveCount++;
    const spawnZ = -215;
    const difficulty = Math.min(1, this.stats.distance / 4500);

    // Keep the corridor open until ALL preceding hazards have passed. A new
    // group changes at most one lane, with 215m of unobstructed approach.
    if (this.wavesInGroup >= 3) {
      if (this.traffic.some(car => car.z < 12) || this.laserGates.some(gate => gate.z < 12)) {
        this.spawnOrbLine(LANE_CENTERS[this.corridorLane], spawnZ, 3, 0);
        return;
      }
      this.corridorLane = Math.max(0, Math.min(3, this.corridorLane + this.rng.pick([-1, 1])));
      this.wavesInGroup = 0;
      this.spawnBoostPad(this.corridorLane, spawnZ + 20);
    }
    this.wavesInGroup++;
    const openLane = this.corridorLane;
    const otherLanes = [0, 1, 2, 3].filter(l => l !== openLane);

    // Sector Event: LASER GAUNTLET spawns full-road laser gates with a bright open gap
    if (this.sectorEvent?.kind === 'laser_gauntlet') {
      this.spawnGauntletLaserGate(openLane, spawnZ);
      // Every other gauntlet wave also gives a ramp option in an adjacent lane to jump over the laser!
      if (this.waveCount % 2 === 0) {
        const rampLane = otherLanes[0];
        this.spawnRamp(LANE_CENTERS[rampLane], spawnZ + 30, 2.8);
      }
      return;
    }

    // Sector Event: APEX RUSH spawns dense orb ribbons along the inside apex + light traffic
    if (this.sectorEvent?.kind === 'apex_rush') {
      this.spawnTrafficCar(otherLanes[0], spawnZ - 6);
      this.spawnOrbLine(LANE_CENTERS[openLane], spawnZ + 12, 6, this.curvature * 0.25);
      return;
    }

    // Neon Ramp + 3-lane blockade wave (every 4th normal wave after wave 2).
    // Counted with a dedicated counter so sector-event waves and corridor
    // breathers (which return early above) can never starve the setpiece.
    if (this.waveCount >= 3 && this.normalWavesSinceRamp >= 3) {
      this.normalWavesSinceRamp = 0;
      for (const lane of otherLanes) {
        // Stationary roadblock cars stay aligned 34 m past the wide ramp so normal-speed
        // launches fly cleanly over them (OVERFLY!) instead of jumping over empty asphalt.
        this.spawnTrafficCar(lane, spawnZ - 8, 0, 'cybertruck');
      }
      // 2-lane wide neon launch ramp spanning openLane and an adjacent blocked lane
      const adjLane = openLane < 3 ? openLane + 1 : openLane - 1;
      const rampCenterX = (LANE_CENTERS[openLane] + LANE_CENTERS[adjLane]) * 0.5;
      this.spawnRamp(rampCenterX, spawnZ + 26, 5.4);
      this.spawnAerialOrbArc(rampCenterX, spawnZ + 16, spawnZ - 16, 5);
      return;
    }
    this.normalWavesSinceRamp++;

    // Decide how many traffic cars in this wave (1 to 2, occasionally 3 at high difficulty)
    const roll = this.rng.next();
    let count = 1;
    if (roll < 0.35 + difficulty * 0.35) count = 2;
    if (difficulty > 0.35 && roll < 0.14 + difficulty * 0.14) count = 3;

    // Shuffle otherLanes deterministically
    for (let i = otherLanes.length - 1; i > 0; i--) {
      const j = this.rng.int(0, i);
      [otherLanes[i], otherLanes[j]] = [otherLanes[j], otherLanes[i]];
    }

    // Occasional laser gate (every 6th wave, or 3rd in Zone 3)
    if (this.waveCount >= 4 && this.waveCount % (this.zoneIndex === 2 ? 3 : 6) === 0) {
      const gateLanes = this.rng.next() < 0.5 ? 2 : 1;
      let gateCenterX: number;
      let gateWidth: number;
      if (gateLanes === 2) {
        const pairs = [
          [0, 1],
          [1, 2],
          [2, 3],
        ].filter(([a, b]) => a !== openLane && b !== openLane);
        const pair = pairs.length > 0 ? this.rng.pick(pairs) : [0, 1];
        gateCenterX = (LANE_CENTERS[pair[0]] + LANE_CENTERS[pair[1]]) * 0.5;
        gateWidth = 5.4;
      } else {
        const lane = otherLanes[0];
        gateCenterX = LANE_CENTERS[lane];
        gateWidth = 2.6;
      }
      this.laserGates.push({
        id: this.nextEntityId++,
        x: gateCenterX,
        z: spawnZ,
        width: gateWidth,
        smashed: false,
      });
      this.spawnOrbLine(LANE_CENTERS[openLane], spawnZ + 8, 4, 0);
      return;
    }

    for (let i = 0; i < count; i++) {
      const lane = otherLanes[i];
      const zOffset = i * this.rng.range(-10, 10);
      this.spawnTrafficCar(lane, spawnZ + zOffset);
    }

    // Orbs or Boost Pad in open lane
    const bonusRoll = this.rng.next();
    if (bonusRoll < 0.58) {
      const curve = this.rng.range(-0.35, 0.35);
      this.spawnOrbLine(LANE_CENTERS[openLane], spawnZ - 6, this.rng.int(3, 5), curve);
    } else if (bonusRoll < 0.78) {
      this.spawnBoostPad(openLane, spawnZ);
    }
  }

  private spawnTrafficCar(
    lane: number,
    z: number,
    speedOverride?: number,
    archetypeOverride?: TrafficArchetype,
  ): void {
    const archetypes: readonly TrafficArchetype[] = ['coupe', 'cybertruck', 'interceptor'];
    const archetype =
      archetypeOverride ??
      (this.zoneIndex === 1 && this.rng.next() < 0.6 ? 'cybertruck' : this.rng.pick(archetypes));
    const width = archetype === 'cybertruck' ? 2.1 : 1.85;
    const length = archetype === 'cybertruck' ? 4.7 : archetype === 'interceptor' ? 4.3 : 4.0;
    const baseSpeed =
      archetype === 'interceptor'
        ? this.rng.range(40, 50)
        : archetype === 'cybertruck'
          ? this.rng.range(26, 35)
          : this.rng.range(32, 42);
    const finalSpeed = speedOverride !== undefined ? speedOverride : baseSpeed + (this.zoneIndex === 2 ? 8 : 0);

    this.traffic.push({
      id: this.nextEntityId++,
      lane,
      x: LANE_CENTERS[lane],
      z,
      speed: finalSpeed,
      width,
      length,
      archetype,
      colorIndex: this.rng.int(0, 4),
      nearMissed: false,
      smashed: false,
      overflown: false,
    });
  }

  private spawnOrbLine(startX: number, startZ: number, count: number, curvePerOrb: number): void {
    for (let i = 0; i < count; i++) {
      const x = Math.max(-PLAYER_MAX_X + 0.5, Math.min(PLAYER_MAX_X - 0.5, startX + i * curvePerOrb));
      this.orbs.push({
        id: this.nextEntityId++,
        x,
        y: 0,
        z: startZ - i * 6.5,
        collected: false,
        phase: i * 0.5,
      });
    }
  }

  private spawnAerialOrbArc(x: number, startZ: number, endZ: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const t = count <= 1 ? 0.5 : i / (count - 1);
      const z = startZ + (endZ - startZ) * t;
      const y = 1.55 + Math.sin(t * Math.PI) * 2.25;
      this.orbs.push({
        id: this.nextEntityId++,
        x,
        y,
        z,
        collected: false,
        phase: i * 0.6,
      });
    }
  }

  private spawnRamp(x: number, z: number, width: number): void {
    this.ramps.push({
      id: this.nextEntityId++,
      x,
      z,
      width,
      length: 11.0,
      triggered: false,
    });
  }

  private spawnBoostPad(lane: number, z: number): void {
    this.boostPads.push({
      id: this.nextEntityId++,
      lane,
      x: LANE_CENTERS[lane],
      z,
      triggered: false,
    });
  }

  private updateRamps(dz: number): void {
    const p = this.player;
    const survivors: Ramp[] = [];

    for (const ramp of this.ramps) {
      ramp.z += dz;
      const hitW = ramp.width * 0.5 + PLAYER_HALF_W * 0.65;
      if (!ramp.triggered && !p.airborne && Math.abs(p.x) < ROAD_HALF_WIDTH - 1.5 && Math.abs(ramp.x - p.x) < hitW && Math.abs(ramp.z) < ramp.length * 0.45) {
        ramp.triggered = true;
        const launchVy = Math.max(13.5, Math.min(16.5, 13.5 + Math.max(0, p.speed - 60) * 0.035));
        p.vy = launchVy;
        p.airborne = true;
        p.airTime = 0;
        p.y = 0.25;
        this.resetDrift();
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.26);
        this.events.push({ type: 'rampLaunch', x: p.x, z: 0, vy: launchVy });
      }
      if (ramp.z < 24) {
        survivors.push(ramp);
      }
    }

    this.ramps = survivors;
  }

  private updateTraffic(dt: number, _dz: number): void {
    const p = this.player;
    const survivors: TrafficCar[] = [];

    // Prevent moving traffic from rear-ending or clipping through slower/stationary roadblock cars in the same lane
    for (const car of this.traffic) {
      if (car.smashed || car.speed <= 0) continue;
      for (const other of this.traffic) {
        if (other === car || other.smashed || other.lane !== car.lane) continue;
        // other is ahead of car in world space when other.z < car.z
        const gap = car.z - other.z;
        if (gap > 0 && gap < 10 && car.speed > other.speed) {
          car.speed = other.speed;
        }
      }
    }

    for (const car of this.traffic) {
      if (car.smashed) continue;
      car.z += (p.speed - car.speed) * dt;

      const dx = Math.abs(car.x - p.x);
      const dzAbs = Math.abs(car.z);
      const hitW = PLAYER_HALF_W + car.width * 0.44;
      const hitL = PLAYER_HALF_L + car.length * 0.44;

      if (dx < hitW && dzAbs < hitL) {
        if (p.y > AIRBORNE_CLEARANCE_Y) {
          // Safely fly OVER traffic in mid-air!
          if (!car.overflown) {
            car.overflown = true;
            this.stats.overflies += 1;
            this.bumpCombo(1);
            const pts = Math.round(320 * this.combo * this.derived.scoreMultiplier);
            this.stats.score += pts;
            this.stats.creditsEarned += 18;
            this.events.push({
              type: 'overfly',
              x: car.x,
              z: car.z,
              points: pts,
              combo: this.combo,
            });
          }
          if (car.z < 24) survivors.push(car);
          continue;
        }
        if (p.nitroActive) {
          // NITRO OVERDRIVE SMASH!
          car.smashed = true;
          this.bumpCombo(1);
          const pts = Math.round(500 * this.combo * this.derived.scoreMultiplier);
          this.stats.score += pts;
          this.stats.smashes += 1;
          this.stats.creditsEarned += 25;
          this.hitstopTimer = 0.032;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.75);
          this.triggerFlash('#ffaa00', 0.35);
          this.events.push({
            type: 'smash',
            x: car.x,
            z: car.z,
            points: pts,
            combo: this.combo,
            colorIndex: car.colorIndex,
          });
          continue;
        } else if (p.invulnTimer <= 0) {
          this.handleHazardCollision(car.x, car.z, car);
          if (this.phase === 'crashing') {
            survivors.push(car);
            break;
          }
          continue;
        }
      }

      // Measure minimum physical edge clearance throughout longitudinal overlap
      const projectedPlayerWidth = PLAYER_VISUAL_HALF_W * Math.abs(Math.cos(p.yaw)) + PLAYER_HALF_L * Math.abs(Math.sin(p.yaw));
      const clearance = dx - (projectedPlayerWidth + car.width * 0.5);
      if (dzAbs < PLAYER_HALF_L + car.length * 0.5 && p.y <= AIRBORNE_CLEARANCE_Y) {
        this.passClearances.set(car.id, Math.min(this.passClearances.get(car.id) ?? Infinity, clearance));
      }
      const gap = this.passClearances.get(car.id);
      if (!car.nearMissed && car.z > PLAYER_HALF_L + car.length * 0.5 && gap !== undefined) {
        this.passClearances.delete(car.id);
        car.nearMissed = true;
        if (gap < 0 || gap > 0.6 || p.nitroActive || p.invulnTimer > 0) {
          if (car.z < 24) survivors.push(car);
          continue;
        }
        const tier = gap <= 0.22 ? 'RAZOR' : 'CLOSE';
        this.bumpCombo(1);
        const pts = Math.round((tier === 'RAZOR' ? 400 : 250) * this.combo * this.derived.scoreMultiplier);
        this.stats.score += pts;
        this.stats.nearMisses += 1;
        this.stats.creditsEarned += 15;
        if (!p.nitroActive) {
          p.nitro = Math.min(p.nitroCapacity, p.nitro + 18);
        }
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
        this.triggerFlash('#00f0ff', 0.2);
        this.events.push({
          type: 'nearMiss',
          tier,
          clearance: gap,
          x: car.x,
          z: car.z,
          points: pts,
          combo: this.combo,
        });
      }

      if (car.z < 24) {
        survivors.push(car);
      }
    }

    this.traffic = survivors;
    const aliveIds = new Set(survivors.map(car => car.id));
    for (const id of this.passClearances.keys()) if (!aliveIds.has(id)) this.passClearances.delete(id);
  }

  private updateOrbs(dt: number, dz: number): void {
    const p = this.player;
    const magnet = this.derived.orbMagnetRadius;
    const survivors: CreditOrb[] = [];

    for (const orb of this.orbs) {
      if (orb.collected) continue;
      orb.z += dz;
      orb.phase += dt * 4.5;

      const dx = p.x - orb.x;
      const dy = p.y - orb.y;
      const distZ = -orb.z;
      const dist = Math.hypot(dx, dy, distZ);

      // 3D Magnet pull
      if (dist < magnet && dist > 0.01) {
        const pull = 22 * dt;
        orb.x += (dx / dist) * pull;
        orb.y += (dy / dist) * pull;
        orb.z += (distZ / dist) * pull;
      }

      if (Math.abs(orb.x - p.x) < 1.35 && Math.abs(orb.y - p.y) < 1.95 && Math.abs(orb.z) < 2.2) {
        orb.collected = true;
        this.comboTimer = Math.max(this.comboTimer, COMBO_DURATION * 0.85);
        const aerialBonus = orb.y > 0.6 ? 1.5 : 1.0;
        const pts = Math.round(100 * aerialBonus * this.combo * this.derived.scoreMultiplier);
        const credits = orb.y > 0.6 ? 18 : 12;
        this.stats.score += pts;
        this.stats.orbsCollected += 1;
        this.stats.creditsEarned += credits;
        if (!p.nitroActive) {
          p.nitro = Math.min(p.nitroCapacity, p.nitro + (orb.y > 0.6 ? 9 : 6));
        }
        this.events.push({
          type: 'orb',
          x: orb.x,
          z: orb.z,
          points: pts,
          credits,
        });
        continue;
      }

      if (orb.z < 18) {
        survivors.push(orb);
      }
    }

    this.orbs = survivors;
  }

  private updateBoostPads(dz: number): void {
    const p = this.player;
    const survivors: BoostPad[] = [];

    for (const pad of this.boostPads) {
      pad.z += dz;
      if (!pad.triggered && !p.airborne && Math.abs(pad.x - p.x) < 1.55 && Math.abs(pad.z) < 3.0) {
        pad.triggered = true;
        p.boostTimer = 1.25;
        if (!p.nitroActive) {
          p.nitro = Math.min(p.nitroCapacity, p.nitro + 16);
        }
        this.bumpCombo(1);
        const pts = Math.round(150 * this.combo * this.derived.scoreMultiplier);
        this.stats.score += pts;
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.25);
        this.triggerFlash('#00ff9d', 0.22);
        this.events.push({ type: 'boostPad', x: pad.x, z: pad.z, points: pts });
      }
      if (pad.z < 20) {
        survivors.push(pad);
      }
    }

    this.boostPads = survivors;
  }

  private updateLaserGates(dz: number): void {
    const p = this.player;
    const survivors: LaserGate[] = [];

    for (const gate of this.laserGates) {
      if (gate.smashed) continue;
      gate.z += dz;

      const hitW = PLAYER_HALF_W + gate.width * 0.48;
      if (Math.abs(gate.x - p.x) < hitW && Math.abs(gate.z) < 1.45) {
        if (p.y > AIRBORNE_CLEARANCE_Y) {
          // Safely jumped over the laser gate!
          if (gate.z < 20) survivors.push(gate);
          continue;
        }
        if (p.nitroActive) {
          gate.smashed = true;
          this.bumpCombo(1);
          const pts = Math.round(700 * this.combo * this.derived.scoreMultiplier);
          this.stats.score += pts;
          this.stats.smashes += 1;
          this.stats.creditsEarned += 35;
          this.hitstopTimer = 0.036;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.85);
          this.triggerFlash('#ff2a85', 0.4);
          this.events.push({
            type: 'gateBreach',
            x: gate.x,
            z: gate.z,
            points: pts,
            combo: this.combo,
          });
          this.events.push({
            type: 'smash',
            x: gate.x,
            z: gate.z,
            points: pts,
            combo: this.combo,
            colorIndex: 1,
          });
          continue;
        } else if (p.invulnTimer <= 0) {
          gate.smashed = true;
          this.handleHazardCollision(gate.x, gate.z);
          if (this.phase === 'crashing') {
            break;
          }
          continue;
        }
      }

      if (gate.z < 20) {
        survivors.push(gate);
      }
    }

    this.laserGates = survivors;
  }

  private handleHazardCollision(hx: number, hz: number, car?: TrafficCar): void {
    const p = this.player;
    this.resetDrift();
    if (p.shields > 0) {
      p.shields -= 1;
      p.invulnTimer = 1.65;
      p.speed = Math.max(this.derived.baseSpeed * 0.78, p.speed * 0.78);
      this.combo = 1;
      this.comboTimer = 0;
      this.hitstopTimer = 0.045;
      this.shakeIntensity = 0.9;
      this.triggerFlash('#ff2e4c', 0.45);
      if (car) car.smashed = true;
      this.events.push({
        type: 'shieldBreak',
        x: hx,
        z: hz,
        shieldsLeft: p.shields,
      });
    } else {
      const distanceCredits = Math.floor(this.stats.distance / 25);
      this.pendingDistanceCredits = distanceCredits;
      this.stats.creditsEarned += distanceCredits;
      this.phase = 'crashing';
      this.crashTimer = 0.6;
      const baseCause = car ? `${car.archetype.toUpperCase()} collision` : 'LASER GATE collision';
      this.deathCause = this.timeSinceNitroEnd <= 0.75 ? `NITRO JUST ENDED · ${baseCause}` : baseCause;
      p.nitroActive = false;
      p.drifting = false;
      this.shakeIntensity = 1.0;
      this.triggerFlash('#ff1e42', 0.65);
      this.events.push({ type: 'crash', x: p.x, z: 0 });
    }
  }

  /** Harmless visual staging helper for E2E / screenshot capture of v4 mechanics. */
  public stageDemoView(mode: 'curve' | 'jump' | 'laser'): void {
    this.phase = 'playing';
    this.traffic = [];
    this.orbs = [];
    this.boostPads = [];
    this.ramps = [];
    this.laserGates = [];
    this.player.y = 0;
    this.player.vy = 0;
    this.player.airborne = false;
    this.player.shields = this.player.maxShields;
    this.player.invulnTimer = 0;

    if (mode === 'curve') {
      this.stats.distance = 620;
      this.curvature = 0.85;
      this.targetCurvature = 0.85;
      this.upcomingCurve = 1;
      this.sectorEvent = {
        kind: 'apex_rush',
        title: 'APEX RUSH',
        subtitle: 'CARVE THE INSIDE APEX · 1.5× SECTOR BONUS',
        remaining: 11.2,
        duration: 14,
        scoreMultiplier: 1.5,
      };
      this.player.x = 2.6;
      this.player.yaw = -0.36;
      this.player.roll = 0.18;
      this.player.drifting = true;
      this.player.apexDrifting = true;
      this.player.speed = 92;
      this.spawnTrafficCar(0, -48);
      this.spawnTrafficCar(1, -86);
      this.spawnTrafficCar(2, -130);
      this.spawnOrbLine(LANE_CENTERS[3] - 0.5, -24, 6, 0.05);
    } else if (mode === 'jump') {
      this.stats.distance = 410;
      this.curvature = -0.25;
      this.targetCurvature = -0.25;
      this.upcomingCurve = 0;
      this.sectorEvent = null;
      this.player.x = -1.5;
      this.player.y = 3.2;
      this.player.vy = 4.5;
      this.player.airborne = true;
      this.player.airTime = 0.42;
      this.player.pitch = 0.14;
      this.player.speed = 96;
      this.spawnRamp(-1.5, 9, 5.4);
      this.spawnTrafficCar(0, -14);
      this.spawnTrafficCar(1, -12);
      this.spawnTrafficCar(2, -16);
      this.spawnAerialOrbArc(-1.5, -6, -42, 5);
    } else if (mode === 'laser') {
      this.stats.distance = 650;
      this.curvature = -0.38;
      this.targetCurvature = -0.38;
      this.upcomingCurve = -1;
      this.sectorEvent = {
        kind: 'laser_gauntlet',
        title: 'LASER GAUNTLET',
        subtitle: 'THREAD THE GREEN GAP · OR SHATTER WITH NITRO',
        remaining: 9.8,
        duration: 14,
        scoreMultiplier: 1.25,
      };
      this.player.x = LANE_CENTERS[2];
      this.player.speed = 94;
      this.player.nitro = 85;
      this.spawnGauntletLaserGate(2, -34);
      this.spawnGauntletLaserGate(1, -108);
    }
  }

  public getSnapshot(): SimSnapshot {
    const zoneBlend = (this.stats.distance % ZONE_DISTANCE) / ZONE_DISTANCE;
    return {
      safeLane: this.corridorLane,
      carId: this.carId,
      missions: this.missions.map(m => ({ ...m })),
      deathCause: this.deathCause,
      crashTimer: this.crashTimer,
      phase: this.phase,
      time: this.time,
      zoneIndex: this.zoneIndex,
      zoneBlend,
      curvature: this.curvature,
      targetCurvature: this.targetCurvature,
      upcomingCurve: this.upcomingCurve,
      sectorEvent: this.sectorEvent ? { ...this.sectorEvent } : null,
      player: { ...this.player },
      combo: this.combo,
      comboTimer: this.comboTimer,
      hitstopTimer: this.hitstopTimer,
      shakeIntensity: this.shakeIntensity,
      flashColor: this.flashColor,
      flashAlpha: this.flashAlpha,
      traffic: this.traffic,
      orbs: this.orbs,
      boostPads: this.boostPads,
      ramps: this.ramps,
      laserGates: this.laserGates,
      stats: { ...this.stats },
      events: this.events,
    };
  }
}
