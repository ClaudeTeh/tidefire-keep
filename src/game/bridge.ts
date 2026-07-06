// Shared state between main.ts (which installs window.__tidefire), the scenes,
// and the DOM HUD. The hook contract mirrors the header of e2e/playtest.mjs.

import type { PlacementResult, TowerBranchId, TowerKind } from '../core/types';

export type Phase = 'boot' | 'menu' | 'playing' | 'won' | 'lost';

/** What the active GameScene exposes to the automation hook. */
export interface GameApi {
  hookGold(): number;
  hookLives(): number;
  hookWave(): { current: number; total: number };
  hookWaveActive(): boolean;
  hookEnemies(): { kind: string; hp: number }[];
  hookTowers(): { id: number; kind: string; tier: number; col: number; row: number }[];
  hookPlaceTower(kind: TowerKind, col: number, row: number): PlacementResult;
  hookUpgradeTower(id: number, branch?: TowerBranchId): boolean;
  hookSellTower(id: number): void;
  hookCallNextWave(): void;
  hookSetSpeed(mult: number): void;
  hookBackToMenu(): void;
  hookCastMeteor(col: number, row: number): void;
  hookCastReinforce(col: number, row: number): void;
}

interface TidefireHook {
  phase(): Phase;
  selectMap(id: string): void;
  gold(): number;
  lives(): number;
  wave(): { current: number; total: number };
  waveActive(): boolean;
  enemies(): { kind: string; hp: number }[];
  towers(): { id: number; kind: string; tier: number; col: number; row: number }[];
  placeTower(kind: string, col: number, row: number): PlacementResult;
  upgradeTower(id: number, branch?: TowerBranchId): boolean;
  sellTower(id: number): void;
  callNextWave(): void;
  setSpeed(mult: number): void;
  backToMenu(): void;
  castMeteor(col: number, row: number): void;
  castReinforce(col: number, row: number): void;
}

export const bridge = {
  phase: 'boot' as Phase,
  game: null as GameApi | null,
  selectMap: null as ((id: string) => void) | null,
};

/** Install window.__tidefire (always installed, not dev-only). */
export function installHook(): void {
  const hook: TidefireHook = {
    phase: () => bridge.phase,
    selectMap: (id) => {
      bridge.selectMap?.(id);
    },
    gold: () => bridge.game?.hookGold() ?? 0,
    lives: () => bridge.game?.hookLives() ?? 0,
    wave: () => bridge.game?.hookWave() ?? { current: 0, total: 0 },
    waveActive: () => bridge.game?.hookWaveActive() ?? false,
    enemies: () => bridge.game?.hookEnemies() ?? [],
    towers: () => bridge.game?.hookTowers() ?? [],
    placeTower: (kind, col, row) =>
      bridge.game?.hookPlaceTower(kind as TowerKind, col, row) ?? { ok: false, reason: 'blocked' },
    upgradeTower: (id, branch) => bridge.game?.hookUpgradeTower(id, branch) ?? false,
    sellTower: (id) => {
      bridge.game?.hookSellTower(id);
    },
    callNextWave: () => {
      bridge.game?.hookCallNextWave();
    },
    setSpeed: (mult) => {
      bridge.game?.hookSetSpeed(mult);
    },
    backToMenu: () => {
      bridge.game?.hookBackToMenu();
    },
    castMeteor: (col, row) => {
      bridge.game?.hookCastMeteor(col, row);
    },
    castReinforce: (col, row) => {
      bridge.game?.hookCastReinforce(col, row);
    },
  };
  (window as unknown as { __tidefire: TidefireHook }).__tidefire = hook;
}
