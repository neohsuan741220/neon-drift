import type { CarId, SaveData, UpgradeKey } from './sim/types';
import { CAR_PROFILES, clampUpgradeLevel, getUpgradeCost } from './sim/upgrades';

const STORAGE_KEY = 'neon_overdrive_save_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createDefaultSave(): SaveData {
  return {
    selectedCar: 'apex',
    unlockedCars: ['apex'],
    runsStarted: 0,
    tutorialSeen: false,
    bestScore: 0,
    bestDistance: 0,
    credits: 0,
    upgrades: {
      engine: 1,
      chassis: 1,
      nitro: 1,
      shield: 1,
    },
    muted: false,
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

export function loadSave(storage: StorageLike | null = getDefaultStorage()): SaveData {
  const fallback = createDefaultSave();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return fallback;
    const upgrades = isRecord(parsed.upgrades) ? parsed.upgrades : {};
    const unlockedCars: CarId[] = ['apex'];
    if (Array.isArray(parsed.unlockedCars)) {
      for (const id of parsed.unlockedCars) if (isCarId(id) && !unlockedCars.includes(id)) unlockedCars.push(id);
    }
    return {
      selectedCar: isCarId(parsed.selectedCar) && unlockedCars.includes(parsed.selectedCar) ? parsed.selectedCar : 'apex',
      unlockedCars,
      runsStarted: safeNumber(parsed.runsStarted),
      tutorialSeen: parsed.tutorialSeen === true,
      bestScore: safeNumber(parsed.bestScore),
      bestDistance: safeNumber(parsed.bestDistance),
      credits: safeNumber(parsed.credits),
      upgrades: {
        engine: clampUpgradeLevel(safeNumber(upgrades.engine)),
        chassis: clampUpgradeLevel(safeNumber(upgrades.chassis)),
        nitro: clampUpgradeLevel(safeNumber(upgrades.nitro)),
        shield: clampUpgradeLevel(safeNumber(upgrades.shield)),
      },
      muted: parsed.muted === true,
    };
  } catch {
    return fallback;
  }
}

export function writeSave(data: SaveData, storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota / private browsing failures
  }
}

export function applyRunResult(
  data: SaveData,
  score: number,
  distance: number,
  creditsEarned: number,
  storage: StorageLike | null = getDefaultStorage()
): SaveData {
  const next: SaveData = {
    ...data,
    bestScore: Math.max(data.bestScore, Math.floor(score)),
    bestDistance: Math.max(data.bestDistance, Math.floor(distance)),
    credits: data.credits + Math.max(0, Math.floor(creditsEarned)),
    upgrades: { ...data.upgrades },
  };
  writeSave(next, storage);
  return next;
}

export function purchaseUpgrade(
  data: SaveData,
  key: UpgradeKey,
  storage: StorageLike | null = getDefaultStorage()
): { save: SaveData; purchased: boolean } {
  const current = clampUpgradeLevel(data.upgrades[key]);
  const cost = getUpgradeCost(key, current);
  if (cost === null || data.credits < cost) {
    return { save: data, purchased: false };
  }
  const next: SaveData = {
    ...data,
    credits: data.credits - cost,
    upgrades: {
      ...data.upgrades,
      [key]: current + 1,
    },
  };
  writeSave(next, storage);
  return { save: next, purchased: true };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}
export function isCarId(value: unknown): value is CarId {
  return value === 'apex' || value === 'razor' || value === 'titan';
}
export function selectCar(data: SaveData, carId: CarId, storage: StorageLike | null = getDefaultStorage()): SaveData {
  const owned = data.unlockedCars.includes(carId);
  const cost = owned ? 0 : CAR_PROFILES[carId].cost;
  if (data.credits < cost) return data;
  const next: SaveData = { ...data, selectedCar: carId, credits: data.credits - cost,
    unlockedCars: owned ? [...data.unlockedCars] : [...data.unlockedCars, carId] };
  writeSave(next, storage);
  return next;
}
