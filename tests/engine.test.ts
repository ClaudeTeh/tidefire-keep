import { describe, expect, it } from 'vitest';
import { Engine, type TickEvent } from '../src/sim/engine';
import { TOWERS } from '../src/config/towers';
import { ENEMIES } from '../src/config/enemies';
import { MAP_SWAMP } from '../src/config/maps';
import type { EnemyDef, EnemyKind, MapDef, TowerDef, TowerKind, WaveDef, EnemyState } from '../src/core/types';

// ---- fixtures ----------------------------------------------------------

function testMap(waves: WaveDef[], overrides: Partial<MapDef> = {}): MapDef {
  return {
    id: 'test',
    name: 'Test Strip',
    cols: 10,
    rows: 5,
    theme: 'swamp',
    spawn: { col: 0, row: 2 },
    outpost: { col: 9, row: 2 },
    blocked: [],
    decor: [],
    startingGold: 1000,
    startingLives: 20,
    waves,
    groundSeed: 1,
    ...overrides,
  };
}

/** Enemy defs where the wave mix can only ever pick goblin-male. */
function maleOnly(): Record<EnemyKind, EnemyDef> {
  const defs = structuredClone(ENEMIES);
  defs['goblin-female'].mixWeight = 0;
  defs['goblin-chief'].mixWeight = 0;
  return defs;
}

function customTowers(patch: (t: Record<TowerKind, TowerDef>) => void): Record<TowerKind, TowerDef> {
  const defs = structuredClone(TOWERS);
  patch(defs);
  return defs;
}

const oneGoblinWave: WaveDef = { budget: 2, spawnIntervalMs: 500, clearBonus: 20 };

function runUntil(
  engine: Engine,
  predicate: (events: TickEvent[]) => boolean,
  maxTicks = 5000,
  dt = 50,
): { events: TickEvent[]; ticks: number } {
  const all: TickEvent[] = [];
  for (let i = 1; i <= maxTicks; i++) {
    const events = engine.tick(dt);
    all.push(...events);
    if (predicate(all)) return { events: all, ticks: i };
  }
  return { events: all, ticks: maxTicks };
}

const has = (events: TickEvent[], type: TickEvent['type']) => events.some((e) => e.type === type);

// ---- placement / economy actions ---------------------------------------

describe('Engine placement', () => {
  it('placeTower deducts gold, occupies the cell, and rejects duplicates', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    expect(engine.placeTower('slash', { col: 4, row: 2 })).toEqual({ ok: true });
    expect(engine.gold).toBe(1000 - TOWERS.slash.tiers[0].cost);
    expect(engine.towers).toHaveLength(1);
    expect(engine.placeTower('fire', { col: 4, row: 2 })).toEqual({ ok: false, reason: 'occupied' });
  });

  it('rejects placement without enough gold', () => {
    const map = testMap([oneGoblinWave], { startingGold: 30 });
    const engine = new Engine(map, TOWERS, maleOnly(), 1);
    expect(engine.placeTower('slash', { col: 4, row: 2 })).toEqual({
      ok: false,
      reason: 'not-enough-gold',
    });
    expect(engine.towers).toHaveLength(0);
  });

  it('rejects a placement that would wall off the path', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    for (let row = 0; row < 5; row++) {
      if (row === 2) continue;
      expect(engine.placeTower('slash', { col: 4, row }).ok).toBe(true);
    }
    expect(engine.placeTower('slash', { col: 4, row: 2 })).toEqual({
      ok: false,
      reason: 'would-block-path',
    });
  });

  it('re-paths live enemies whose route crosses a new tower', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.callNextWave();
    runUntil(engine, (ev) => has(ev, 'spawn'), 10);
    const enemy = engine.enemies[0];
    expect(enemy.path.some((c) => c.col === 5 && c.row === 2)).toBe(true);
    expect(engine.placeTower('slash', { col: 5, row: 2 }).ok).toBe(true);
    expect(enemy.path.some((c) => c.col === 5 && c.row === 2)).toBe(false);
    expect(enemy.path[enemy.path.length - 1]).toEqual({ col: 9, row: 2 });
  });

  it('upgrade raises tier, costs the tier price, and caps at 3', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.placeTower('fire', { col: 4, row: 1 });
    const id = engine.towers[0].id;
    const goldAfterPlace = engine.gold;
    expect(engine.upgradeTower(id)).toBe(true);
    expect(engine.gold).toBe(goldAfterPlace - TOWERS.fire.tiers[1].cost);
    expect(engine.upgradeTower(id)).toBe(true);
    expect(engine.towers[0].tier).toBe(3);
    expect(engine.upgradeTower(id)).toBe(false); // capped
    expect(engine.towers[0].invested).toBe(
      TOWERS.fire.tiers[0].cost + TOWERS.fire.tiers[1].cost + TOWERS.fire.tiers[2].cost,
    );
  });

  it('defaults to branch a (unchanged stats) when no branch is given', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.placeTower('fire', { col: 4, row: 1 });
    const id = engine.towers[0].id;
    engine.upgradeTower(id);
    expect(engine.upgradeTower(id)).toBe(true);
    const tower = engine.towers[0];
    expect(tower.tier).toBe(3);
    expect(tower.branch).toBe('a');
    expect(tower.invested).toBe(
      TOWERS.fire.tiers[0].cost + TOWERS.fire.tiers[1].cost + TOWERS.fire.branches!.a.stats.cost,
    );
  });

  it('stores the chosen tier-3 branch and its own cost', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.placeTower('water', { col: 4, row: 1 });
    const id = engine.towers[0].id;
    engine.upgradeTower(id);
    const goldBeforeFinal = engine.gold;
    expect(engine.upgradeTower(id, 'b')).toBe(true);
    const tower = engine.towers[0];
    expect(tower.tier).toBe(3);
    expect(tower.branch).toBe('b');
    expect(engine.gold).toBe(goldBeforeFinal - TOWERS.water.branches!.b.stats.cost);
  });

  it('Frostbite (water branch b) freezes twice as often as Deluge (branch a)', () => {
    // Stationary, high-HP target so it survives long enough to compare
    // freeze cadence rather than dying partway through.
    const tankyEnemies = maleOnly();
    tankyEnemies['goblin-male'].hp = 100000;
    tankyEnemies['goblin-male'].speedCellsPerSec = 0;

    const msToFirstFreeze = (branch: 'a' | 'b'): number => {
      const engine = new Engine(testMap([oneGoblinWave]), TOWERS, tankyEnemies, 1);
      engine.placeTower('water', { col: 1, row: 2 });
      const id = engine.towers[0].id;
      engine.upgradeTower(id);
      engine.upgradeTower(id, branch);
      engine.callNextWave();
      runUntil(engine, (ev) => has(ev, 'spawn'), 10);
      const enemyId = engine.enemies[0].id;
      for (let i = 0; i < 400; i++) {
        engine.tick(50);
        const enemy = engine.enemies.find((e) => e.id === enemyId);
        if (enemy && enemy.frozenUntilMs > engine.elapsedMs) return engine.elapsedMs;
      }
      throw new Error(`branch ${branch} never froze`);
    };
    expect(msToFirstFreeze('b')).toBeLessThan(msToFirstFreeze('a'));
  });

  it('upgrade fails without gold', () => {
    const map = testMap([oneGoblinWave], { startingGold: TOWERS.slash.tiers[0].cost });
    const engine = new Engine(map, TOWERS, maleOnly(), 1);
    engine.placeTower('slash', { col: 4, row: 1 });
    expect(engine.upgradeTower(engine.towers[0].id)).toBe(false);
  });

  it('sell refunds 70% of invested and frees the cell', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.placeTower('slash', { col: 4, row: 1 });
    const id = engine.towers[0].id;
    engine.upgradeTower(id); // invested 40 + 30 = 70
    const before = engine.gold;
    expect(engine.sellTower(id)).toBe(49); // floor(70 * 0.7)
    expect(engine.gold).toBe(before + 49);
    expect(engine.towers).toHaveLength(0);
    expect(engine.placeTower('fire', { col: 4, row: 1 }).ok).toBe(true);
    expect(engine.sellTower(999)).toBeNull();
  });

  it('setPriority updates the tower', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.placeTower('slash', { col: 4, row: 1 });
    expect(engine.setPriority(engine.towers[0].id, 'strongest')).toBe(true);
    expect(engine.towers[0].priority).toBe('strongest');
    expect(engine.setPriority(999, 'last')).toBe(false);
  });
});

// ---- waves, combat, outcomes -------------------------------------------

describe('Engine combat and waves', () => {
  it('with no towers, enemies leak and cost lives', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.callNextWave();
    const { events } = runUntil(engine, (ev) => has(ev, 'leak'));
    expect(has(events, 'leak')).toBe(true);
    expect(engine.lives).toBe(20 - ENEMIES['goblin-male'].livesCost);
  });

  it('a slash tower kills the wave, awards bounty + clear bonus, then victory', () => {
    const towers = customTowers((t) => {
      t.slash.tiers[0].damage = 1000;
      t.slash.tiers[0].rangeCells = 20;
    });
    const engine = new Engine(testMap([oneGoblinWave]), towers, maleOnly(), 1);
    engine.placeTower('slash', { col: 4, row: 1 });
    const goldBefore = engine.gold;
    engine.callNextWave();
    const { events } = runUntil(engine, (ev) => has(ev, 'victory'));
    expect(has(events, 'shot')).toBe(true);
    expect(has(events, 'hit')).toBe(true);
    expect(has(events, 'death')).toBe(true);
    expect(has(events, 'wave-cleared')).toBe(true);
    expect(engine.outcome).toBe('victory');
    expect(engine.lives).toBe(20);
    expect(engine.gold).toBe(goldBefore + ENEMIES['goblin-male'].bounty + oneGoblinWave.clearBonus);
    expect(engine.nextWavePreview()).toBeNull();
    expect(engine.tick(50)).toEqual([]); // engine is inert after the game ends
  });

  it('burn DoT kills over time after the initial hit', () => {
    const towers = customTowers((t) => {
      t.fire.tiers[0] = {
        ...t.fire.tiers[0],
        damage: 1,
        burnDps: 60,
        burnMs: 5000,
        rangeCells: 20,
        cooldownMs: 999999, // exactly one shot
      };
    });
    const engine = new Engine(testMap([oneGoblinWave]), towers, maleOnly(), 1);
    engine.placeTower('fire', { col: 4, row: 1 });
    engine.callNextWave();
    const hit = runUntil(engine, (ev) => has(ev, 'hit'));
    expect(has(hit.events, 'death')).toBe(false); // direct hit alone doesn't kill
    expect(engine.enemies[0].burnDps).toBe(60);
    const death = runUntil(engine, (ev) => has(ev, 'death'));
    expect(has(death.events, 'leak')).toBe(false); // burn finished it before the outpost
    expect(death.ticks).toBeGreaterThan(5); // ~59 hp / 60 dps ≈ 1s of DoT ticks
  });

  it('slow delays arrival at the outpost', () => {
    const waves = [oneGoblinWave];
    const bigHp = maleOnly();
    bigHp['goblin-male'].hp = 100000;

    const plain = new Engine(testMap(waves), TOWERS, bigHp, 1);
    plain.callNextWave();
    const baseline = runUntil(plain, (ev) => has(ev, 'leak'));

    const towers = customTowers((t) => {
      t.water.tiers[0] = { ...t.water.tiers[0], damage: 1, rangeCells: 20, slowMs: 60000, slowFactor: 0.5 };
    });
    const slowed = new Engine(testMap(waves), towers, bigHp, 1);
    slowed.placeTower('water', { col: 4, row: 1 });
    slowed.callNextWave();
    const withSlow = runUntil(slowed, (ev) => has(ev, 'leak'));

    expect(withSlow.ticks).toBeGreaterThan(baseline.ticks * 1.3);
  });

  it('boss debuffResist reduces the slow effect', () => {
    const towers = customTowers((t) => {
      t.water.tiers[0] = { ...t.water.tiers[0], damage: 1, rangeCells: 20, slowMs: 60000, slowFactor: 0.5 };
    });
    const bossWave: WaveDef = { budget: 0, spawnIntervalMs: 500, clearBonus: 20, boss: 'boss-giant' };

    const vsGoblin = new Engine(testMap([oneGoblinWave]), towers, maleOnly(), 1);
    vsGoblin.placeTower('water', { col: 4, row: 1 });
    vsGoblin.callNextWave();
    runUntil(vsGoblin, (ev) => has(ev, 'hit'));
    expect(vsGoblin.enemies[0].slowFactor).toBeCloseTo(0.5); // full effect

    const vsBoss = new Engine(testMap([bossWave]), towers, maleOnly(), 1);
    vsBoss.placeTower('water', { col: 4, row: 1 });
    vsBoss.callNextWave();
    runUntil(vsBoss, (ev) => has(ev, 'hit'));
    // resist 0.7 => only 30% of the 0.5 slow applies: 1 - 0.5 * 0.3 = 0.85
    expect(vsBoss.enemies[0].slowFactor).toBeCloseTo(0.85);
  });

  it('early call grants half the called wave clearBonus, rounded', () => {
    const waves: WaveDef[] = [
      { budget: 6, spawnIntervalMs: 500, clearBonus: 20 },
      { budget: 6, spawnIntervalMs: 500, clearBonus: 25 },
    ];
    const engine = new Engine(testMap(waves), TOWERS, maleOnly(), 1);
    expect(engine.callNextWave()).toBe(true);
    engine.tick(50);
    expect(engine.waveActive).toBe(true);
    const before = engine.gold;
    expect(engine.callNextWave()).toBe(true); // early: wave 1 still alive
    expect(engine.gold).toBe(before + Math.round(25 / 2));
    expect(engine.currentWaveNumber).toBe(2);
    expect(engine.callNextWave()).toBe(false); // no waves left
  });

  it('calling a wave with the field clear grants no bonus', () => {
    const engine = new Engine(testMap([oneGoblinWave, oneGoblinWave]), TOWERS, maleOnly(), 1);
    const before = engine.gold;
    engine.callNextWave();
    expect(engine.gold).toBe(before);
  });

  it('defeat at zero lives', () => {
    const map = testMap([oneGoblinWave], { startingLives: 1 });
    const engine = new Engine(map, TOWERS, maleOnly(), 1);
    engine.callNextWave();
    const { events } = runUntil(engine, (ev) => has(ev, 'defeat'));
    expect(has(events, 'defeat')).toBe(true);
    expect(engine.outcome).toBe('defeat');
    expect(engine.lives).toBe(0);
    expect(engine.callNextWave()).toBe(false);
  });

  it('nextWavePreview matches exactly what spawns', () => {
    const wave: WaveDef = { budget: 12, spawnIntervalMs: 100, clearBonus: 20 };
    const engine = new Engine(testMap([wave]), TOWERS, ENEMIES, 99);
    const preview = engine.nextWavePreview()!;
    expect(preview.length).toBeGreaterThan(1);
    engine.callNextWave();
    const { events } = runUntil(engine, (ev) => ev.filter((e) => e.type === 'spawn').length >= preview.length);
    const spawned = events.filter((e) => e.type === 'spawn').map((e) => e.kind);
    expect(spawned).toEqual(preview);
  });

  it('is deterministic: same seed and script produce identical state', () => {
    const build = () => {
      const engine = new Engine(testMap([oneGoblinWave, oneGoblinWave]), TOWERS, ENEMIES, 777);
      engine.placeTower('fire', { col: 4, row: 1 });
      engine.callNextWave();
      for (let i = 0; i < 100; i++) engine.tick(50);
      return engine;
    };
    const a = build();
    const b = build();
    expect(a.nextWavePreview()).toEqual(b.nextWavePreview());
    expect(a.gold).toBe(b.gold);
    expect(a.lives).toBe(b.lives);
    expect(a.enemies.map((e) => ({ x: e.x, y: e.y, hp: e.hp }))).toEqual(
      b.enemies.map((e) => ({ x: e.x, y: e.y, hp: e.hp })),
    );
  });
});

describe('Engine new core simulation rules', () => {
  it('applies element/damage multipliers correctly', () => {
    // Test armored-crusader: physical 0.25, fire 1.5, water 1.5, magic 1.5
    const customEnemies = maleOnly();
    // Use the actual armored-crusader kind which has proper multipliers
    const armoredDef = customEnemies['armored-crusader'];
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, customEnemies, 1);
    engine.callNextWave();
    runUntil(engine, (ev) => has(ev, 'spawn'), 10);
    const enemy = engine.enemies[0];
    // Replace with armored-crusader for testing
    enemy.kind = 'armored-crusader';
    enemy.maxHp = armoredDef.hp;
    enemy.hp = armoredDef.hp;

    const events: any[] = [];
    (engine as any).damage(enemy, 10, 'slash', 1, events);
    const slashHit = events.find((e) => e.type === 'hit');
    // Armored: physical = 0.25 => 10 * 0.25 = 2.5
    expect(slashHit.damage).toBeCloseTo(2.5);

    events.length = 0;
    (engine as any).damage(enemy, 10, 'fire', 1, events);
    const fireHit = events.find((e) => e.type === 'hit');
    // Armored: fire = 1.5 => 10 * 1.5 = 15
    expect(fireHit.damage).toBeCloseTo(15.0);

    // Test flying-goblin: physical 0 (immune), others 1.0
    const flyingEnemies = maleOnly();
    const flyingDef = flyingEnemies['flying-goblin'];
    const engine2 = new Engine(testMap([oneGoblinWave]), TOWERS, flyingEnemies, 1);
    engine2.callNextWave();
    runUntil(engine2, (ev) => has(ev, 'spawn'), 10);
    const enemy2 = engine2.enemies[0];
    enemy2.kind = 'flying-goblin';
    enemy2.maxHp = flyingDef.hp;
    enemy2.hp = flyingDef.hp;

    events.length = 0;
    (engine2 as any).wavesStarted = 3;
    (engine2 as any).damage(enemy2, 10, 'slash', 1, events);
    const slashHit2 = events.find((e) => e.type === 'hit');
    // Flying: physical = 0 => 10 * 0 = 0
    expect(slashHit2.damage).toBe(0);
  });

  it('executes Shaman healer and Trapper abilities', () => {
    const customEnemies = maleOnly();
    customEnemies['goblin-male'].healer = true;
    customEnemies['goblin-male'].trapper = true;
    customEnemies['goblin-male'].hp = 100;
    customEnemies['goblin-male'].speedCellsPerSec = 0;

    const zeroDmgTowers = customTowers((t) => {
      t.slash.tiers[0].damage = 0;
    });

    const engine = new Engine(testMap([oneGoblinWave]), zeroDmgTowers, customEnemies, 1);
    engine.placeTower('slash', { col: 1, row: 2 });
    engine.callNextWave();
    (engine as any).wavesStarted = 3;
    runUntil(engine, (ev) => has(ev, 'spawn'), 10);
    const enemy = engine.enemies[0];
    enemy.hp = 50;

    engine.tick(3000);
    expect(enemy.hp).toBe(90);

    expect(engine.towers[0].disabledUntilMs).toBe(0);
    engine.tick(5000);
    expect(engine.towers[0].disabledUntilMs).toBeGreaterThan(8000);
  });

  it('casts Meteor and Reinforce player spells', () => {
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine.callNextWave();
    runUntil(engine, (ev) => has(ev, 'spawn'), 10);
    const enemy = engine.enemies[0];
    enemy.x = 4;
    enemy.y = 2;

    const meteorEvents = engine.castMeteor(4, 2);
    expect(meteorEvents.some((e) => e.type === 'meteor')).toBe(true);
    expect(meteorEvents.some((e) => e.type === 'screen-shake')).toBe(true);
    expect(enemy.dead).toBe(true);

    const engine2 = new Engine(testMap([oneGoblinWave]), TOWERS, maleOnly(), 1);
    engine2.callNextWave();
    runUntil(engine2, (ev) => has(ev, 'spawn'), 10);
    const enemy2 = engine2.enemies[0];
    enemy2.x = 2.0;
    enemy2.y = 2.0;
    enemy2.path = [{ col: 3, row: 2 }, { col: 9, row: 2 }];

    const reinforceEvents = engine2.castReinforce(2, 2);
    expect(reinforceEvents.some((e) => e.type === 'blockade-spawn')).toBe(true);
    expect(engine2.blockades).toHaveLength(1);

    const posBefore = { x: enemy2.x, y: enemy2.y };
    engine2.tick(100);
    expect(enemy2.x).toBe(posBefore.x);
    expect(enemy2.y).toBe(posBefore.y);

    expect(engine2.blockades[0].hp).toBeLessThan(200);
    expect(enemy2.hp).toBeLessThan(enemy2.maxHp);
  });

  it('applies Tier 3 Tower Specializations', () => {
    const towers = customTowers((t) => {
      t.fire.tiers[2].cooldownMs = 10;
      t.fire.tiers[2].rangeCells = 10;
    });
    const engine = new Engine(testMap([oneGoblinWave]), towers, maleOnly(), 1);
    engine.placeTower('fire', { col: 4, row: 1 });
    engine.upgradeTower(engine.towers[0].id);
    engine.upgradeTower(engine.towers[0].id);
    engine.callNextWave();
    runUntil(engine, (ev) => has(ev, 'hit'));
    expect(engine.lavaPools).toHaveLength(1);

    const towersWater = customTowers((t) => {
      t.water.tiers[2].rangeCells = 10;
    });
    const engineWater = new Engine(testMap([oneGoblinWave]), towersWater, maleOnly(), 1);
    engineWater.placeTower('water', { col: 4, row: 1 });
    engineWater.upgradeTower(engineWater.towers[0].id);
    engineWater.upgradeTower(engineWater.towers[0].id);
    engineWater.callNextWave();
    runUntil(engineWater, (ev) => has(ev, 'spawn'), 10);
    const wEnemy = engineWater.enemies[0];
    
    const events: any[] = [];
    for (let i = 0; i < 4; i++) {
      (engineWater as any).damage(wEnemy, 1, 'water', 3, events);
    }
    expect(wEnemy.frozenUntilMs).toBeGreaterThan(0);
  });

  it('triggers boss phases correctly', () => {
    const customEnemies = maleOnly();
    customEnemies['boss-giant'].hp = 1000;
    const engine = new Engine(testMap([oneGoblinWave]), TOWERS, customEnemies, 1);
    engine.placeTower('slash', { col: 4, row: 2 });
    
    const giant: EnemyState = {
      id: 1,
      kind: 'boss-giant',
      hp: 1000,
      maxHp: 1000,
      x: 4,
      y: 2,
      path: [],
      slowUntilMs: 0,
      slowFactor: 1,
      burnUntilMs: 0,
      burnDps: 0,
      dead: false,
      leaked: false,
      frozenUntilMs: 0,
      enrageTriggered: false,
      activeSpells: { meteorCooldownMs: 0, reinforceCooldownMs: 0 }
    };
    engine.enemies.push(giant);

    const events: any[] = [];
    (engine as any).damage(giant, 501, 'fire', 1, events);
    expect(giant.enrageTriggered).toBe(true);
    expect(engine.towers[0].disabledUntilMs).toBeGreaterThan(0);

    const engine2 = new Engine(testMap([oneGoblinWave]), TOWERS, customEnemies, 1);
    const viking: EnemyState = {
      id: 2,
      kind: 'boss-viking',
      hp: 1000,
      maxHp: 1000,
      x: 4,
      y: 2,
      path: [],
      slowUntilMs: 0,
      slowFactor: 1,
      burnUntilMs: 0,
      burnDps: 0,
      dead: false,
      leaked: false,
      frozenUntilMs: 0,
      enrageTriggered: false,
      activeSpells: { meteorCooldownMs: 0, reinforceCooldownMs: 0 }
    };
    engine2.enemies.push(viking);

    events.length = 0;
    (engine2 as any).damage(viking, 300, 'fire', 1, events);
    expect(engine2.enemies.filter((e) => e.kind === 'goblin-male')).toHaveLength(3);

    (engine2 as any).damage(viking, 400, 'fire', 1, events);
    expect(engine2.enemies.filter((e) => e.kind === 'goblin-male')).toHaveLength(6);
  });

  it('traces gold and placement of water tower', () => {
    const engine = new Engine(MAP_SWAMP, TOWERS, ENEMIES, 1);
    console.log('Start gold:', engine.gold);
    
    // UI-driven tower placement (slash at 5,4)
    engine.placeTower('slash', { col: 5, row: 4 });
    console.log('After placing slash:', engine.gold);

    // placement validation
    engine.placeTower('slash', { col: 0, row: 3 });
    engine.placeTower('slash', { col: 0, row: 5 });
    console.log('After spawn-box:', engine.gold);

    // sell spawn box
    const toSell = engine.towers.filter((t) => t.cell.col === 0);
    for (const t of toSell) {
      engine.sellTower(t.id);
    }
    console.log('After sell spawn-box:', engine.gold);

    // place fire tower at 6,4
    engine.placeTower('fire', { col: 6, row: 4 });
    console.log('After fire tower:', engine.gold);

    // call wave 1
    engine.callNextWave();
    
    // Tick engine until wave is cleared
    let ticks = 0;
    while (engine.waveActive && ticks < 1000) {
      engine.tick(100);
      ticks++;
    }
    console.log('After wave 1 cleared, active:', engine.waveActive, 'gold:', engine.gold, 'lives:', engine.lives);

    const rWater = engine.placeTower('water', { col: 7, row: 4 });
    console.log('rWater placement:', rWater);
    expect(rWater.ok).toBe(true);
  });
});

