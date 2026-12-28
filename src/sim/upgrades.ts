import { NITRO_MIN_ACTIVATE, type CarId, type UpgradeKey, type UpgradeLevels } from './types';

export interface UpgradeSpec {
  key: UpgradeKey;
  name: string;
  shortDesc: string;
  maxLevel: number;
  costs: readonly number[]; // cost to upgrade from lv -> lv+1 (index = lv - 1)
}

export const UPGRADE_SPECS: readonly UpgradeSpec[] = [
  {
    key: 'engine',
    name: 'TURBO ENGINE',
    shortDesc: '+Top Speed & Score Rate',
    maxLevel: 5,
    costs: [160, 350, 650, 1100],
  },
  {
    key: 'chassis',
    name: 'DRIFT CHASSIS',
    shortDesc: '+Handling & Drift Nitro',
    maxLevel: 5,
    costs: [150, 320, 600, 1020],
  },
  {
    key: 'nitro',
    name: 'NITRO CORE',
    shortDesc: '+Tank Size & Overdrive',
    maxLevel: 5,
    costs: [170, 380, 680, 1150],
  },
  {
    key: 'shield',
    name: 'AEGIS SHIELD',
    shortDesc: '+Shields & Orb Magnet',
    maxLevel: 5,
    costs: [200, 430, 780, 1300],
  },
];

export interface DerivedStats {
  baseSpeed: number;        // m/s (~216..270 km/h)
  maxSpeed: number;         // m/s (~320..410 km/h)
  scoreMultiplier: number;  // 1.0 .. 1.6
  steerAccel: number;       // lateral responsiveness
  driftNitroRate: number;   // nitro/sec while drifting laterally
  nitroCapacity: number;    // 100 .. 160
  nitroDrainRate: number;   // nitro/sec while overdrive active
  nitroSpeedBonus: number;  // multiplier during nitro
  maxShields: number;       // 1 .. 5, plus car bonus
  orbMagnetRadius: number;  // meters
}

export function clampUpgradeLevel(level: number): number {
  return Math.max(1, Math.min(5, Math.floor(level || 1)));
}

export function getUpgradeCost(key: UpgradeKey, currentLevel: number): number | null {
  const spec = UPGRADE_SPECS.find((s) => s.key === key);
  if (!spec) return null;
  const lv = clampUpgradeLevel(currentLevel);
  if (lv >= spec.maxLevel) return null;
  return spec.costs[lv - 1];
}

export function computeDerivedStats(levels: UpgradeLevels, carId: CarId = 'apex'): DerivedStats {
  const eng = clampUpgradeLevel(levels.engine) - 1;
  const cha = clampUpgradeLevel(levels.chassis) - 1;
  const nit = clampUpgradeLevel(levels.nitro) - 1;
  const shd = clampUpgradeLevel(levels.shield) - 1;

  const car = CAR_PROFILES[carId];

  return {
    baseSpeed: (62 + eng * 3.8) * car.speed,
    maxSpeed: (94 + eng * 5.5) * car.speed,
    scoreMultiplier: 1 + eng * 0.15,
    steerAccel: (36 + cha * 4.5) * car.handling,
    driftNitroRate: (24 + cha * 5.0) * car.charge,
    nitroCapacity: (100 + nit * 15) + car.tank,
    nitroDrainRate: 23 - nit * 2.1,
    nitroSpeedBonus: 1.56 + nit * 0.05,
    maxShields: 1 + shd + car.shields,
    orbMagnetRadius: 2.3 + shd * 0.9,
  };
}

export const CAR_PROFILES = {
  apex: { name: 'Apex GT', cost: 0, speed: 1, handling: 1, charge: 1, tank: 0, shields: 0, color: 0x4099c9, description: 'Balanced speed and handling' },
  razor: { name: 'Razor X', cost: 1200, speed: 0.96, handling: 1.3, charge: 1.3, tank: -10, shields: 0, color: 0xba4a95, description: '30% quicker handling and drift charge · 4% lower speed · smaller tank' },
  titan: { name: 'Titan V8', cost: 2400, speed: 0.93, handling: 0.8, charge: 0.9, tank: 25, shields: 1, color: 0xba7437, description: '+1 shield · +25 tank · 20% slower handling · 7% lower speed' },
} satisfies Record<CarId, { name: string; cost: number; speed: number; handling: number; charge: number; tank: number; shields: number; color: number; description: string }>;

export function nitroThresholdPercent(capacity: number): number {
  return NITRO_MIN_ACTIVATE / capacity * 100;
}

export function upgradeStatsText(key: UpgradeKey, levels: UpgradeLevels, car: CarId): string {
  const before = computeDerivedStats(levels, car);
  const after = computeDerivedStats({ ...levels, [key]: Math.min(5, levels[key] + 1) }, car);
  const pair = (a: number, b: number) => `${Number(a.toFixed(2))} → ${Number(b.toFixed(2))}`;
  switch (key) {
    case 'engine': return `Cruise ${pair(before.baseSpeed * 3.6, after.baseSpeed * 3.6)} km/h · Top ${pair(before.maxSpeed * 3.6, after.maxSpeed * 3.6)} km/h · Score ×${pair(before.scoreMultiplier, after.scoreMultiplier)}`;
    case 'chassis': return `Steering ${pair(before.steerAccel, after.steerAccel)} m/s² · Charge ${pair(before.driftNitroRate, after.driftNitroRate)}/s`;
    case 'nitro': return `Tank ${pair(before.nitroCapacity, after.nitroCapacity)} · Drain ${pair(before.nitroDrainRate, after.nitroDrainRate)}/s · Speed ×${pair(before.nitroSpeedBonus, after.nitroSpeedBonus)}`;
    case 'shield': return `Shields ${pair(before.maxShields, after.maxShields)} · Magnet ${pair(before.orbMagnetRadius, after.orbMagnetRadius)} m`;
  }
}
