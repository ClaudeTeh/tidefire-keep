// Balance smoke test: a scripted, reasonable build on map 1 must win, and an
// undefended map 1 must bleed lives fast and lose. Runs the real configs.

import { describe, expect, it } from 'vitest';
import { Engine } from '../src/sim/engine';
import { TOWERS } from '../src/config/towers';
import { ENEMIES } from '../src/config/enemies';
import { MAP_SWAMP } from '../src/config/maps';
import type { Cell, TowerKind } from '../src/core/types';

const MAX_TICKS = 40000; // 40000 * 50ms = ~33 minutes of sim time, safety cap
const SEED = 1234;

describe('map 1 balance', () => {
  it('wins with a reasonable kill-box build (towers flanking the corridor)', () => {
    const engine = new Engine(MAP_SWAMP, TOWERS, ENEMIES, SEED);

    // Kill box around cols 8-11 next to the row-4/5 corridor.
    const buildPlan: Array<[TowerKind, Cell]> = [
      ['slash', { col: 9, row: 3 }],
      ['fire', { col: 10, row: 3 }],
      ['slash', { col: 9, row: 5 }],
      ['water', { col: 10, row: 5 }],
      ['fire', { col: 8, row: 3 }],
      ['slash', { col: 11, row: 3 }],
      ['water', { col: 8, row: 5 }],
      ['slash', { col: 11, row: 5 }],
    ];
    let next = 0;

    const shop = () => {
      // Buy pending spots first, then greedily upgrade one tower per stop.
      while (next < buildPlan.length) {
        const [kind, cell] = buildPlan[next];
        const result = engine.placeTower(kind, cell);
        if (!result.ok) {
          expect(result.reason).toBe('not-enough-gold'); // plan cells must be legal
          break;
        }
        next++;
      }
      for (const t of engine.towers) {
        if (engine.upgradeTower(t.id)) break;
      }
    };

    for (let i = 0; i < MAX_TICKS && engine.outcome === 'playing'; i++) {
      if (!engine.waveActive) {
        shop();
        engine.callNextWave();
      }
      engine.tick(50);
    }

    expect(engine.outcome).toBe('victory');
    expect(engine.lives).toBeGreaterThan(0);
    expect(engine.currentWaveNumber).toBe(MAP_SWAMP.waves.length);
  });

  it('loses lives fast and is defeated with no towers at all', () => {
    const engine = new Engine(MAP_SWAMP, TOWERS, ENEMIES, SEED);
    for (let i = 0; i < MAX_TICKS && engine.outcome === 'playing'; i++) {
      if (!engine.waveActive) engine.callNextWave();
      engine.tick(50);
    }
    expect(engine.outcome).toBe('defeat');
    expect(engine.lives).toBe(0);
    // "fast": all 20 lives gone within the first few waves / ~3 sim minutes
    expect(engine.currentWaveNumber).toBeLessThanOrEqual(5);
    expect(engine.elapsedMs).toBeLessThan(180000);
  });
});
