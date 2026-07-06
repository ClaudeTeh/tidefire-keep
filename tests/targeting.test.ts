import { describe, expect, it } from 'vitest';
import { pickTarget } from '../src/sim/targeting';
import type { EnemyState, TowerState, TargetPriority } from '../src/core/types';

function enemy(id: number, hp: number, x: number, y: number, dead = false): EnemyState {
  return {
    id,
    kind: 'goblin-male',
    hp,
    maxHp: hp,
    x,
    y,
    path: [],
    slowUntilMs: 0,
    slowFactor: 1,
    burnUntilMs: 0,
    burnDps: 0,
    dead,
    leaked: false,
    frozenUntilMs: 0,
    enrageTriggered: false,
    activeSpells: { meteorCooldownMs: 0, reinforceCooldownMs: 0 },
  };
}

function tower(priority: TargetPriority): TowerState {
  return {
    id: 1,
    kind: 'fire',
    tier: 1,
    cell: { col: 5, row: 5 },
    priority,
    cooldownRemainingMs: 0,
    invested: 50,
    disabledUntilMs: 0,
  };
}


describe('pickTarget', () => {
  // remaining path distance keyed by enemy id
  const distances: Record<number, number> = { 1: 10, 2: 4, 3: 7 };
  const dist = (e: EnemyState) => distances[e.id];

  const inRange = [enemy(1, 50, 5, 4), enemy(2, 90, 6, 5), enemy(3, 30, 4, 6)];

  it("'first' picks the least remaining path distance", () => {
    expect(pickTarget(inRange, tower('first'), 3, dist)?.id).toBe(2);
  });

  it("'last' picks the most remaining path distance", () => {
    expect(pickTarget(inRange, tower('last'), 3, dist)?.id).toBe(1);
  });

  it("'strongest' picks the highest hp", () => {
    expect(pickTarget(inRange, tower('strongest'), 3, dist)?.id).toBe(2);
  });

  it("'strongest' breaks hp ties toward the enemy nearest the outpost", () => {
    const tied = [enemy(1, 50, 5, 4), enemy(2, 50, 6, 5)]; // dist 10 vs 4
    expect(pickTarget(tied, tower('strongest'), 3, dist)?.id).toBe(2);
  });

  it('filters by Euclidean range in cell units', () => {
    const far = enemy(2, 999, 9, 9); // ~5.7 cells away
    const near = enemy(1, 10, 5, 4); // 1 cell away
    expect(pickTarget([far, near], tower('strongest'), 3, dist)?.id).toBe(1);
    // boundary: exactly at range is in range
    const edge = enemy(3, 5, 8, 5); // exactly 3 cells
    expect(pickTarget([edge], tower('first'), 3, dist)?.id).toBe(3);
  });

  it('ignores dead enemies and returns null when nothing is targetable', () => {
    expect(pickTarget([enemy(1, 50, 5, 4, true)], tower('first'), 3, dist)).toBeNull();
    expect(pickTarget([], tower('first'), 3, dist)).toBeNull();
    expect(pickTarget([enemy(2, 50, 15, 15)], tower('first'), 3, dist)).toBeNull();
  });
});
