// The deterministic tick engine. Pure TS, no Phaser — the presentation layer
// mirrors state by id and renders the events each tick returns.

import type {
  Cell,
  DamageType,
  EnemyDef,
  EnemyKind,
  EnemyState,
  MapDef,
  PlacementResult,
  TargetPriority,
  TowerBranchId,
  TowerDef,
  TowerKind,
  TowerState,
  TowerTierStats,
  LavaPoolState,
  BlockadeState,
} from '../core/types';
import { CELL_PX, BOSS_KINDS, ELEMENTAL_MULTIPLIERS } from '../core/types';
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
  towerTier: number;
  targetId: number;
  fromCell: Cell;
  arrivesAtMs: number;
  damage: number;
  splashCells: number;
  burnDps: number;
  burnMs: number;
  slowFactor: number;
  slowMs: number;
  towerBranch?: TowerBranchId;
}

export type TickEvent =
  | { type: 'spawn'; enemyId: number; kind: EnemyKind }
  | { type: 'shot'; towerId: number; towerKind: TowerKind; targetId: number; projectileId?: number }
  | { type: 'hit'; enemyId: number; damage: number; towerKind: TowerKind; tier: number; isSteamBlast?: boolean; isShatter?: boolean }
  | { type: 'death'; enemyId: number; kind: EnemyKind; bounty: number }
  | { type: 'leak'; enemyId: number; kind: EnemyKind; livesCost: number }
  | { type: 'wave-cleared'; wave: number; bonus: number }
  | { type: 'victory' }
  | { type: 'defeat' }
  | { type: 'meteor'; col: number; row: number }
  | { type: 'screen-shake' }
  | { type: 'blockade-spawn'; id: number; col: number; row: number }
  | { type: 'blockade-hit'; id: number; hp: number }
  | { type: 'blockade-destroy'; id: number }
  | { type: 'heal-pulse'; enemyId: number; x: number; y: number }
  | { type: 'tower-disabled'; towerId: number; durationMs: number };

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
  readonly lavaPools: LavaPoolState[] = [];
  readonly blockades: BlockadeState[] = [];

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

  private readonly rng: () => number;
  public meteorCooldownMs = 0;
  public reinforceCooldownMs = 0;

  get meteorCooldown(): number {
    return this.meteorCooldownMs;
  }

  get reinforceCooldown(): number {
    return this.reinforceCooldownMs;
  }
  private readonly waterHits = new Map<number, number>();
  private readonly enemyAbilityTimers = new Map<number, { healerRemainingMs: number; trapperRemainingMs: number }>();
  private readonly vikingSpawnTriggers = new Map<number, { hp75: boolean; hp35: boolean }>();
  private pendingEvents: TickEvent[] = [];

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
    this.composedWaves = map.waves.map((w, idx) => composeWave(w, enemyDefs, rng, idx + 1));
    this.rng = rng;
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
      disabledUntilMs: 0,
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

  /**
   * Upgrade to the next tier (max 3). False if unknown id, maxed, or
   * unaffordable. `branch` only matters for the tier2->3 upgrade of towers
   * with a branches def; it's ignored otherwise and defaults to 'a'.
   */
  upgradeTower(id: number, branch?: TowerBranchId): boolean {
    const tower = this.towers.find((t) => t.id === id);
    if (!tower || tower.tier >= 3) return false;
    const def = this.towerDefs[tower.kind];
    const goingToTier3 = tower.tier === 2;
    const chosenBranch: TowerBranchId = branch ?? 'a';
    const cost =
      goingToTier3 && def.branches ? def.branches[chosenBranch].stats.cost : def.tiers[tower.tier as 1 | 2].cost;
    if (!this.economy.spend(cost)) return false;
    tower.tier = (tower.tier + 1) as 2 | 3;
    if (goingToTier3 && def.branches) tower.branch = chosenBranch;
    tower.invested += cost;
    return true;
  }

  /** Stats for a tower's current tier, honoring its tier-3 branch choice. */
  private tierStats(t: TowerState): TowerTierStats {
    const def = this.towerDefs[t.kind];
    if (t.tier === 3 && t.branch && def.branches) return def.branches[t.branch].stats;
    return def.tiers[t.tier - 1];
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

  // ---- active player spells ----

  castMeteor(col: number, row: number): TickEvent[] {
    const events: TickEvent[] = [];
    events.push({ type: 'meteor', col, row });
    events.push({ type: 'screen-shake' });

    // Deals 300 damage in a 2-cell radius
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      const dist = Math.hypot(e.x - col, e.y - row);
      if (dist <= 2) {
        this.damage(e, 300, 'fire', 3, events);
      }
    }

    this.meteorCooldownMs = 10000; // set global cooldown to 10s
    for (const e of this.enemies) {
      if (!e.dead && !e.leaked) {
        e.activeSpells.meteorCooldownMs = 10000;
      }
    }

    this.pendingEvents.push(...events);
    return events;
  }

  castReinforce(col: number, row: number): TickEvent[] {
    const events: TickEvent[] = [];
    const blockade = {
      id: this.nextId++,
      col,
      row,
      hp: 200,
      maxHp: 200,
    };
    this.blockades.push(blockade);
    events.push({ type: 'blockade-spawn', id: blockade.id, col, row });

    this.reinforceCooldownMs = 15000; // set global cooldown to 15s
    for (const e of this.enemies) {
      if (!e.dead && !e.leaked) {
        e.activeSpells.reinforceCooldownMs = 15000;
      }
    }

    this.pendingEvents.push(...events);
    return events;
  }

  // ---- the tick ----

  tick(dtMs: number): TickEvent[] {
    if (this.result !== 'playing' || dtMs <= 0) return [];

    // Decay global spell cooldowns
    this.meteorCooldownMs = Math.max(0, this.meteorCooldownMs - dtMs);
    this.reinforceCooldownMs = Math.max(0, this.reinforceCooldownMs - dtMs);

    const events: TickEvent[] = [...this.pendingEvents];
    this.pendingEvents = [];
    this.elapsed += dtMs;

    this.processSpawns(events);
    this.moveEnemies(dtMs, events);
    this.processEnemyAbilities(dtMs, events);
    this.updateBlockades(dtMs, events);
    this.applyBurns(dtMs, events);
    this.updateLavaPools(dtMs, events);
    this.resolveProjectiles(events);
    this.fireTowers(dtMs, events);

    // Update activeSpells cooldowns on all enemy states
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      e.activeSpells.meteorCooldownMs = Math.max(0, e.activeSpells.meteorCooldownMs - dtMs);
      e.activeSpells.reinforceCooldownMs = Math.max(0, e.activeSpells.reinforceCooldownMs - dtMs);
    }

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
      const isFlying = def.flying && this.currentWaveNumber >= 3;
      const enemy: EnemyState = {
        id: this.nextId++,
        kind,
        hp: def.hp,
        maxHp: def.hp,
        x: this.map.spawn.col,
        y: this.map.spawn.row,
        path: isFlying ? [{ col: this.map.outpost.col, row: this.map.outpost.row }] : full.slice(1),
        slowUntilMs: 0,
        slowFactor: 1,
        burnUntilMs: 0,
        burnDps: 0,
        dead: false,
        leaked: false,
        frozenUntilMs: 0,
        enrageTriggered: false,
        activeSpells: {
          meteorCooldownMs: this.meteorCooldownMs,
          reinforceCooldownMs: this.reinforceCooldownMs,
        },
        // Initialize shield for armored enemies
        shield: def.armored ? 50 : undefined,
        maxShield: def.armored ? 50 : undefined,
      };
      this.enemies.push(enemy);
      this.enemyAbilityTimers.set(enemy.id, { healerRemainingMs: 3000, trapperRemainingMs: 8000 });
      events.push({ type: 'spawn', enemyId: enemy.id, kind });
    }
  }

  private moveEnemies(dtMs: number, events: TickEvent[]): void {
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;

      // Check frozen state (skips tick movement)
      if (this.elapsed < e.frozenUntilMs) continue;

      // Check blockade on current cell
      const ecol = Math.round(e.x);
      const erow = Math.round(e.y);
      const hasBlockade = this.blockades.some((b) => b.col === ecol && b.row === erow && b.hp > 0);
      if (hasBlockade) continue;

      const def = this.enemyDefs[e.kind];
      const slowed = this.elapsed < e.slowUntilMs ? e.slowFactor : 1;

      let baseSpeed = def.speedCellsPerSec;
      if (e.enrageTriggered) {
        baseSpeed *= 1.4; // speed increases by 40%
      }

      let budget = (baseSpeed * slowed * dtMs) / 1000;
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

  private processEnemyAbilities(dtMs: number, events: TickEvent[]): void {
    if (this.currentWaveNumber < 3) return;
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      const def = this.enemyDefs[e.kind];
      const timers = this.enemyAbilityTimers.get(e.id);
      if (!timers) continue;

      // Shaman (healer): Every 3000ms, heals surrounding enemies within 1.5 cells for 40 HP
      if (def.healer) {
        timers.healerRemainingMs -= dtMs;
        if (timers.healerRemainingMs <= 0) {
          timers.healerRemainingMs = 3000;
          this.healSurroundingEnemies(e, events);
        }
      }

      // Trapper: Every 8000ms, disables a random tower within 2 cells for 4000ms
      if (def.trapper) {
        timers.trapperRemainingMs -= dtMs;
        if (timers.trapperRemainingMs <= 0) {
          timers.trapperRemainingMs = 8000;
          this.disableTowerNearby(e, events);
        }
      }
    }
  }

  private healSurroundingEnemies(healer: EnemyState, events: TickEvent[]): void {
    const radius = 1.5;
    let healedAny = false;
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      const dist = Math.hypot(e.x - healer.x, e.y - healer.y);
      if (dist <= radius) {
        const healAmount = Math.min(40, e.maxHp - e.hp);
        if (healAmount > 0) {
          e.hp += healAmount;
          healedAny = true;
        }
      }
    }
    if (healedAny) {
      events.push({ type: 'heal-pulse', enemyId: healer.id, x: healer.x, y: healer.y });
    }
  }

  private disableTowerNearby(trapper: EnemyState, events: TickEvent[]): void {
    const radius = 2;
    const candidates = this.towers.filter((t) => {
      const dx = t.cell.col - trapper.x;
      const dy = t.cell.row - trapper.y;
      return Math.hypot(dx, dy) <= radius;
    });

    if (candidates.length > 0) {
      const idx = Math.floor(this.rng() * candidates.length);
      const chosen = candidates[idx];
      chosen.disabledUntilMs = this.elapsed + 4000;
      events.push({ type: 'tower-disabled', towerId: chosen.id, durationMs: 4000 });
    }
  }

  private updateBlockades(dtMs: number, events: TickEvent[]): void {
    for (const blockade of this.blockades) {
      if (blockade.hp <= 0) continue;

      const combatants = this.enemies.filter(
        (e) => !e.dead && !e.leaked && Math.round(e.x) === blockade.col && Math.round(e.y) === blockade.row
      );

      if (combatants.length === 0) continue;

      let totalDamageToBlockade = 0;
      for (const e of combatants) {
        totalDamageToBlockade += (25 * dtMs) / 1000;
        this.damage(e, (10 * dtMs) / 1000, 'slash', 1, events);
      }

      blockade.hp = Math.max(0, blockade.hp - totalDamageToBlockade);
      events.push({ type: 'blockade-hit', id: blockade.id, hp: blockade.hp });

      if (blockade.hp <= 0) {
        events.push({ type: 'blockade-destroy', id: blockade.id });
      }
    }

    for (let i = this.blockades.length - 1; i >= 0; i--) {
      if (this.blockades[i].hp <= 0) {
        this.blockades.splice(i, 1);
      }
    }
  }

  private applyBurns(dtMs: number, events: TickEvent[]): void {
    for (const e of this.enemies) {
      if (e.dead || e.leaked || e.burnDps <= 0 || this.elapsed >= e.burnUntilMs) continue;
      e.hp -= (e.burnDps * dtMs) / 1000;
      this.onHpChanged(e, events);
      if (e.hp <= 0) this.kill(e, events);
    }
  }

  private updateLavaPools(dtMs: number, events: TickEvent[]): void {
    for (const pool of this.lavaPools) {
      if (this.elapsed >= pool.expiresAtMs) continue;
      const damageThisTick = (pool.damagePerSec * dtMs) / 1000;
      for (const e of this.enemies) {
        if (e.dead || e.leaked) continue;
        const ecol = Math.round(e.x);
        const erow = Math.round(e.y);
        if (ecol === pool.col && erow === pool.row) {
          this.damage(e, damageThisTick, 'fire', 3, events);
        }
      }
    }

    for (let i = this.lavaPools.length - 1; i >= 0; i--) {
      if (this.elapsed >= this.lavaPools[i].expiresAtMs) {
        this.lavaPools.splice(i, 1);
      }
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
          this.damage(e, p.damage, p.towerKind, p.towerTier, events, p.towerBranch);
          if (!e.dead && p.slowFactor < 1) this.applySlow(e, p.slowFactor, p.slowMs);
        }
      } else {
        this.damage(target, p.damage, p.towerKind, p.towerTier, events, p.towerBranch);
        if (!target.dead && p.burnDps > 0) this.applyBurn(target, p.burnDps, p.burnMs);

        // Fire specialization (tier 3): Spawn a Lava Pool
        if (p.towerKind === 'fire' && p.towerTier === 3) {
          this.lavaPools.push({
            id: this.nextId++,
            col: Math.round(target.x),
            row: Math.round(target.y),
            expiresAtMs: this.elapsed + 3000,
            damagePerSec: 30,
          });
        }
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

      // Skip if disabled (e.g. via trapper or enrage)
      if (this.elapsed < t.disabledUntilMs) continue;

      const stats = this.tierStats(t);
      const targetEnemyDefs = { ...this.enemyDefs };
      if (this.currentWaveNumber < 3) {
        for (const k of Object.keys(targetEnemyDefs) as EnemyKind[]) {
          targetEnemyDefs[k] = { ...targetEnemyDefs[k], flying: false };
        }
      }
      const target = pickTarget(this.enemies, t, stats.rangeCells, (e) => this.pathDistance(e), targetEnemyDefs);
      if (!target) continue;
      t.cooldownRemainingMs = stats.cooldownMs;

      if (t.kind === 'slash') {
        // Slash hits instantly — no projectile.
        events.push({ type: 'shot', towerId: t.id, towerKind: t.kind, targetId: target.id });

        let damageAmount = stats.damage;
        if (t.tier === 3 && t.branch !== 'b') {
          // Executioner branch only: 25% crit chance (3x damage)
          if (this.rng() < 0.25) {
            damageAmount *= 3;
          }
          // 5% chance to instantly execute non-boss units under 20% HP
          const isBoss = BOSS_KINDS.includes(target.kind);
          if (!isBoss && target.hp < target.maxHp * 0.2) {
            if (this.rng() < 0.05) {
              damageAmount = target.hp; // dealt damage equals remaining HP to execute
            }
          }
        }

        this.damage(target, damageAmount, t.kind, t.tier, events, t.branch);
        continue;
      }

      const distPx = Math.hypot(target.x - t.cell.col, target.y - t.cell.row) * CELL_PX;
      const travelMs = (distPx / stats.projectileSpeedPxPerSec) * 1000;
      const projectile: ProjectileState = {
        id: this.nextId++,
        towerId: t.id,
        towerKind: t.kind,
        towerTier: t.tier,
        targetId: target.id,
        fromCell: { ...t.cell },
        arrivesAtMs: this.elapsed + travelMs,
        damage: stats.damage,
        splashCells: stats.splashCells ?? 0,
        burnDps: stats.burnDps ?? 0,
        burnMs: stats.burnMs ?? 0,
        slowFactor: stats.slowFactor ?? 1,
        slowMs: stats.slowMs ?? 0,
        towerBranch: t.branch,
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

  private damage(
    e: EnemyState,
    amount: number,
    towerKind: TowerKind,
    tier: number,
    events: TickEvent[],
    branch?: TowerBranchId,
  ): void {
    if (e.dead || e.leaked) return;

    // Determine damage type from tower kind
    const damageType = this.getDamageType(towerKind);
    
    // Get elemental multiplier from centralized table
    const multipliers = ELEMENTAL_MULTIPLIERS[e.kind] || {};
    let multiplier = multipliers[damageType] ?? 1;

    let finalAmount = amount;
    let isSteam = false;
    let isShatter = false;

    // Check for Elemental Combos
    const isWet = this.elapsed < e.slowUntilMs;
    const isFrozen = this.elapsed < e.frozenUntilMs;

    if (towerKind === 'fire' && (isWet || isFrozen)) {
      isSteam = true;
      finalAmount = amount * 1.5;
      e.slowUntilMs = 0;
      e.frozenUntilMs = 0;

      // AOE splash to neighboring enemies within 1.0 cell distance
      const splashTargets = this.enemies.filter(
        (other) => !other.dead && !other.leaked && other.id !== e.id && Math.hypot(other.x - e.x, other.y - e.y) <= 1.0
      );
      for (const target of splashTargets) {
        const otherType = this.getDamageType('fire');
        const otherMults = ELEMENTAL_MULTIPLIERS[target.kind] || {};
        const otherMult = otherMults[otherType] ?? 1;
        const splashDmg = amount * 1.5 * otherMult;
        
        target.hp -= splashDmg;
        events.push({ type: 'hit', enemyId: target.id, damage: splashDmg, towerKind, tier, isSteamBlast: true });
        this.onHpChanged(target, events);
        if (target.hp <= 0) this.kill(target, events);
      }
    } else if (towerKind === 'slash' && isFrozen) {
      isShatter = true;
      finalAmount = amount * 3.0;
      e.frozenUntilMs = 0;
    }

    // Apply main damage
    const appliedDmg = finalAmount * multiplier;
    if (damageType === 'physical' && e.shield !== undefined && e.shield > 0) {
      const shieldDamage = Math.min(e.shield, finalAmount);
      e.shield -= shieldDamage;
      const remainingDamage = finalAmount - shieldDamage;
      if (remainingDamage > 0) {
        e.hp -= remainingDamage * multiplier;
      }
    } else {
      e.hp -= appliedDmg;
    }

    // Water specialization (tier 3): periodic freeze. Frostbite branch
    // freezes twice as often, trading damage for Slash Shatter setup.
    if (towerKind === 'water' && tier === 3) {
      const freezeInterval = branch === 'b' ? 2 : 4;
      const hits = (this.waterHits.get(e.id) || 0) + 1;
      this.waterHits.set(e.id, hits);
      if (hits % freezeInterval === 0) {
        e.frozenUntilMs = this.elapsed + 1500;
      }
    }

    events.push({
      type: 'hit',
      enemyId: e.id,
      damage: appliedDmg,
      towerKind,
      tier,
      isSteamBlast: isSteam,
      isShatter: isShatter,
    });

    this.onHpChanged(e, events);

    if (e.hp <= 0) this.kill(e, events);
  }

  /** Map tower kind to damage type for elemental affinity system */
  private getDamageType(kind: TowerKind): DamageType {
    switch (kind) {
      case 'slash': return 'physical';
      case 'fire': return 'fire';
      case 'water': return 'water';
      default: return 'physical';
    }
  }

  private onHpChanged(e: EnemyState, events: TickEvent[]): void {
    if (e.dead || e.leaked) return;

    // 1. Giant & Caveman enrage check (< 50% HP)
    const isGiantOrCaveman = e.kind === 'boss-giant' || e.kind === 'boss-caveman';
    if (isGiantOrCaveman && !e.enrageTriggered && e.hp < e.maxHp * 0.5) {
      e.enrageTriggered = true;
      for (const t of this.towers) {
        const dx = t.cell.col - e.x;
        const dy = t.cell.row - e.y;
        if (Math.hypot(dx, dy) <= 2) {
          t.disabledUntilMs = this.elapsed + 3000;
        }
      }
      events.push({ type: 'screen-shake' });
    }

    // 2. Viking spawn triggers (< 75% and < 35% HP)
    if (e.kind === 'boss-viking') {
      let triggers = this.vikingSpawnTriggers.get(e.id);
      if (!triggers) {
        triggers = { hp75: false, hp35: false };
        this.vikingSpawnTriggers.set(e.id, triggers);
      }

      const hpRatio = e.hp / e.maxHp;
      let shouldSpawn = false;

      if (hpRatio < 0.75 && !triggers.hp75) {
        triggers.hp75 = true;
        shouldSpawn = true;
      }
      if (hpRatio < 0.35 && !triggers.hp35) {
        triggers.hp35 = true;
        shouldSpawn = true;
      }

      if (shouldSpawn) {
        const gruntDef = this.enemyDefs['goblin-male'];
        for (let i = 0; i < 3; i++) {
          const grunt: EnemyState = {
            id: this.nextId++,
            kind: 'goblin-male',
            hp: gruntDef.hp,
            maxHp: gruntDef.hp,
            x: e.x,
            y: e.y,
            path: e.path.slice(),
            slowUntilMs: 0,
            slowFactor: 1,
            burnUntilMs: 0,
            burnDps: 0,
            dead: false,
            leaked: false,
            frozenUntilMs: 0,
            enrageTriggered: false,
            activeSpells: {
              meteorCooldownMs: this.meteorCooldownMs,
              reinforceCooldownMs: this.reinforceCooldownMs,
            },
          };
          this.enemies.push(grunt);
          this.enemyAbilityTimers.set(grunt.id, { healerRemainingMs: 3000, trapperRemainingMs: 8000 });
          events.push({ type: 'spawn', enemyId: grunt.id, kind: 'goblin-male' });
        }
      }
    }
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
      if (e.dead || e.leaked) {
        this.waterHits.delete(e.id);
        this.enemyAbilityTimers.delete(e.id);
        this.vikingSpawnTriggers.delete(e.id);
        this.enemies.splice(i, 1);
      }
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
