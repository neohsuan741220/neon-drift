export type GamePhase = 'title' | 'playing' | 'gameover';

export type UpgradeKey = 'engine' | 'chassis' | 'nitro' | 'shield';

export interface UpgradeLevels {
  engine: number;  // 1..5
  chassis: number; // 1..5
  nitro: number;   // 1..5
  shield: number;  // 1..5
}

export interface SaveData {
  bestScore: number;
  bestDistance: number;
  credits: number;
  upgrades: UpgradeLevels;
  muted: boolean;
}

export interface InputState {
  steer: number;      // -1 (left) to +1 (right)
  drift: boolean;     // hold to drift
  nitro: boolean;     // trigger/hold to activate nitro when >= 30%
}

export type TrafficArchetype = 'coupe' | 'cybertruck' | 'interceptor';

export interface TrafficCar {
  id: number;
  lane: number;
  x: number;
  z: number;
  speed: number;
  width: number;
  length: number;
  archetype: TrafficArchetype;
  colorIndex: number;
  nearMissed: boolean;
  smashed: boolean;
}

export interface CreditOrb {
  id: number;
  x: number;
  z: number;
  collected: boolean;
  phase: number;
}

export interface BoostPad {
  id: number;
  lane: number;
  x: number;
  z: number;
  triggered: boolean;
}

export interface LaserGate {
  id: number;
  x: number;      // center x
  z: number;
  width: number;  // spans 1 or 2 lanes
  smashed: boolean;
}

export type SimEvent =
  | { type: 'nearMiss'; x: number; z: number; points: number; combo: number }
  | { type: 'smash'; x: number; z: number; points: number; combo: number; colorIndex: number }
  | { type: 'orb'; x: number; z: number; points: number; credits: number }
  | { type: 'boostPad'; x: number; z: number; points: number }
  | { type: 'shieldBreak'; x: number; z: number; shieldsLeft: number }
  | { type: 'crash'; x: number; z: number }
  | { type: 'nitroStart' }
  | { type: 'nitroEnd' }
  | { type: 'zoneChange'; zoneIndex: number; zoneName: string };

export interface ZonePalette {
  name: string;
  primaryHex: number;
  secondaryHex: number;
  fogHex: number;
  skyTopHex: number;
  skyBottomHex: number;
  sunTopHex: number;
  sunBottomHex: number;
  gridHex: number;
}

export const ZONE_PALETTES: readonly ZonePalette[] = [
  {
    name: 'NEON EXPRESSWAY',
    primaryHex: 0x00f0ff,
    secondaryHex: 0xff2a85,
    fogHex: 0x09071a,
    skyTopHex: 0x050311,
    skyBottomHex: 0x1b0b36,
    sunTopHex: 0xffd24c,
    sunBottomHex: 0xff2a85,
    gridHex: 0x00f0ff,
  },
  {
    name: 'SOLAR OVERPASS',
    primaryHex: 0xffaa00,
    secondaryHex: 0xa855f7,
    fogHex: 0x16091f,
    skyTopHex: 0x0d0418,
    skyBottomHex: 0x351233,
    sunTopHex: 0xfff078,
    sunBottomHex: 0xff5a1f,
    gridHex: 0xffaa00,
  },
  {
    name: 'HYPERDRIVE CORE',
    primaryHex: 0x00ff9d,
    secondaryHex: 0xff2e4c,
    fogHex: 0x05141a,
    skyTopHex: 0x020b12,
    skyBottomHex: 0x0e2a33,
    sunTopHex: 0x80ffea,
    sunBottomHex: 0xff2e4c,
    gridHex: 0x00ff9d,
  },
];

export const FIXED_DT = 1 / 120;
export const LANE_CENTERS = [-4.5, -1.5, 1.5, 4.5] as const;
export const ROAD_HALF_WIDTH = 6.4;
export const PLAYER_MAX_X = 5.15;
export const NITRO_MIN_ACTIVATE = 30;
export const ZONE_DISTANCE = 1200;

export interface PlayerState {
  x: number;
  vx: number;
  yaw: number;          // drift yaw angle in radians
  roll: number;         // body roll in radians
  pitch: number;        // acceleration/braking pitch
  speed: number;        // m/s (display km/h = speed * 3.6)
  baseSpeed: number;
  maxSpeed: number;
  nitro: number;        // 0..nitroCapacity
  nitroCapacity: number;
  nitroActive: boolean;
  drifting: boolean;
  driftTimer: number;
  boostTimer: number;
  shields: number;
  maxShields: number;
  invulnTimer: number;
}

export interface RunStats {
  score: number;
  distance: number;
  maxSpeedKmh: number;
  nearMisses: number;
  smashes: number;
  orbsCollected: number;
  maxCombo: number;
  creditsEarned: number;
}

export interface SimSnapshot {
  phase: GamePhase;
  time: number;
  zoneIndex: number;
  zoneBlend: number; // 0..1 progress within current zone
  player: PlayerState;
  combo: number;
  comboTimer: number;
  hitstopTimer: number;
  shakeIntensity: number;
  flashColor: string | null;
  flashAlpha: number;
  traffic: TrafficCar[];
  orbs: CreditOrb[];
  boostPads: BoostPad[];
  laserGates: LaserGate[];
  stats: RunStats;
  events: SimEvent[];
}
