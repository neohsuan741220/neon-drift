import { DeterministicRng } from './rng';
import { computeDerivedStats, type DerivedStats } from './upgrades';
import {
  FIXED_DT,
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
  type RunStats,
  type SimEvent,
  type SimSnapshot,
  type TrafficArchetype,
  type TrafficCar,
  type UpgradeLevels,
} from './types';

const PLAYER_HALF_W = 0.92;
const PLAYER_HALF_L = 2.05;
const COMBO_DURATION = 4.2;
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
  private spawnDistanceAccum = 0;
  private waveCount = 0;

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
  private laserGates: LaserGate[] = [];
  private stats: RunStats;
  private events: SimEvent[] = [];

  constructor(upgrades: UpgradeLevels, seed = 20261228) {
    this.rng = new DeterministicRng(seed);
    this.upgrades = { ...upgrades };
    this.derived = computeDerivedStats(this.upgrades);
    this.player = this.createInitialPlayer();
    this.stats = this.createInitialStats();
    this.seedTitleTraffic();
  }

  private createInitialPlayer(): PlayerState {
    return {
      x: 0,
      vx: 0,
      yaw: 0,
      roll: 0,
      pitch: 0,
      speed: this.derived.baseSpeed,
      baseSpeed: this.derived.baseSpeed,
      maxSpeed: this.derived.maxSpeed,
      nitro: 40,
      nitroCapacity: this.derived.nitroCapacity,
      nitroActive: false,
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
      nearMisses: 0,
      smashes: 0,
      orbsCollected: 0,
      maxCombo: 1,
      creditsEarned: 0,
    };
  }

  private seedTitleTraffic(): void {
    this.traffic = [];
    this.orbs = [];
    this.boostPads = [];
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
    this.derived = computeDerivedStats(this.upgrades);
    if (this.phase !== 'playing') {
      this.player.maxShields = this.derived.maxShields;
      this.player.shields = this.derived.maxShields;
      this.player.nitroCapacity = this.derived.nitroCapacity;
    }
  }

  public startRun(seed?: number): void {
    if (seed !== undefined) {
      this.rng = new DeterministicRng(seed);
    }
    this.accumulator = 0;
    this.nextEntityId = 1;
    this.phase = 'playing';
    this.time = 0;
    this.zoneIndex = 0;
    this.spawnDistanceAccum = 0;
    this.waveCount = 0;
    this.derived = computeDerivedStats(this.upgrades);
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
    const clampedDt = Math.min(Math.max(frameDt, 0), 0.1);
    this.accumulator += clampedDt;
    this.events = [];

    while (this.accumulator >= FIXED_DT - 1e-9) {
      this.stepFixed(FIXED_DT, input);
      this.accumulator -= FIXED_DT;
      if (this.accumulator < 1e-9) this.accumulator = 0;
    }

    return this.events;
  }

  /** Advances exactly one fixed timestep (useful for deterministic testing). */
  public stepFixed(dt: number, input: InputState): void {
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

    if (this.phase === 'gameover') {
      // Gentle coast-down on gameover backdrop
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

    // Nitro activation & drain
    if (input.nitro && !p.nitroActive && p.nitro >= NITRO_MIN_ACTIVATE) {
      p.nitroActive = true;
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.45);
      this.triggerFlash('#00f0ff', 0.32);
      this.events.push({ type: 'nitroStart' });
    }

    if (p.nitroActive) {
      p.nitro -= this.derived.nitroDrainRate * dt;
      if (p.nitro <= 0) {
        p.nitro = 0;
        p.nitroActive = false;
        this.events.push({ type: 'nitroEnd' });
      }
    }

    // Timers
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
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
    if (p.nitroActive) targetSpeed *= this.derived.nitroSpeedBonus;

    // Drifting slightly trims raw speed unless in Nitro, rewarding skill
    const isDrifting = input.drift && Math.abs(steer) > 0.12;
    p.drifting = isDrifting;
    if (isDrifting && !p.nitroActive) {
      targetSpeed *= 0.94;
    }

    const speedLerp = p.nitroActive ? 7.5 : 3.2;
    const prevSpeed = p.speed;
    p.speed += (targetSpeed - p.speed) * Math.min(1, speedLerp * dt);
    const accel = (p.speed - prevSpeed) / dt;

    // Lateral steering & Drift physics
    const maxLatSpeed = isDrifting ? 15.8 : 11.2;
    const steerAuthority = this.derived.steerAccel * (isDrifting ? 1.45 : 1.0);
    const targetVx = steer * maxLatSpeed;
    const dv = targetVx - p.vx;
    const maxDv = steerAuthority * dt;
    if (Math.abs(dv) <= maxDv) {
      p.vx = targetVx;
    } else {
      p.vx += Math.sign(dv) * maxDv;
    }

    p.x += p.vx * dt;
    if (p.x < -PLAYER_MAX_X) {
      p.x = -PLAYER_MAX_X;
      p.vx = Math.max(0, p.vx);
    } else if (p.x > PLAYER_MAX_X) {
      p.x = PLAYER_MAX_X;
      p.vx = Math.min(0, p.vx);
    }

    // Car visual attitude (yaw, roll, pitch)
    const targetYaw = isDrifting
      ? -steer * 0.42 - (p.vx / maxLatSpeed) * 0.1
      : -(p.vx / 14) * 0.16;
    const targetRoll = (p.vx / 14) * (isDrifting ? 0.24 : 0.14);
    const targetPitch = Math.max(-0.08, Math.min(0.1, -accel * 0.0012));

    p.yaw += (targetYaw - p.yaw) * Math.min(1, 12 * dt);
    p.roll += (targetRoll - p.roll) * Math.min(1, 11 * dt);
    p.pitch += (targetPitch - p.pitch) * Math.min(1, 9 * dt);

    // Drift Nitro charging & Drift combo build
    if (isDrifting) {
      p.driftTimer += dt;
      if (!p.nitroActive) {
        const lateralFactor = Math.min(1, Math.abs(p.vx) / 7.5);
        p.nitro = Math.min(
          p.nitroCapacity,
          p.nitro + this.derived.driftNitroRate * (0.45 + 0.55 * lateralFactor) * dt
        );
      }
      // Every 1.1s of sustained drift refreshes combo
      if (p.driftTimer >= 1.1) {
        p.driftTimer -= 1.1;
        this.bumpCombo(1);
      }
    } else {
      p.driftTimer = Math.max(0, p.driftTimer - dt * 2);
      // Passive tiny nitro trickle while at high speed
      if (!p.nitroActive) {
        p.nitro = Math.min(p.nitroCapacity, p.nitro + 1.6 * dt);
      }
    }

    // Distance & Score
    const dz = p.speed * dt;
    this.stats.distance += dz;
    const kmh = p.speed * 3.6;
    if (kmh > this.stats.maxSpeedKmh) this.stats.maxSpeedKmh = kmh;

    const nitroScoreBonus = p.nitroActive ? 1.75 : 1.0;
    this.stats.score += dz * 1.4 * this.combo * this.derived.scoreMultiplier * nitroScoreBonus;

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

    // Spawn waves based on distance traveled
    this.spawnDistanceAccum += dz;
    const waveSpacing = Math.max(30, 48 - progression * 14);
    while (this.spawnDistanceAccum >= waveSpacing) {
      this.spawnDistanceAccum -= waveSpacing;
      this.spawnWave();
    }

    // Update entities & check collisions
    this.updateTraffic(dt, dz);
    this.updateOrbs(dt, dz);
    this.updateBoostPads(dz);
    this.updateLaserGates(dz);
  }

  private stepTitleAutopilot(dt: number): void {
    const p = this.player;
    p.speed = 68;
    const targetX = Math.sin(this.time * 0.55) * 3.2;
    const prevX = p.x;
    p.x += (targetX - p.x) * Math.min(1, 2.5 * dt);
    p.vx = (p.x - prevX) / dt;
    p.yaw = -p.vx * 0.03;
    p.roll = p.vx * 0.025;
    p.pitch = 0;
    p.drifting = false;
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

  private spawnWave(): void {
    this.waveCount++;
    const spawnZ = -215;
    const difficulty = Math.min(1, this.stats.distance / 4500);

    // Always pick 1 guaranteed open lane so waves are 100% fair
    const openLane = this.rng.int(0, 3);
    const otherLanes = [0, 1, 2, 3].filter((l) => l !== openLane);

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

    // Occasional laser gate (every 5th wave after wave 3)
    if (this.waveCount >= 4 && this.waveCount % 5 === 0) {
      const gateLanes = this.rng.next() < 0.5 ? 2 : 1;
      let gateCenterX: number;
      let gateWidth: number;
      if (gateLanes === 2) {
        // Place across two adjacent lanes that do NOT include openLane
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
      // Put orbs in the open lane!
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

  private spawnTrafficCar(lane: number, z: number): void {
    const archetypes: readonly TrafficArchetype[] = ['coupe', 'cybertruck', 'interceptor'];
    const archetype = this.rng.pick(archetypes);
    const width = archetype === 'cybertruck' ? 2.1 : 1.85;
    const length = archetype === 'cybertruck' ? 4.7 : archetype === 'interceptor' ? 4.3 : 4.0;
    const speed =
      archetype === 'interceptor'
        ? this.rng.range(40, 50)
        : archetype === 'cybertruck'
          ? this.rng.range(26, 35)
          : this.rng.range(32, 42);

    this.traffic.push({
      id: this.nextEntityId++,
      lane,
      x: LANE_CENTERS[lane],
      z,
      speed,
      width,
      length,
      archetype,
      colorIndex: this.rng.int(0, 4),
      nearMissed: false,
      smashed: false,
    });
  }

  private spawnOrbLine(startX: number, startZ: number, count: number, curvePerOrb: number): void {
    for (let i = 0; i < count; i++) {
      const x = Math.max(-PLAYER_MAX_X + 0.5, Math.min(PLAYER_MAX_X - 0.5, startX + i * curvePerOrb));
      this.orbs.push({
        id: this.nextEntityId++,
        x,
        z: startZ - i * 6.5,
        collected: false,
        phase: i * 0.5,
      });
    }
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

  private updateTraffic(dt: number, _dz: number): void {
    const p = this.player;
    const survivors: TrafficCar[] = [];

    for (const car of this.traffic) {
      if (car.smashed) continue;
      // Traffic drives forward in the same direction, slower than player -> approaches player (+Z)
      car.z += (p.speed - car.speed) * dt;

      const dx = Math.abs(car.x - p.x);
      const dzAbs = Math.abs(car.z);
      const hitW = PLAYER_HALF_W + car.width * 0.44;
      const hitL = PLAYER_HALF_L + car.length * 0.44;

      if (dx < hitW && dzAbs < hitL) {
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
          if (this.phase === 'gameover') {
            survivors.push(car);
            break;
          }
          continue;
        }
      }

      // Near-miss detection when car passes beside player
      if (!car.nearMissed && car.z > -0.6 && car.z < 3.2 && dx >= hitW && dx < hitW + 1.45) {
        car.nearMissed = true;
        this.bumpCombo(1);
        const pts = Math.round(250 * this.combo * this.derived.scoreMultiplier);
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
      const distZ = -orb.z;
      const dist = Math.hypot(dx, distZ);

      // Magnet pull
      if (dist < magnet && dist > 0.01) {
        const pull = 22 * dt;
        orb.x += (dx / dist) * pull;
        orb.z += (distZ / dist) * pull;
      }

      if (Math.abs(orb.x - p.x) < 1.35 && Math.abs(orb.z) < 2.2) {
        orb.collected = true;
        this.comboTimer = Math.max(this.comboTimer, COMBO_DURATION * 0.85);
        const pts = Math.round(100 * this.combo * this.derived.scoreMultiplier);
        this.stats.score += pts;
        this.stats.orbsCollected += 1;
        this.stats.creditsEarned += 12;
        if (!p.nitroActive) {
          p.nitro = Math.min(p.nitroCapacity, p.nitro + 6);
        }
        this.events.push({
          type: 'orb',
          x: orb.x,
          z: orb.z,
          points: pts,
          credits: 12,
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
      if (!pad.triggered && Math.abs(pad.x - p.x) < 1.55 && Math.abs(pad.z) < 3.0) {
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
        if (p.nitroActive) {
          gate.smashed = true;
          this.bumpCombo(1);
          const pts = Math.round(600 * this.combo * this.derived.scoreMultiplier);
          this.stats.score += pts;
          this.stats.smashes += 1;
          this.stats.creditsEarned += 30;
          this.hitstopTimer = 0.036;
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.8);
          this.triggerFlash('#ff2a85', 0.36);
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
          if (this.phase === 'gameover') {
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
      // Finalize run credits (add distance bonus)
      const distanceCredits = Math.floor(this.stats.distance / 25);
      this.stats.creditsEarned += distanceCredits;
      this.phase = 'gameover';
      this.shakeIntensity = 1.0;
      this.triggerFlash('#ff1e42', 0.65);
      this.events.push({ type: 'crash', x: p.x, z: 0 });
    }
  }

  public getSnapshot(): SimSnapshot {
    const zoneBlend = (this.stats.distance % ZONE_DISTANCE) / ZONE_DISTANCE;
    return {
      phase: this.phase,
      time: this.time,
      zoneIndex: this.zoneIndex,
      zoneBlend,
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
      laserGates: this.laserGates,
      stats: { ...this.stats },
      events: this.events,
    };
  }
}
