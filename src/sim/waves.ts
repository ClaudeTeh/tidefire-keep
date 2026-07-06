// Wave composition: spends a wave's point budget on a random goblin mix,
// weighted by each enemy's mixWeight, then appends the boss if the wave
// defines one. Deterministic given the same Rng.

import type { EnemyDef, EnemyKind, MapDef, WaveDef } from '../core/types';
import type { Rng } from './rng';
import { pickWeighted } from './rng';

/**
 * Compose the spawn list for one wave. Only kinds with mixWeight > 0
 * (i.e. goblins, never bosses) participate in the budget mix.
 */
export function composeWave(
  wave: WaveDef,
  enemyDefs: Record<EnemyKind, EnemyDef>,
  rng: Rng,
  waveNumber: number = 3,
): EnemyKind[] {
  const candidates = (Object.values(enemyDefs) as EnemyDef[]).filter((d) => {
    if (d.mixWeight <= 0 || d.budgetCost <= 0) return false;
    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];
    if (waveNumber < 3 && specialKinds.includes(d.kind)) return false;
    return true;
  });
  const result: EnemyKind[] = [];
  let remaining = wave.budget;
  for (;;) {
    const affordable = candidates.filter((d) => d.budgetCost <= remaining);
    if (affordable.length === 0) break;
    const idx = pickWeighted(rng, affordable.map((d) => d.mixWeight));
    if (idx < 0) break;
    const chosen = affordable[idx];
    result.push(chosen.kind);
    remaining -= chosen.budgetCost;
  }
  if (wave.boss) result.push(wave.boss);
  return result;
}

/** Total number of waves on a map. */
export function waveCount(map: MapDef): number {
  return map.waves.length;
}

/** True if the 1-based wave number carries a boss per the map's wave table. */
export function isBossWave(map: MapDef, waveNumber: number): boolean {
  const wave = map.waves[waveNumber - 1];
  return wave !== undefined && wave.boss !== undefined;
}
