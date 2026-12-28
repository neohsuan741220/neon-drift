import type { RunMission, RunStats } from './types';

export function createMissions(runIndex: number): RunMission[] {
  const choices: RunMission[] = [
    { kind: 'distance', label: 'Reach 1,200 m', target: 1200, reward: 100, progress: 0, completed: false },
    { kind: 'driftReleases', label: 'Finish 3 clean drifts', target: 3, reward: 90, progress: 0, completed: false },
    { kind: 'smashes', label: 'Smash 4 targets', target: 4, reward: 110, progress: 0, completed: false },
    { kind: 'nearMisses', label: 'Make 3 close passes', target: 3, reward: 120, progress: 0, completed: false },
    { kind: 'rampsCleared', label: 'Clear 2 neon ramps', target: 2, reward: 110, progress: 0, completed: false },
    { kind: 'apexDrifts', label: 'Nail 2 Apex Drifts', target: 2, reward: 120, progress: 0, completed: false },
    { kind: 'sectorEventsSurvived', label: 'Survive 1 Sector Event', target: 1, reward: 150, progress: 0, completed: false },
  ];
  return Array.from({ length: 3 }, (_, i) => ({ ...choices[(runIndex + i) % choices.length] }));
}

export function advanceMissions(missions: RunMission[], stats: RunStats): RunMission[] {
  const completed: RunMission[] = [];
  for (const mission of missions) {
    if (mission.completed) continue;
    mission.progress = Math.min(mission.target, stats[mission.kind]);
    if (mission.progress >= mission.target) {
      mission.completed = true;
      stats.creditsEarned += mission.reward;
      completed.push(mission);
    }
  }
  return completed;
}
