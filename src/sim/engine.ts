// The deterministic tick engine. Pure TS, no Phaser — the presentation layer
// mirrors state by id and renders the events each tick returns.

import type {
  Cell,
  EnemyDef,
  EnemyKind,
  EnemyState,
  MapDef,
  PlacementResult,
  TargetPriority,
  TowerDef,
  TowerKind,
  TowerState,
} from '../core/types';
import { CELL_PX } from '../core/types';
import { Economy } from './economy';
import { PathGrid } from './PathGrid';
import { mulberry32 } from './rng';
import { composeWave } from './waves';
import { pickTarget } from './targeting';

/** In-flight projectile. Damage applies on ARRIVAL, so the sim stays authoritative. */
export interface ProjectileState {
  id: number;
  towerId: number;
  towerKind: TowerKind;
  targetId: number;
  fromCell: Cell;
  arrivesAtMs: number;
  damage: number;
  splashCells: number;
  burnDps: number;
  burnMs: number;
  slowFactor: number;
  slowMs: number;
}

export type TickEvent =
  | { type: 'spawn'; enemyId: number; kind: EnemyKind }
  | { type: 'shot'; towerId: number; towerKind: TowerKind; targetId: number; projectileId?: number }
  | { type: 'hit'; enemyId: number; damage: number; towerKind: TowerKind }
  | { type: 'death'; enemyId: number; kind: EnemyKind; bounty: number }
  | { type: 'leak'; enemyId: number; kind: EnemyKind; livesCost: number }
  | { type: 'wave-cleared'; wave: number; bonus: number }
  | { type: 'victory' }
  | { type: 'defeat' };

export type Outcome = 'playing' | 'victory' | 'defeat';

interface QueuedSpawn {
  kind: EnemyKind;
  atMs: number;
}

export class Engine {
  readonly map: MapDef;
  readonly grid: PathGrid;
  readonly economy: Economy;
  readonly towers: TowerState[] = [];
  readonly enemies: EnemyState[] = [];
  readonly projectiles: ProjectileState[] = [];

  private readonly towerDefs: Record<TowerKind, TowerDef>;
  private readonly enemyDefs: Record<EnemyKind, EnemyDef>;
  /** All waves pre-composed at construction, so previews match what spawns. */
  private readonly composedWaves: EnemyKind[][];

  private spawnQueue: QueuedSpawn[] = [];
  /** Number of waves started so far (also the index of the next wave). */
  private wavesStarted = 0;
  private active = false;
  private pendingClearBonus = 0;
  private elapsed = 0;
  private nextId = 1;
  private result: Outcome = 'playing';

  constructor(
    map: MapDef,
    towerDefs: Record<TowerKind, TowerDef>,
    enemyDefs: Record<EnemyKind, EnemyDef>,
    seed: number,
  ) {
    this.map = map;
    this.towerDefs = towerDefs;
    this.enemyDefs = enemyDefs;
    this.grid = new PathGrid(map);
    this.economy = new Economy(map.startingGold, map.startingLives);
    const rng = mulberry32(seed);
    this.composedWaves = map.waves.map((w) => composeWave(w, enemyDefs, rng));
  }

  // ---- getters the UI needs ----

  get gold(): number {
    return this.economy.gold;
  }

  get lives(): number {
    return this.economy.lives;
  }

  get elapsedMs(): number {
    return this.elapsed;
  }

  get waveActive(): boolean {
    return this.active;
  }

  get outcome(): Outcome {
    return this.result;
  }

  /** 1-based number of the most recently started wave (0 before the first). */
  get currentWaveNumber(): number {
    return this.wavesStarted;
  }

  get totalWaves(): number {
    return this.map.waves.length;
  }

  /** Deterministic composition of the next wave, or null if all waves started. */
  nextWavePreview(): EnemyKind[] | null {
    if (this.wavesStarted >= this.composedWaves.length) return null;
    return this.composedWaves[this.wavesStarted].slice();
  }

  // ---- player actions ----

  placeTower(kind: TowerKind, cell: Cell): PlacementResult {
    const cost = this.towerDefs[kind].tiers[0].cost;
    const placement = this.grid.canPlace(cell);
    if (!placement.ok) return placement;
    if (!this.economy.canAfford(cost)) return { ok: false, reason: 'not-enough-gold' };

    this.economy.spend(cost);
    this.grid.occupy(cell);
    this.towers.push({
      id: this.nextId++,
      kind,
      tier: 1,
      cell: { ...cell },
      priority: 'first',
      cooldownRemainingMs: 0,
      invested: cost,
    });

    // Re-path enemies whose remaining route crosses the new tower's cell.
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      if (!e.path.some((c) => c.col === cell.col && c.row === cell.row)) continue;
      const from: Cell = { col: Math.round(e.x), row: Math.round(e.y) };
      const fresh = this.grid.findPath(from, this.map.outpost);
      // canPlace guarantees spawn->outpost survives; an enemy could in theory
      // sit in a pocket — in that unlikely case keep its old path.
      if (fresh) e.path = fresh;
    }
    return { ok: true };
  }

  /** Upgrade to the next tier (max 3). False if unknown id, maxed, or unaffordable. */
  upgradeTower(id: number): boolean {
    const tower = this.towers.find((t) => t.id === id);
    if (!tower || tower.tier >= 3) return false;
    const cost = this.towerDefs[tower.kind].tiers[tower.tier as 1 | 2].cost;
    if (!this.economy.spend(cost)) return false;
    tower.tier = (tower.tier + 1) as 2 | 3;
    tower.invested += cost;
    return true;
  }

  /** Sell: refund 70% of invested, free the cell. Returns the refund, or null. */
  sellTower(id: number): number | null {
    const idx = this.towers.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    const tower = this.towers[idx];
    const refund = this.economy.sellRefund(tower.invested);
    this.economy.earn(refund);
    this.grid.free(tower.cell);
    this.towers.splice(idx, 1);
    // Freeing a cell only opens paths — existing enemy paths remain valid.
    return refund;
  }

  setPriority(id: number, priority: TargetPriority): boolean {
    const tower = this.towers.find((t) => t.id === id);
    if (!tower) return false;
    tower.priority = priority;
    return true;
  }

  /**
   * Start the next wave now. Calling while the previous wave is still alive
   * (an "early call") grants a bonus of half the called wave's clearBonus.
   */
  callNextWave(): boolean {
    if (this.result !== 'playing') return false;
    if (this.wavesStarted >= this.map.waves.length) return false;
    const waveDef = this.map.waves[this.wavesStarted];
    if (this.active) {
      this.economy.earn(Math.round(waveDef.clearBonus / 2));
    }
    this.pendingClearBonus += waveDef.clearBonus;
    const list = this.composedWaves[this.wavesStarted];
    for (let i = 0; i < list.length; i++) {
      this.spawnQueue.push({ kind: list[i], atMs: this.elapsed + i * waveDef.spawnIntervalMs });
    }
    this.spawnQueue.sort((a, b) => a.atMs - b.atMs);
    this.wavesStarted++;
    this.active = true;
    return true;
  }

  // ---- the tick ----

  tick(dtMs: number): TickEvent[] {
    if (this.result !== 'playing' || dtMs <= 0) return [];
    const events: TickEvent[] = [];
    this.elapsed += dtMs;

    this.processSpawns(events);
    this.moveEnemies(dtMs, events);
    this.applyBurns(dtMs, events);
    this.resolveProjectiles(events);
    this.fireTowers(dtMs, events);
    this.cleanup();
    this.checkWaveAndOutcome(events);
    return events;
  }

  private processSpawns(events: TickEvent[]): void {
    while (this.spawnQueue.length > 0 && this.spawnQueue[0].atMs <= this.elapsed) {
      const { kind } = this.spawnQueue.shift()!;
      const def = this.enemyDefs[kind];
      const full = this.grid.pathFromSpawn();
      if (!full) continue; // invariant: canPlace keeps this non-null
      const enemy: EnemyState = {
        id: this.nextId++,
        kind,
        hp: def.hp,
        maxHp: def.hp,
        x: this.map.spawn.col,
        y: this.map.spawn.row,
        path: full.slice(1), // cells still to visit (excludes the spawn cell)
        slowUntilMs: 0,
        slowFactor: 1,
        burnUntilMs: 0,
        burnDps: 0,
        dead: false,
        leaked: false,
      };
      this.enemies.push(enemy);
      events.push({ type: 'spawn', enemyId: enemy.id, kind });
    }
  }

  private moveEnemies(dtMs: number, events: TickEvent[]): void {
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      const def = this.enemyDefs[e.kind];
      const slowed = this.elapsed < e.slowUntilMs ? e.slowFactor : 1;
      let budget = (def.speedCellsPerSec * slowed * dtMs) / 1000;
      while (budget > 0 && e.path.length > 0) {
        const next = e.path[0];
        const dx = next.col - e.x;
        const dy = next.row - e.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= budget) {
          e.x = next.col;
          e.y = next.row;
          e.path.shift();
          budget -= dist;
        } else {
          e.x += (dx / dist) * budget;
          e.y += (dy / dist) * budget;
          budget = 0;
        }
      }
      if (e.path.length === 0) {
        e.leaked = true;
        this.economy.loseLives(def.livesCost);
        events.push({ type: 'leak', enemyId: e.id, kind: e.kind, livesCost: def.livesCost });
      }
    }
  }

  private applyBurns(dtMs: number, events: TickEvent[]): void {
    for (const e of this.enemies) {
      if (e.dead || e.leaked || e.burnDps <= 0 || this.elapsed >= e.burnUntilMs) continue;
      e.hp -= (e.burnDps * dtMs) / 1000;
      if (e.hp <= 0) this.kill(e, events);
    }
  }

  private resolveProjectiles(events: TickEvent[]): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.arrivesAtMs > this.elapsed) continue;
      this.projectiles.splice(i, 1);
      const target = this.enemies.find((e) => e.id === p.targetId && !e.dead && !e.leaked);
      if (!target) continue; // fizzle: target died or leaked mid-flight

      if (p.splashCells > 0) {
        // Water: full damage + slow to everything within the splash radius.
        const cx = target.x;
        const cy = target.y;
        for (const e of this.enemies) {
          if (e.dead || e.leaked) continue;
          if (Math.hypot(e.x - cx, e.y - cy) > p.splashCells) continue;
          this.damage(e, p.damage, p.towerKind, events);
          if (!e.dead && p.slowFactor < 1) this.applySlow(e, p.slowFactor, p.slowMs);
        }
      } else {
        this.damage(target, p.damage, p.towerKind, events);
        if (!target.dead && p.burnDps > 0) this.applyBurn(target, p.burnDps, p.burnMs);
      }
    }
  }

  private applySlow(e: EnemyState, slowFactor: number, slowMs: number): void {
    const resist = this.enemyDefs[e.kind].debuffResist;
    // resist 0.7 => only 30% of the slow effect applies
    const effective = 1 - (1 - slowFactor) * (1 - resist);
    if (this.elapsed >= e.slowUntilMs) e.slowFactor = 1; // stale debuff expired
    e.slowFactor = Math.min(e.slowFactor, effective);
    e.slowUntilMs = Math.max(e.slowUntilMs, this.elapsed + slowMs);
  }

  private applyBurn(e: EnemyState, burnDps: number, burnMs: number): void {
    const resist = this.enemyDefs[e.kind].debuffResist;
    const effective = burnDps * (1 - resist);
    if (this.elapsed >= e.burnUntilMs) e.burnDps = 0; // stale debuff expired
    e.burnDps = Math.max(e.burnDps, effective);
    e.burnUntilMs = Math.max(e.burnUntilMs, this.elapsed + burnMs);
  }

  private fireTowers(dtMs: number, events: TickEvent[]): void {
    for (const t of this.towers) {
      t.cooldownRemainingMs = Math.max(0, t.cooldownRemainingMs - dtMs);
      if (t.cooldownRemainingMs > 0) continue;
      const stats = this.towerDefs[t.kind].tiers[t.tier - 1];
      const target = pickTarget(this.enemies, t, stats.rangeCells, (e) => this.pathDistance(e));
      if (!target) continue;
      t.cooldownRemainingMs = stats.cooldownMs;

      if (t.kind === 'slash') {
        // Slash hits instantly — no projectile.
        events.push({ type: 'shot', towerId: t.id, towerKind: t.kind, targetId: target.id });
        this.damage(target, stats.damage, t.kind, events);
        continue;
      }

      const distPx = Math.hypot(target.x - t.cell.col, target.y - t.cell.row) * CELL_PX;
      const travelMs = (distPx / stats.projectileSpeedPxPerSec) * 1000;
      const projectile: ProjectileState = {
        id: this.nextId++,
        towerId: t.id,
        towerKind: t.kind,
        targetId: target.id,
        fromCell: { ...t.cell },
        arrivesAtMs: this.elapsed + travelMs,
        damage: stats.damage,
        splashCells: stats.splashCells ?? 0,
        burnDps: stats.burnDps ?? 0,
        burnMs: stats.burnMs ?? 0,
        slowFactor: stats.slowFactor ?? 1,
        slowMs: stats.slowMs ?? 0,
      };
      this.projectiles.push(projectile);
      events.push({
        type: 'shot',
        towerId: t.id,
        towerKind: t.kind,
        targetId: target.id,
        projectileId: projectile.id,
      });
    }
  }

  private damage(e: EnemyState, amount: number, towerKind: TowerKind, events: TickEvent[]): void {
    if (e.dead || e.leaked) return;
    e.hp -= amount;
    events.push({ type: 'hit', enemyId: e.id, damage: amount, towerKind });
    if (e.hp <= 0) this.kill(e, events);
  }

  private kill(e: EnemyState, events: TickEvent[]): void {
    if (e.dead) return;
    e.dead = true;
    const bounty = this.enemyDefs[e.kind].bounty;
    this.economy.earn(bounty);
    events.push({ type: 'death', enemyId: e.id, kind: e.kind, bounty });
  }

  /** Remaining distance to the outpost in cells (used by targeting). */
  private pathDistance(e: EnemyState): number {
    if (e.path.length === 0) return 0;
    return e.path.length - 1 + Math.hypot(e.path[0].col - e.x, e.path[0].row - e.y);
  }

  private cleanup(): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead || e.leaked) this.enemies.splice(i, 1);
    }
  }

  private checkWaveAndOutcome(events: TickEvent[]): void {
    if (this.economy.lives <= 0) {
      this.result = 'defeat';
      events.push({ type: 'defeat' });
      return;
    }
    const fieldClear = this.spawnQueue.length === 0 && this.enemies.length === 0;
    if (this.active && fieldClear) {
      this.active = false;
      this.economy.earn(this.pendingClearBonus);
      events.push({ type: 'wave-cleared', wave: this.wavesStarted, bonus: this.pendingClearBonus });
      this.pendingClearBonus = 0;
      if (this.wavesStarted >= this.map.waves.length) {
        this.result = 'victory';
        events.push({ type: 'victory' });
      }
    }
  }
}
