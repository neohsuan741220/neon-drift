import type { UpgradeKey, UpgradeLevels } from './types';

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
    costs: [120, 260, 480, 820],
  },
  {
    key: 'chassis',
    name: 'DRIFT CHASSIS',
    shortDesc: '+Handling & Drift Nitro',
    maxLevel: 5,
    costs: [110, 240, 440, 760],
  },
  {
    key: 'nitro',
    name: 'NITRO CORE',
    shortDesc: '+Tank Size & Overdrive',
    maxLevel: 5,
    costs: [130, 280, 500, 850],
  },
  {
    key: 'shield',
    name: 'AEGIS SHIELD',
    shortDesc: '+Shields & Orb Magnet',
    maxLevel: 5,
    costs: [150, 320, 580, 960],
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
  maxShields: number;       // 1 .. 4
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

export function computeDerivedStats(levels: UpgradeLevels): DerivedStats {
  const eng = clampUpgradeLevel(levels.engine) - 1;
  const cha = clampUpgradeLevel(levels.chassis) - 1;
  const nit = clampUpgradeLevel(levels.nitro) - 1;
  const shd = clampUpgradeLevel(levels.shield) - 1;

  // Shields: Lv1=1, Lv2=2, Lv3=2, Lv4=3, Lv5=4
  const shieldsByLv = [1, 2, 2, 3, 4];

  return {
    baseSpeed: 62 + eng * 3.8,
    maxSpeed: 94 + eng * 5.5,
    scoreMultiplier: 1 + eng * 0.15,
    steerAccel: 36 + cha * 4.5,
    driftNitroRate: 24 + cha * 5.0,
    nitroCapacity: 100 + nit * 15,
    nitroDrainRate: 23 - nit * 2.1,
    nitroSpeedBonus: 1.56 + nit * 0.05,
    maxShields: shieldsByLv[shd],
    orbMagnetRadius: 2.3 + shd * 0.9,
  };
}
