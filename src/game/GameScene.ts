// All gameplay presentation for one map. Owns an Engine instance, advances it
// with scaled frame time, and mirrors sim state (towers/enemies/projectiles)
// into Phaser display objects keyed by sim id.

import Phaser from 'phaser';
import type { Cell, EnemyKind, TargetPriority, TowerKind, TowerState } from '../core/types';
import { CELL_PX } from '../core/types';
import type { MapDef } from '../core/types';
import { MAPS } from '../config/maps';
import { TOWERS } from '../config/towers';
import { ENEMIES } from '../config/enemies';
import { Engine, type TickEvent } from '../sim/engine';
import { mulberry32 } from '../sim/rng';
import {
  GROUND_TILES,
  PROJECTILE_ANIM,
  SLASH_ANIM,
  enemyAnimKey,
  enemyFrameKey,
  groundKey,
  iconKey,
  propKey,
  vfxAnimKey,
  vfxFirstFrame,
  vfxFrameKey,
} from './assets';
import { bridge, type GameApi } from './bridge';
import { hud, type SelectionInfo } from './hud';

const ENGINE_SEED = 12345;
const PRIORITY_CYCLE: TargetPriority[] = ['first', 'last', 'strongest'];

const PLACEMENT_ERROR: Record<string, string> = {
  occupied: 'That spot is already taken',
  blocked: "Can't build on that terrain",
  'would-block-path': 'That would wall off the path!',
  'not-enough-gold': 'Not enough gold',
};

interface EnemyView {
  sprite: Phaser.GameObjects.Sprite;
  kind: EnemyKind;
  lastX: number;
  lastY: number;
  dir: string;
}

interface TowerView {
  container: Phaser.GameObjects.Container;
  base: Phaser.GameObjects.Graphics;
  pips: Phaser.GameObjects.Graphics;
  tier: number;
  kind: TowerKind;
  cell: Cell;
}

interface ProjectileView {
  sprite: Phaser.GameObjects.Sprite;
  fromX: number;
  fromY: number;
  startMs: number;
  arriveMs: number;
  targetId: number;
  lastTX: number;
  lastTY: number;
}

const cellCenter = (c: number): number => c * CELL_PX + CELL_PX / 2;

export class GameScene extends Phaser.Scene implements GameApi {
  private mapDef!: MapDef;
  private engine!: Engine;

  private speedMult = 1;
  private paused = false;
  private ended = false;

  private placingKind: TowerKind | null = null;
  private selectedId: number | null = null;

  private enemyViews = new Map<number, EnemyView>();
  private towerViews = new Map<number, TowerView>();
  private projectileViews = new Map<number, ProjectileView>();

  private pathGfx!: Phaser.GameObjects.Graphics;
  private rangeGfx!: Phaser.GameObjects.Graphics;
  private hpGfx!: Phaser.GameObjects.Graphics;
  private ghost!: Phaser.GameObjects.Container;
  private ghostBase!: Phaser.GameObjects.Graphics;
  private ghostIcon!: Phaser.GameObjects.Image;
  private ghostCell: Cell = { col: 0, row: 0 };

  constructor() {
    super('game');
  }

  init(data: { mapId?: string }): void {
    if (data.mapId) {
      const map = MAPS.find((m) => m.id === data.mapId);
      if (map) this.mapDef = map;
    }
    if (!this.mapDef) this.mapDef = MAPS[0];
  }

  create(): void {
    this.engine = new Engine(this.mapDef, TOWERS, ENEMIES, ENGINE_SEED);
    this.speedMult = 1;
    this.paused = false;
    this.ended = false;
    this.placingKind = null;
    this.selectedId = null;
    this.enemyViews = new Map();
    this.towerViews = new Map();
    this.projectileViews = new Map();

    this.drawTerrain();
    this.pathGfx = this.add.graphics().setDepth(2);
    this.rangeGfx = this.add.graphics().setDepth(8);
    this.drawProps();
    this.hpGfx = this.add.graphics().setDepth(40);
    this.createGhost();
    this.drawPathPreview();

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.onPointerMove(pointer));
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.onPointerDown(pointer));
    this.input.keyboard?.on('keydown-ESC', () => this.cancelBuild());

    hud.showGame({
      onBuild: (kind) => this.toggleBuildMode(kind),
      onCallWave: () => this.hookCallNextWave(),
      onToggleSpeed: () => {
        this.speedMult = this.speedMult === 1 ? 2 : 1;
        this.refreshHud();
      },
      onTogglePause: () => {
        this.paused = !this.paused;
        this.refreshHud();
      },
      onUpgrade: () => {
        if (this.selectedId !== null) this.hookUpgradeTower(this.selectedId);
      },
      onSell: () => {
        if (this.selectedId !== null) this.hookSellTower(this.selectedId);
      },
      onPriority: () => this.cyclePriority(),
      onRetry: () => {
        hud.hideResult();
        this.scene.restart();
      },
      onMenu: () => this.hookBackToMenu(),
    });
    this.time.addEvent({ delay: 100, loop: true, callback: () => this.refreshHud() });
    this.refreshHud();

    bridge.game = this;
    bridge.phase = 'playing';
  }

  override update(_time: number, delta: number): void {
    const dt = Math.min(delta, 100) * (this.paused ? 0 : this.speedMult);
    if (dt > 0 && !this.ended) {
      const events = this.engine.tick(dt);
      for (const ev of events) this.handleEvent(ev);
    }
    this.syncTowers();
    this.syncEnemies();
    this.syncProjectiles();
    this.drawHpBars();
    if (this.placingKind) this.updateGhost();
  }

  // ---------------------------------------------------------------- terrain

  private drawTerrain(): void {
    const map = this.mapDef;
    const rng = mulberry32(map.groundSeed);
    for (let row = 0; row < map.rows; row++) {
      for (let col = 0; col < map.cols; col++) {
        const tile = GROUND_TILES[Math.floor(rng() * GROUND_TILES.length)];
        this.add.image(cellCenter(col), cellCenter(row), groundKey(tile)).setDepth(0);
      }
    }
    const overlay = this.add.graphics().setDepth(1);
    // faint grid so buildable cells read clearly
    overlay.lineStyle(1, 0xffffff, 0.045);
    for (let col = 1; col < map.cols; col++) {
      overlay.lineBetween(col * CELL_PX, 0, col * CELL_PX, map.rows * CELL_PX);
    }
    for (let row = 1; row < map.rows; row++) {
      overlay.lineBetween(0, row * CELL_PX, map.cols * CELL_PX, row * CELL_PX);
    }
    // darker tint on unbuildable terrain
    overlay.fillStyle(0x05070c, 0.35);
    for (const cell of map.blocked) {
      overlay.fillRect(cell.col * CELL_PX, cell.row * CELL_PX, CELL_PX, CELL_PX);
    }
  }

  private drawProps(): void {
    for (const decor of this.mapDef.decor) {
      this.addProp(propKey(decor.key), decor.cell);
    }
    this.addProp(propKey('cave-entrance.png'), this.mapDef.spawn);
    this.addProp(propKey('house.png'), this.mapDef.outpost);
  }

  /** Props sit on the cell bottom, scaled to at most ~1.5 cells tall. */
  private addProp(key: string, cell: Cell): void {
    const img = this.add.image(cellCenter(cell.col), (cell.row + 1) * CELL_PX - 2, key);
    img.setOrigin(0.5, 1);
    const scale = Math.min(1, (CELL_PX * 1.5) / img.height, (CELL_PX * 1.3) / img.width);
    img.setScale(scale);
    img.setDepth(10 + img.y * 0.01);
  }

  private drawPathPreview(): void {
    this.pathGfx.clear();
    const path = this.engine.grid.pathFromSpawn();
    if (!path) return;
    this.pathGfx.fillStyle(0xd8e6f0, 0.22);
    for (const cell of path) {
      this.pathGfx.fillCircle(cellCenter(cell.col), cellCenter(cell.row), 4);
    }
  }

  // ------------------------------------------------------------ tick events

  private handleEvent(ev: TickEvent): void {
    switch (ev.type) {
      case 'spawn':
        this.createEnemyView(ev.enemyId, ev.kind);
        break;
      case 'shot':
        this.onShot(ev);
        break;
      case 'hit':
        this.onHit(ev);
        break;
      case 'death': {
        const view = this.enemyViews.get(ev.enemyId);
        if (view) {
          this.enemyViews.delete(ev.enemyId);
          this.playDeath(view);
        }
        break;
      }
      case 'leak': {
        const view = this.enemyViews.get(ev.enemyId);
        if (view) {
          this.enemyViews.delete(ev.enemyId);
          const sprite = view.sprite;
          this.tweens.add({
            targets: sprite,
            alpha: 0,
            duration: 220,
            onComplete: () => sprite.destroy(),
          });
        }
        break;
      }
      case 'wave-cleared':
        if (ev.bonus > 0) {
          this.floatText(
            cellCenter(this.mapDef.outpost.col),
            cellCenter(this.mapDef.outpost.row) - 40,
            `+${ev.bonus}g`,
          );
        }
        break;
      case 'victory':
        this.endGame('won');
        break;
      case 'defeat':
        this.endGame('lost');
        break;
    }
  }

  private onShot(ev: Extract<TickEvent, { type: 'shot' }>): void {
    const tower = this.engine.towers.find((t) => t.id === ev.towerId);
    if (!tower) return;
    if (ev.towerKind === 'slash') {
      const target = this.enemyViews.get(ev.targetId);
      if (target) {
        this.spawnVfx(SLASH_ANIM[tower.tier - 1], target.sprite.x, target.sprite.y, 0.8);
      }
      return;
    }
    if (ev.projectileId === undefined) return;
    const state = this.engine.projectiles.find((p) => p.id === ev.projectileId);
    if (!state) return;
    const fromX = cellCenter(tower.cell.col);
    const fromY = cellCenter(tower.cell.row);
    const targetView = this.enemyViews.get(ev.targetId);
    const animName = PROJECTILE_ANIM[ev.towerKind as 'fire' | 'water'][tower.tier - 1];
    const sprite = this.add.sprite(fromX, fromY, vfxFrameKey(animName, vfxFirstFrame(animName)));
    sprite.play(vfxAnimKey(animName));
    sprite.setScale(0.55);
    sprite.setDepth(28);
    this.projectileViews.set(ev.projectileId, {
      sprite,
      fromX,
      fromY,
      startMs: this.engine.elapsedMs,
      arriveMs: state.arrivesAtMs,
      targetId: ev.targetId,
      lastTX: targetView?.sprite.x ?? fromX,
      lastTY: targetView?.sprite.y ?? fromY,
    });
  }

  private onHit(ev: Extract<TickEvent, { type: 'hit' }>): void {
    const view = this.enemyViews.get(ev.enemyId);
    if (!view) return;
    if (ev.towerKind === 'fire') {
      this.spawnVfx('burn', view.sprite.x, view.sprite.y - 8, 0.6);
    } else if (ev.towerKind === 'water') {
      this.spawnVfx('splash', view.sprite.x, view.sprite.y + 6, 0.9);
    }
  }

  private spawnVfx(anim: string, x: number, y: number, scale: number): void {
    const sprite = this.add.sprite(x, y, vfxFrameKey(anim, vfxFirstFrame(anim)));
    sprite.setScale(scale);
    sprite.setDepth(30);
    sprite.setAngle(anim.startsWith('slash') ? Phaser.Math.Between(-40, 40) : 0);
    sprite.play(vfxAnimKey(anim));
    sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => sprite.destroy());
  }

  private floatText(x: number, y: number, message: string): void {
    const text = this.add.text(x, y, message, {
      fontFamily: 'Georgia, serif',
      fontSize: '18px',
      color: '#e3b855',
      stroke: '#101418',
      strokeThickness: 4,
    });
    text.setOrigin(0.5, 1).setDepth(45);
    this.tweens.add({
      targets: text,
      y: y - 34,
      alpha: 0,
      duration: 1100,
      ease: 'Cubic.easeOut',
      onComplete: () => text.destroy(),
    });
  }

  // ---------------------------------------------------------------- enemies

  private isBoss(kind: EnemyKind): boolean {
    return kind.startsWith('boss-');
  }

  private enemyScale(kind: EnemyKind): number {
    // goblins ≈ 0.9 cell from 96px sources, bosses ≈ 1.4 cells from 160px sources
    return this.isBoss(kind) ? (CELL_PX * 1.4) / 160 : (CELL_PX * 0.9) / 96;
  }

  private createEnemyView(id: number, kind: EnemyKind): void {
    const state = this.engine.enemies.find((e) => e.id === id);
    if (!state) return;
    const px = state.x * CELL_PX + CELL_PX / 2;
    const py = state.y * CELL_PX + CELL_PX / 2;
    const sprite = this.add.sprite(px, py, enemyFrameKey(kind, 'walk-right', 0));
    sprite.setScale(this.enemyScale(kind));
    sprite.play(enemyAnimKey(kind, 'walk-right'));
    sprite.setDepth(20 + py * 0.01);
    this.enemyViews.set(id, { sprite, kind, lastX: px, lastY: py, dir: 'right' });
  }

  private syncEnemies(): void {
    if (this.enemyViews.size === 0 && this.engine.enemies.length === 0) return;
    const alive = new Map<number, (typeof this.engine.enemies)[number]>();
    for (const e of this.engine.enemies) alive.set(e.id, e);

    for (const [id, view] of this.enemyViews) {
      const state = alive.get(id);
      if (!state) {
        // death/leak events normally handle removal; this is a safety net
        view.sprite.destroy();
        this.enemyViews.delete(id);
        continue;
      }
      const px = state.x * CELL_PX + CELL_PX / 2;
      const py = state.y * CELL_PX + CELL_PX / 2;
      const dx = px - view.lastX;
      const dy = py - view.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 0.4) {
        const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        if (dir !== view.dir) {
          view.dir = dir;
          view.sprite.play(enemyAnimKey(view.kind, `walk-${dir}`), true);
        }
      }
      view.lastX = px;
      view.lastY = py;
      view.sprite.setPosition(px, py);
      view.sprite.setDepth(20 + py * 0.01);
      this.applyStatusTint(view, state.burnUntilMs, state.slowUntilMs, state.slowFactor);
    }
  }

  private applyStatusTint(
    view: EnemyView,
    burnUntilMs: number,
    slowUntilMs: number,
    slowFactor: number,
  ): void {
    const now = this.engine.elapsedMs;
    const burning = burnUntilMs > now;
    const slowed = slowUntilMs > now && slowFactor < 1;
    if (burning && slowed) {
      view.sprite.setTint(this.time.now % 300 < 150 ? 0xff9a4d : 0x7fb8ff);
    } else if (burning) {
      view.sprite.setTint(this.time.now % 200 < 100 ? 0xff9a4d : 0xffc999);
    } else if (slowed) {
      view.sprite.setTint(0x7fb8ff);
    } else {
      view.sprite.clearTint();
    }
  }

  private playDeath(view: EnemyView): void {
    const sprite = view.sprite;
    sprite.clearTint();
    sprite.play(enemyAnimKey(view.kind, 'die'));
    sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
      this.tweens.add({ targets: sprite, alpha: 0, duration: 260, onComplete: () => sprite.destroy() });
    });
  }

  private drawHpBars(): void {
    this.hpGfx.clear();
    for (const [id, view] of this.enemyViews) {
      const state = this.engine.enemies.find((e) => e.id === id);
      if (!state) continue;
      const ratio = Phaser.Math.Clamp(state.hp / state.maxHp, 0, 1);
      const width = this.isBoss(view.kind) ? 46 : 30;
      const x = view.sprite.x - width / 2;
      const y = view.sprite.y - view.sprite.displayHeight / 2 - 8;
      this.hpGfx.fillStyle(0x10141b, 0.85);
      this.hpGfx.fillRect(x - 1, y - 1, width + 2, 5);
      const color = Phaser.Display.Color.HSVToRGB(ratio * 0.33, 0.8, 0.85) as Phaser.Display.Color;
      this.hpGfx.fillStyle(color.color, 1);
      this.hpGfx.fillRect(x, y, width * ratio, 3);
    }
  }

  // ------------------------------------------------------------- projectiles

  private syncProjectiles(): void {
    if (this.projectileViews.size === 0) return;
    const live = new Set(this.engine.projectiles.map((p) => p.id));
    const now = this.engine.elapsedMs;
    for (const [id, view] of this.projectileViews) {
      if (!live.has(id)) {
        view.sprite.destroy();
        this.projectileViews.delete(id);
        continue;
      }
      const target = this.enemyViews.get(view.targetId);
      if (target) {
        view.lastTX = target.sprite.x;
        view.lastTY = target.sprite.y;
      }
      const span = Math.max(1, view.arriveMs - view.startMs);
      const t = Phaser.Math.Clamp((now - view.startMs) / span, 0, 1);
      const x = view.fromX + (view.lastTX - view.fromX) * t;
      const y = view.fromY + (view.lastTY - view.fromY) * t;
      view.sprite.setPosition(x, y);
      // source art points left, so flip by PI to face the travel direction
      view.sprite.setRotation(Math.atan2(view.lastTY - view.fromY, view.lastTX - view.fromX) + Math.PI);
    }
  }

  // ------------------------------------------------------------------ towers

  private syncTowers(): void {
    const live = new Map<number, TowerState>();
    for (const t of this.engine.towers) live.set(t.id, t);
    let structureChanged = false;

    for (const [id, view] of this.towerViews) {
      const state = live.get(id);
      if (!state) {
        view.container.destroy();
        this.towerViews.delete(id);
        structureChanged = true;
        if (this.selectedId === id) this.clearSelection();
        continue;
      }
      if (state.tier !== view.tier) {
        view.tier = state.tier;
        this.drawTowerPips(view.pips, state.tier);
        if (this.selectedId === id) this.selectTower(state);
      }
    }
    for (const [id, state] of live) {
      if (!this.towerViews.has(id)) {
        this.createTowerView(state);
        structureChanged = true;
      }
    }
    if (structureChanged) this.drawPathPreview();
  }

  private createTowerView(state: TowerState): void {
    const x = cellCenter(state.cell.col);
    const y = cellCenter(state.cell.row);
    const base = this.add.graphics();
    this.drawTowerBase(base, state.kind, 1);
    const icon = this.add.image(0, -3, iconKey(state.kind));
    icon.setScale(34 / Math.max(icon.width, icon.height));
    const pips = this.add.graphics();
    this.drawTowerPips(pips, state.tier);
    const container = this.add.container(x, y, [base, icon, pips]);
    container.setDepth(12 + y * 0.01);
    this.towerViews.set(state.id, {
      container,
      base,
      pips,
      tier: state.tier,
      kind: state.kind,
      cell: { ...state.cell },
    });
  }

  private towerEdgeColor(kind: TowerKind): number {
    switch (kind) {
      case 'fire':
        return 0x9c5a30;
      case 'water':
        return 0x3f7fa0;
      case 'slash':
        return 0x8b8f98;
    }
  }

  private drawTowerBase(gfx: Phaser.GameObjects.Graphics, kind: TowerKind, alpha: number): void {
    gfx.clear();
    gfx.fillStyle(0x2c333f, alpha);
    gfx.fillRoundedRect(-24, -24, 48, 48, 9);
    gfx.fillStyle(0x3a4250, alpha);
    gfx.fillRoundedRect(-20, -20, 40, 40, 7);
    gfx.lineStyle(2, this.towerEdgeColor(kind), alpha);
    gfx.strokeRoundedRect(-24, -24, 48, 48, 9);
  }

  private drawTowerPips(gfx: Phaser.GameObjects.Graphics, tier: number): void {
    gfx.clear();
    gfx.fillStyle(0xe3b855, 1);
    for (let i = 0; i < tier; i++) {
      gfx.fillCircle((i - (tier - 1) / 2) * 9, 19, 2.6);
    }
  }

  // -------------------------------------------------------------- build mode

  private createGhost(): void {
    this.ghostBase = this.add.graphics();
    this.ghostIcon = this.add.image(0, -3, iconKey('fire')).setAlpha(0.85);
    this.ghost = this.add.container(0, 0, [this.ghostBase, this.ghostIcon]);
    this.ghost.setDepth(50);
    this.ghost.setVisible(false);
  }

  private toggleBuildMode(kind: TowerKind): void {
    if (this.placingKind === kind) {
      this.cancelBuild();
      return;
    }
    this.placingKind = kind;
    this.clearSelection();
    this.ghostIcon.setTexture(iconKey(kind));
    this.ghostIcon.setScale(34 / Math.max(this.ghostIcon.width, this.ghostIcon.height));
    this.ghost.setVisible(true);
    const pointer = this.input.activePointer;
    this.ghostCell = this.pointerCell(pointer);
    this.updateGhost();
    hud.setBuildActive(kind);
    this.input.setDefaultCursor('crosshair');
  }

  private cancelBuild(): void {
    this.placingKind = null;
    this.ghost.setVisible(false);
    this.rangeGfx.clear();
    hud.setBuildActive(null);
    this.input.setDefaultCursor('default');
  }

  private pointerCell(pointer: Phaser.Input.Pointer): Cell {
    return {
      col: Phaser.Math.Clamp(Math.floor(pointer.x / CELL_PX), 0, this.mapDef.cols - 1),
      row: Phaser.Math.Clamp(Math.floor(pointer.y / CELL_PX), 0, this.mapDef.rows - 1),
    };
  }

  private updateGhost(): void {
    if (!this.placingKind) return;
    const kind = this.placingKind;
    const cell = this.ghostCell;
    const cost = TOWERS[kind].tiers[0].cost;
    const valid = this.engine.grid.canPlace(cell).ok && this.engine.gold >= cost;
    this.ghost.setPosition(cellCenter(cell.col), cellCenter(cell.row));
    this.ghostBase.clear();
    this.ghostBase.fillStyle(valid ? 0x2e9e4f : 0xc0392b, 0.5);
    this.ghostBase.fillRoundedRect(-24, -24, 48, 48, 9);
    this.ghostBase.lineStyle(2, valid ? 0x59d97f : 0xe06552, 0.9);
    this.ghostBase.strokeRoundedRect(-24, -24, 48, 48, 9);
    this.rangeGfx.clear();
    this.drawRangeCircle(cell, TOWERS[kind].tiers[0].rangeCells, valid ? 0x59d97f : 0xe06552);
  }

  private drawRangeCircle(cell: Cell, rangeCells: number, color: number): void {
    const x = cellCenter(cell.col);
    const y = cellCenter(cell.row);
    this.rangeGfx.fillStyle(color, 0.07);
    this.rangeGfx.fillCircle(x, y, rangeCells * CELL_PX);
    this.rangeGfx.lineStyle(2, color, 0.55);
    this.rangeGfx.strokeCircle(x, y, rangeCells * CELL_PX);
  }

  private onPointerMove(pointer: Phaser.Input.Pointer): void {
    if (!this.placingKind) return;
    const cell = this.pointerCell(pointer);
    if (cell.col !== this.ghostCell.col || cell.row !== this.ghostCell.row) {
      this.ghostCell = cell;
      this.updateGhost();
    }
  }

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.ended) return;
    if (pointer.rightButtonDown()) {
      this.cancelBuild();
      return;
    }
    const cell = this.pointerCell(pointer);
    if (this.placingKind) {
      this.ghostCell = cell;
      const result = this.engine.placeTower(this.placingKind, cell);
      if (result.ok) {
        this.cancelBuild();
        this.syncTowers();
        this.refreshHud();
      } else {
        hud.toast(PLACEMENT_ERROR[result.reason ?? 'blocked'] ?? 'Cannot build there');
        this.updateGhost();
        this.tweens.add({ targets: this.ghost, scale: { from: 1.18, to: 1 }, duration: 140 });
      }
      return;
    }
    const tower = this.engine.towers.find((t) => t.cell.col === cell.col && t.cell.row === cell.row);
    if (tower) this.selectTower(tower);
    else this.clearSelection();
  }

  // --------------------------------------------------------------- selection

  private selectionInfo(tower: TowerState): SelectionInfo {
    const def = TOWERS[tower.kind];
    const upgradeCost = tower.tier === 3 ? null : def.tiers[tower.tier].cost;
    return {
      name: def.name,
      kind: tower.kind,
      tier: tower.tier,
      upgradeCost,
      affordable: upgradeCost !== null && this.engine.gold >= upgradeCost,
      refund: this.engine.economy.sellRefund(tower.invested),
      priority: tower.priority,
    };
  }

  private selectTower(tower: TowerState): void {
    this.selectedId = tower.id;
    this.rangeGfx.clear();
    this.drawRangeCircle(tower.cell, TOWERS[tower.kind].tiers[tower.tier - 1].rangeCells, 0x9fd6ff);
    hud.setSelection(this.selectionInfo(tower));
  }

  private clearSelection(): void {
    if (this.selectedId === null) return;
    this.selectedId = null;
    if (!this.placingKind) this.rangeGfx.clear();
    hud.setSelection(null);
  }

  private cyclePriority(): void {
    if (this.selectedId === null) return;
    const tower = this.engine.towers.find((t) => t.id === this.selectedId);
    if (!tower) return;
    const next =
      PRIORITY_CYCLE[(PRIORITY_CYCLE.indexOf(tower.priority) + 1) % PRIORITY_CYCLE.length];
    this.engine.setPriority(tower.id, next);
    hud.setSelection(this.selectionInfo(tower));
  }

  // --------------------------------------------------------------- game flow

  private endGame(result: 'won' | 'lost'): void {
    if (this.ended) return;
    this.ended = true;
    this.cancelBuild();
    bridge.phase = result;
    hud.showResult(
      result === 'won',
      this.mapDef.name,
      this.engine.currentWaveNumber,
      this.engine.totalWaves,
    );
  }

  private refreshHud(): void {
    if (bridge.game !== this) return;
    const preview = this.engine.nextWavePreview();
    hud.setStats({
      gold: this.engine.gold,
      lives: this.engine.lives,
      waveCurrent: this.engine.currentWaveNumber,
      waveTotal: this.engine.totalWaves,
      preview,
      speedLabel: `${this.speedMult}×`,
      paused: this.paused,
      canCallWave: preview !== null && !this.ended,
    });
    if (this.selectedId !== null) {
      const tower = this.engine.towers.find((t) => t.id === this.selectedId);
      if (tower) hud.setSelection(this.selectionInfo(tower));
    }
  }

  // ------------------------------------------------------------- hook (E2E)

  hookGold(): number {
    return this.engine.gold;
  }

  hookLives(): number {
    return this.engine.lives;
  }

  hookWave(): { current: number; total: number } {
    return { current: this.engine.currentWaveNumber, total: this.engine.totalWaves };
  }

  hookEnemies(): { kind: string; hp: number }[] {
    return this.engine.enemies.map((e) => ({ kind: e.kind, hp: e.hp }));
  }

  hookTowers(): { id: number; kind: string; tier: number; col: number; row: number }[] {
    return this.engine.towers.map((t) => ({
      id: t.id,
      kind: t.kind,
      tier: t.tier,
      col: t.cell.col,
      row: t.cell.row,
    }));
  }

  hookPlaceTower(kind: TowerKind, col: number, row: number): ReturnType<Engine['placeTower']> {
    const result = this.engine.placeTower(kind, { col, row });
    if (result.ok) {
      this.syncTowers();
      this.refreshHud();
    }
    return result;
  }

  hookUpgradeTower(id: number): boolean {
    const ok = this.engine.upgradeTower(id);
    if (ok) {
      this.syncTowers();
      this.refreshHud();
    }
    return ok;
  }

  hookSellTower(id: number): void {
    if (this.engine.sellTower(id) !== null) {
      this.syncTowers();
      this.refreshHud();
    }
  }

  hookCallNextWave(): void {
    this.engine.callNextWave();
    this.refreshHud();
  }

  hookSetSpeed(mult: number): void {
    this.speedMult = Math.max(0, mult);
    if (this.speedMult > 0) this.paused = false;
    this.refreshHud();
  }

  hookBackToMenu(): void {
    hud.hideResult();
    bridge.game = null;
    this.scene.start('menu');
  }
}
