import type { EnemyState, TowerState, EnemyDef, EnemyKind } from '../core/types';

/**
 * Pick a target for `tower` among living `enemies` within `rangeCells`.
 *
 * - 'first': least remaining path distance (closest to the outpost)
 * - 'last': most remaining path distance
 * - 'strongest': highest current hp (ties broken by least remaining path)
 *
 * `pathDistance(e)` must return the enemy's remaining distance to the
 * outpost in cells (the engine derives this from the enemy's stored path).
 */
export function pickTarget(
  enemies: EnemyState[],
  tower: TowerState,
  rangeCells: number,
  pathDistance: (e: EnemyState) => number,
  enemyDefs?: Record<EnemyKind, EnemyDef>,
): EnemyState | null {
  let best: EnemyState | null = null;
  let bestKey = 0;
  let bestTie = 0;

  for (const e of enemies) {
    if (e.dead || e.leaked) continue;

    // Slash towers cannot target flying enemies
    if (tower.kind === 'slash' && enemyDefs && enemyDefs[e.kind]?.flying) {
      continue;
    }

    const dx = e.x - tower.cell.col;
    const dy = e.y - tower.cell.row;
    if (dx * dx + dy * dy > rangeCells * rangeCells) continue;

    const remaining = pathDistance(e);
    let key: number;
    let tie = 0;
    switch (tower.priority) {
      case 'first':
        key = -remaining; // higher key wins => least remaining
        break;
      case 'last':
        key = remaining;
        break;
      case 'strongest':
        key = e.hp;
        tie = -remaining;
        break;
    }
    if (best === null || key > bestKey || (key === bestKey && tie > bestTie)) {
      best = e;
      bestKey = key;
      bestTie = tie;
    }
  }
  return best;
}

