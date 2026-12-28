import type { SaveData, UpgradeKey } from './sim/types';
import { clampUpgradeLevel, getUpgradeCost } from './sim/upgrades';

const STORAGE_KEY = 'neon_overdrive_save_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createDefaultSave(): SaveData {
  return {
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
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      bestScore: Math.max(0, Math.floor(Number(parsed.bestScore) || 0)),
      bestDistance: Math.max(0, Math.floor(Number(parsed.bestDistance) || 0)),
      credits: Math.max(0, Math.floor(Number(parsed.credits) || 0)),
      upgrades: {
        engine: clampUpgradeLevel(parsed.upgrades?.engine ?? 1),
        chassis: clampUpgradeLevel(parsed.upgrades?.chassis ?? 1),
        nitro: clampUpgradeLevel(parsed.upgrades?.nitro ?? 1),
        shield: clampUpgradeLevel(parsed.upgrades?.shield ?? 1),
      },
      muted: Boolean(parsed.muted),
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
