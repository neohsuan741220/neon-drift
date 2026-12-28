export type GamePhase = 'title' | 'playing' | 'paused' | 'crashing' | 'gameover';

export type UpgradeKey = 'engine' | 'chassis' | 'nitro' | 'shield';

export interface UpgradeLevels {
  engine: number;  // 1..5
  chassis: number; // 1..5
  nitro: number;   // 1..5
  shield: number;  // 1..5
}

export type CarId = 'apex' | 'razor' | 'titan';
export type MissionKind =
  | 'nearMisses'
  | 'driftReleases'
  | 'smashes'
  | 'distance'
  | 'rampsCleared'
  | 'apexDrifts'
  | 'sectorEventsSurvived';

export interface RunMission {
  kind: MissionKind; label: string; target: number; reward: number; progress: number; completed: boolean;
}

export interface SaveData {
  selectedCar: CarId;
  unlockedCars: CarId[];
  runsStarted: number;
  tutorialSeen: boolean;
  bestScore: number;
  bestDistance: number;
  credits: number;
  upgrades: UpgradeLevels;
  muted: boolean;
}

export interface InputState {
  steer: number;      // -1 (left) to +1 (right)
  drift: boolean;     // hold to drift
  nitro: boolean;     // trigger/hold to activate nitro when >= 30 units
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
  overflown?: boolean;
}

export interface CreditOrb {
  id: number;
  x: number;
  y: number;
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

export interface Ramp {
  id: number;
  x: number;
  z: number;
  width: number;
  length: number;
  triggered: boolean;
}

export interface LaserGate {
  id: number;
  x: number;      // center x of active laser barrier
  z: number;
  width: number;  // spans 1..3 lanes
  smashed: boolean;
  gapLane?: number;
  gapX?: number;
  isGauntlet?: boolean;
}

export type SectorEventKind = 'laser_gauntlet' | 'apex_rush';

export interface SectorEventState {
  kind: SectorEventKind;
  title: string;
  subtitle: string;
  remaining: number;
  duration: number;
  scoreMultiplier: number;
}

export type SimEvent =
  | { type: 'nearMiss'; tier: 'CLOSE' | 'RAZOR'; clearance: number; x: number; z: number; points: number; combo: number }
  | { type: 'smash'; x: number; z: number; points: number; combo: number; colorIndex: number }
  | { type: 'orb'; x: number; z: number; points: number; credits: number }
  | { type: 'boostPad'; x: number; z: number; points: number }
  | { type: 'shieldBreak'; x: number; z: number; shieldsLeft: number }
  | { type: 'crash'; x: number; z: number }
  | { type: 'nitroStart' }
  | { type: 'nitroEnd' }
  | { type: 'nitroWarning' }
  | { type: 'driftRelease'; nitro: number }
  | { type: 'apexDrift'; x: number; z: number; points: number; combo: number }
  | { type: 'rampLaunch'; x: number; z: number; vy: number }
  | { type: 'overfly'; x: number; z: number; points: number; combo: number }
  | { type: 'landingBoost'; x: number; z: number; airTime: number; points: number }
  | { type: 'gateBreach'; x: number; z: number; points: number; combo: number }
  | { type: 'sectorEventStart'; kind: SectorEventKind; title: string; subtitle: string; duration: number }
  | { type: 'sectorEventComplete'; kind: SectorEventKind; title: string; bonus: number }
  | { type: 'missionComplete'; label: string; reward: number }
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
export const AIRBORNE_CLEARANCE_Y = 1.35;
export const GRAVITY = 26;
export const SECTOR_EVENT_INTERVAL = 600;

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  airborne: boolean;
  airTime: number;
  landingBoostTimer: number;
  landingBounce: number;
  apexDrifting: boolean;
  yaw: number;          // drift yaw angle in radians
  roll: number;         // body roll in radians
  pitch: number;        // acceleration/braking/jump pitch
  speed: number;        // m/s (display km/h = speed * 3.6)
  baseSpeed: number;
  maxSpeed: number;
  nitro: number;        // 0..nitroCapacity
  nitroCapacity: number;
  nitroActive: boolean;
  driftStage: 'idle' | 'entry' | 'sustained' | 'releasing';
  driftTravel: number;
  nitroRemaining: number;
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
  driftReleases: number;
  driftDistance: number;
  nearMisses: number;
  smashes: number;
  orbsCollected: number;
  maxCombo: number;
  creditsEarned: number;
  rampsCleared: number;
  overflies: number;
  apexDrifts: number;
  sectorEventsSurvived: number;
}

export interface SimSnapshot {
  safeLane: number;
  carId: CarId;
  missions: RunMission[];
  deathCause: string | null;
  crashTimer: number;
  phase: GamePhase;
  time: number;
  zoneIndex: number;
  zoneBlend: number; // 0..1 progress within current zone
  curvature: number;
  targetCurvature: number;
  upcomingCurve: -1 | 0 | 1;
  sectorEvent: SectorEventState | null;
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
  ramps: Ramp[];
  laserGates: LaserGate[];
  stats: RunStats;
  events: SimEvent[];
}
