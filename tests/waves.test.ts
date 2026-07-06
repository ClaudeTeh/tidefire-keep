import { describe, expect, it } from 'vitest';
import { composeWave, isBossWave, waveCount } from '../src/sim/waves';
import { mulberry32 } from '../src/sim/rng';
import { ENEMIES } from '../src/config/enemies';
import { MAPS, MAP_SWAMP } from '../src/config/maps';
import { BOSS_KINDS, type EnemyKind } from '../src/core/types';

const GOBLINS: EnemyKind[] = ['goblin-male', 'goblin-female', 'goblin-chief', 'flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];

describe('composeWave', () => {
  it('respects the budget and fills it as far as possible', () => {
    const wave = { budget: 30, spawnIntervalMs: 800, clearBonus: 20 };
    const mix = composeWave(wave, ENEMIES, mulberry32(42));
    const spent = mix.reduce((sum, k) => sum + ENEMIES[k].budgetCost, 0);
    expect(spent).toBeLessThanOrEqual(30);
    // cheapest goblin costs 2 — anything >= 2 left over means it under-filled
    expect(30 - spent).toBeLessThan(2);
  });

  it('is deterministic for the same seed and differs across seeds', () => {
    const wave = { budget: 40, spawnIntervalMs: 800, clearBonus: 20 };
    const a = composeWave(wave, ENEMIES, mulberry32(7));
    const b = composeWave(wave, ENEMIES, mulberry32(7));
    expect(a).toEqual(b);
    // not a hard guarantee in general, but true for these seeds
    const c = composeWave(wave, ENEMIES, mulberry32(8));
    expect(a).not.toEqual(c);
  });

  it('only ever mixes goblin kinds', () => {
    const wave = { budget: 60, spawnIntervalMs: 800, clearBonus: 20 };
    const mix = composeWave(wave, ENEMIES, mulberry32(3));
    for (const kind of mix) expect(GOBLINS).toContain(kind);
  });

  it('appends the boss last on boss waves', () => {
    const bossWave = MAP_SWAMP.waves[4]; // wave 5
    expect(bossWave.boss).toBe('boss-giant');
    const mix = composeWave(bossWave, ENEMIES, mulberry32(1));
    expect(mix[mix.length - 1]).toBe('boss-giant');
    expect(mix.slice(0, -1).every((k) => GOBLINS.includes(k))).toBe(true);
    expect(mix.filter((k) => BOSS_KINDS.includes(k))).toHaveLength(1);
  });

  it('a zero-budget boss wave is boss-only', () => {
    const wave = { budget: 0, spawnIntervalMs: 800, clearBonus: 20, boss: 'boss-viking' as const };
    expect(composeWave(wave, ENEMIES, mulberry32(1))).toEqual(['boss-viking']);
  });
});

describe('wave helpers', () => {
  it('waveCount reports each map length', () => {
    expect(MAPS.map(waveCount)).toEqual([15, 15, 20]);
  });

  it('isBossWave matches the wave table', () => {
    expect(isBossWave(MAP_SWAMP, 5)).toBe(true);
    expect(isBossWave(MAP_SWAMP, 10)).toBe(true);
    expect(isBossWave(MAP_SWAMP, 15)).toBe(true);
    expect(isBossWave(MAP_SWAMP, 4)).toBe(false);
    expect(isBossWave(MAP_SWAMP, 99)).toBe(false);
  });
});
