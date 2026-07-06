// All gameplay presentation for one map. Owns an Engine instance, advances it
// with scaled frame time, and mirrors sim state (towers/enemies/projectiles)
// into Phaser display objects keyed by sim id.

import Phaser from 'phaser';
import type { Cell, EnemyKind, TargetPriority, TowerBranchId, TowerKind, TowerState, TowerTierStats } from '../core/types';
import { CELL_PX } from '../core/types';
import type { MapDef } from '../core/types';
import { MAPS } from '../config/maps';
import { TOWERS } from '../config/towers';
import { ENEMIES } from '../config/enemies';
import { Engine, type TickEvent } from '../sim/engine';
import { mulberry32 } from '../sim/rng';
import {
  GRASS_PLAIN,
  SWAMP_EDGE,
  SWAMP_PLAIN,
  PROJECTILE_ANIM,
  SLASH_ANIM,
  enemyAnimKey,
  enemyFrameKey,
  groundKey,
  propKey,
  vfxAnimKey,
  vfxFirstFrame,
  vfxFrameKey,
} from './assets';
import { bridge, type GameApi } from './bridge';
import { hud, type SelectionInfo } from './hud';
import { sfx, startAmbient, stopAmbient, unlockAudio } from './sfx';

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
  renderedHp?: number;
  aura?: Phaser.GameObjects.Arc;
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
  private placingSpell: 'meteor' | 'reinforce' | null = null;
  private selectedId: number | null = null;

  private enemyViews = new Map<number, EnemyView>();
  private towerViews = new Map<number, TowerView>();
  private projectileViews = new Map<number, ProjectileView>();
  private blockadeViews = new Map<number, { container: Phaser.GameObjects.Container; hpBar: Phaser.GameObjects.Graphics }>();
  private lavaPoolViews = new Map<number, { gfx: Phaser.GameObjects.Graphics; col: number; row: number }>();
  private disabledTowerNets = new Map<number, Phaser.GameObjects.Graphics>();
  private frozenIceBlocks = new Map<number, Phaser.GameObjects.Graphics>();

  private pathGfx!: Phaser.GameObjects.Graphics;
  private pathFlowGfx!: Phaser.GameObjects.Graphics;
  private pathPoints: Array<{ x: number; y: number }> = [];
  private rangeGfx!: Phaser.GameObjects.Graphics;
  private hpGfx!: Phaser.GameObjects.Graphics;
  private ghost!: Phaser.GameObjects.Container;
  private ghostBase!: Phaser.GameObjects.Graphics;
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
    this.placingSpell = null;
    this.selectedId = null;
    this.enemyViews = new Map();
    this.towerViews = new Map();
    this.projectileViews = new Map();
    this.blockadeViews = new Map();
    this.lavaPoolViews = new Map();
    this.disabledTowerNets = new Map();
    this.frozenIceBlocks = new Map();

    this.drawTerrain();
    this.pathGfx = this.add.graphics().setDepth(2);
    this.pathFlowGfx = this.add.graphics().setDepth(3);
    this.pathPoints = [];
    this.rangeGfx = this.add.graphics().setDepth(8);
    this.drawProps();
    this.hpGfx = this.add.graphics().setDepth(40);
    this.createGhost();
    this.drawPathPreview();
    startAmbient(this.mapDef.theme);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => stopAmbient());

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.onPointerMove(pointer));
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      unlockAudio();
      this.onPointerDown(pointer);
    });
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
      onChooseBranch: (branch) => {
        if (this.selectedId !== null) this.hookUpgradeTower(this.selectedId, branch);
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
      onSpell: (spell) => this.toggleSpellMode(spell),
    });
    this.time.addEvent({ delay: 100, loop: true, callback: () => this.refreshHud() });
    this.refreshHud();

    bridge.game = this;
    bridge.phase = 'playing';
  }

  override update(time: number, delta: number): void {
    this.drawPathFlow(time);
    const dt = Math.min(delta, 100) * (this.paused ? 0 : this.speedMult);
    if (dt > 0 && !this.ended) {
      const events = this.engine.tick(dt);
      for (const ev of events) this.handleEvent(ev);
    }
    this.syncTowers();
    this.syncEnemies();
    this.syncProjectiles();
    this.syncLavaPools();
    this.syncStatusEffects();
    this.drawHpBars();
    this.updateRangeCircle();
    this.updateTowerAnimations();
    if (this.placingKind) this.updateGhost();
  }

  // ---------------------------------------------------------------- terrain

  // Multiply-tint per theme so the three maps read as different places
  // despite sharing one tileset.
  private static readonly THEME_TINT: Record<string, number | undefined> = {
    swamp: undefined,
    rocky: 0xe6cf9a,
    cave: 0x92a0d8,
  };

  private drawTerrain(): void {
    const map = this.mapDef;
    const tint = GameScene.THEME_TINT[map.theme];
    const rng = mulberry32(map.groundSeed);
    const blocked = new Set(map.blocked.map((c) => `${c.col},${c.row}`));
    const swamp = (col: number, row: number): boolean => blocked.has(`${col},${row}`);
    const pick = (arr: string[]): string => arr[Math.floor(rng() * arr.length)];
    for (let row = 0; row < map.rows; row++) {
      for (let col = 0; col < map.cols; col++) {
        let tile: string;
        if (swamp(col, row)) {
          tile = pick(SWAMP_PLAIN);
        } else {
          // grass cell: pick the transition tile matching adjacent swamp
          const key =
            (swamp(col, row - 1) ? 'N' : '') +
            (swamp(col + 1, row) ? 'E' : '') +
            (swamp(col, row + 1) ? 'S' : '') +
            (swamp(col - 1, row) ? 'W' : '');
          if (key === '') {
            const dKey = swamp(col + 1, row - 1)
              ? 'dNE'
              : swamp(col - 1, row - 1)
                ? 'dNW'
                : swamp(col + 1, row + 1)
                  ? 'dSE'
                  : swamp(col - 1, row + 1)
                    ? 'dSW'
                    : '';
            tile = dKey ? SWAMP_EDGE[dKey] : pick(GRASS_PLAIN);
          } else {
            // unsupported combos (e.g. swamp on opposite sides) fall back to plain
            tile = SWAMP_EDGE[key] ?? pick(GRASS_PLAIN);
          }
        }
        const img = this.add.image(cellCenter(col), cellCenter(row), groundKey(tile)).setDepth(0);
        if (tint !== undefined) img.setTint(tint);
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
    this.pathPoints = path ? path.map((c) => ({ x: cellCenter(c.col), y: cellCenter(c.row) })) : [];
    if (this.pathPoints.length < 2) return;
    // worn dirt road: dark outline, lighter trodden center
    const strokes: Array<[number, number, number]> = [
      [30, 0x241a10, 0.5],
      [22, 0x6b5233, 0.45],
      [12, 0x8f7146, 0.4],
    ];
    for (const [width, color, alpha] of strokes) {
      this.pathGfx.lineStyle(width, color, alpha);
      this.pathGfx.beginPath();
      this.pathGfx.moveTo(this.pathPoints[0].x, this.pathPoints[0].y);
      for (const p of this.pathPoints.slice(1)) this.pathGfx.lineTo(p.x, p.y);
      this.pathGfx.strokePath();
    }
  }

  /** Animated dashes flowing toward the outpost so the threat direction reads instantly. */
  private drawPathFlow(time: number): void {
    this.pathFlowGfx.clear();
    const pts = this.pathPoints;
    if (pts.length < 2) return;
    const period = 46;
    const dash = 10;
    let travelled = (time * 0.045) % period;
    this.pathFlowGfx.lineStyle(4, 0xf5deb0, 0.5);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const ux = (b.x - a.x) / segLen;
      const uy = (b.y - a.y) / segLen;
      let d = ((travelled % period) + period) % period;
      for (; d < segLen; d += period) {
        const end = Math.min(d + dash, segLen);
        if (end > Math.max(d, 0)) {
          const s = Math.max(d, 0);
          this.pathFlowGfx.lineBetween(a.x + ux * s, a.y + uy * s, a.x + ux * end, a.y + uy * end);
        }
      }
      travelled -= segLen;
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
          this.destroyEnemyView(view);
          const isBoss = this.isBoss(ev.kind);
          this.spawnDeathBurst(view.sprite.x, view.sprite.y, isBoss);
          if (ev.bounty > 0) this.floatText(view.sprite.x, view.sprite.y - 10, `+${ev.bounty}g`);
          if (isBoss) this.cameras.main.shake(220, 0.01);
          this.playDeath(view);
          sfx.enemyDeath(isBoss);
        }
        break;
      }
      case 'leak': {
        const view = this.enemyViews.get(ev.enemyId);
        if (view) {
          this.enemyViews.delete(ev.enemyId);
          this.destroyEnemyView(view);
          const sprite = view.sprite;
          this.tweens.add({
            targets: sprite,
            alpha: 0,
            duration: 220,
            onComplete: () => sprite.destroy(),
          });
        }
        sfx.enemyLeak();
        break;
      }
      case 'wave-cleared':
        if (ev.bonus > 0) {
          this.floatText(
            cellCenter(this.mapDef.outpost.col),
            cellCenter(this.mapDef.outpost.row) - 40,
            `+${ev.bonus}g`,
          );
          sfx.goldChime();
        }
        break;
      case 'victory':
        stopAmbient();
        sfx.victory();
        this.endGame('won');
        break;
      case 'defeat':
        stopAmbient();
        sfx.defeat();
        this.endGame('lost');
        break;
      case 'meteor':
        this.spawnMeteorVfx(ev.col, ev.row);
        sfx.meteorBoom();
        break;
      case 'screen-shake':
        this.cameras.main.shake(150, 0.007);
        break;
      case 'blockade-spawn':
        this.spawnBlockadeView(ev.id, ev.col, ev.row);
        break;
      case 'blockade-hit':
        this.updateBlockadeHp(ev.id, ev.hp);
        break;
      case 'blockade-destroy':
        this.destroyBlockadeView(ev.id);
        break;
      case 'heal-pulse':
        this.spawnHealPulseVfx(ev.x, ev.y);
        break;
      case 'tower-disabled':
        this.spawnTowerDisabledVfx(ev.towerId);
        break;
    }
  }

  private onShot(ev: Extract<TickEvent, { type: 'shot' }>): void {
    const tower = this.engine.towers.find((t) => t.id === ev.towerId);
    if (!tower) return;

    const view = this.towerViews.get(ev.towerId);
    if (view) {
      // Trigger squish-and-bounce spring recoil on shot
      this.tweens.add({
        targets: view.container,
        scaleY: 0.85,
        scaleX: 1.06,
        y: cellCenter(tower.cell.row) + 3,
        duration: 80,
        yoyo: true,
        ease: 'Back.easeOut',
        onComplete: () => {
          view.container.setScale(1);
          view.container.y = cellCenter(tower.cell.row);
        }
      });
    }

    if (ev.towerKind === 'slash') {
      const target = this.enemyViews.get(ev.targetId);
      if (target) {
        this.spawnVfx(SLASH_ANIM[tower.tier - 1], target.sprite.x, target.sprite.y, 0.8);
        this.drawSlashBeam(cellCenter(tower.cell.col), cellCenter(tower.cell.row), target.sprite.x, target.sprite.y, tower.tier);
        sfx.slashHit();
      }
      return;
    }
    if (ev.towerKind === 'fire') sfx.fireShot();
    else if (ev.towerKind === 'water') sfx.waterShot();
    this.spawnMuzzleFlash(cellCenter(tower.cell.col), cellCenter(tower.cell.row) - 14, ev.towerKind);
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

  private spawnMuzzleFlash(x: number, y: number, kind: TowerKind): void {
    const color = kind === 'fire' ? 0xffb347 : kind === 'water' ? 0x8fd6ff : 0xffffff;
    const flash = this.add.circle(x, y, 10, color, 0.85).setDepth(27);
    this.tweens.add({
      targets: flash,
      scale: 1.8,
      alpha: 0,
      duration: 140,
      ease: 'Cubic.easeOut',
      onComplete: () => flash.destroy(),
    });
  }

  private drawSlashBeam(fx: number, fy: number, tx: number, ty: number, tier: number): void {
    const beam = this.add.graphics().setDepth(25);
    const color = tier === 1 ? 0x8b8f98 : tier === 2 ? 0xffb300 : 0xffea00;
    const width = tier === 1 ? 3 : tier === 2 ? 6 : 10;

    // Draw glowing outer line
    beam.lineStyle(width * 2, color, 0.35);
    beam.lineBetween(fx, fy, tx, ty);

    // Draw core bright white line
    beam.lineStyle(width / 2, 0xffffff, 0.95);
    beam.lineBetween(fx, fy, tx, ty);

    // Fade and destroy
    this.tweens.add({
      targets: beam,
      alpha: 0,
      duration: 160,
      onComplete: () => beam.destroy()
    });
  }

  private onHit(ev: Extract<TickEvent, { type: 'hit' }>): void {
    const view = this.enemyViews.get(ev.enemyId);
    if (!view) return;

    // Flash enemy red on damage
    if (view.sprite.active) {
      view.sprite.setTint(0xff3333);
      this.time.delayedCall(70, () => {
        if (view.sprite.active) view.sprite.clearTint();
      });
    }

    if (ev.isSteamBlast) {
      this.spawnDamageText(view.sprite.x, view.sprite.y - 12, "STEAM BLAST!", "#e040fb", true);
      this.spawnSplashParticles(view.sprite.x, view.sprite.y - 12, 0xe040fb, 12);
      this.spawnVfx('burn', view.sprite.x, view.sprite.y - 8, 0.9);
      sfx.steamBlast();
    } else if (ev.isShatter) {
      this.spawnDamageText(view.sprite.x, view.sprite.y - 12, "SHATTER!", "#ffeb3b", true);
      this.spawnSplashParticles(view.sprite.x, view.sprite.y - 12, 0xffeb3b, 14);
      this.spawnVfx('slash-3', view.sprite.x, view.sprite.y, 1.2);
      sfx.shatter();
    } else {
      let dmgColor = '#e0e0e0';
      let isCrit = false;
      if (ev.towerKind === 'fire') {
        dmgColor = '#ff3d00';
        this.spawnSplashParticles(view.sprite.x, view.sprite.y - 8, 0xff5500, 6);
      } else if (ev.towerKind === 'water') {
        dmgColor = '#00e5ff';
        this.spawnSplashParticles(view.sprite.x, view.sprite.y + 6, 0x00b4d8, 6);
      } else if (ev.towerKind === 'slash') {
        isCrit = ev.damage >= 35;
        dmgColor = isCrit ? '#ffca28' : '#e0e0e0';
        this.spawnSplashParticles(view.sprite.x, view.sprite.y, isCrit ? 0xffca28 : 0x8b8f98, 5);
      }

      const txt = isCrit ? `-${Math.round(ev.damage)} CRIT!` : `-${Math.round(ev.damage)}`;
      this.spawnDamageText(view.sprite.x, view.sprite.y - 10, txt, dmgColor, isCrit);
    }

    if (ev.towerKind === 'fire') {
      this.spawnVfx('burn', view.sprite.x, view.sprite.y - 8, 0.6);
      sfx.enemyHit('fire');
    } else if (ev.towerKind === 'water') {
      this.spawnVfx('splash', view.sprite.x, view.sprite.y + 6, 0.9);
      sfx.enemyHit('water');
    }
  }

  private spawnDamageText(x: number, y: number, text: string, color: string, isBig = false): void {
    const textObj = this.add.text(x, y, text, {
      font: isBig ? 'bold 15px Courier New' : 'bold 11px Courier New',
      color: color,
      stroke: '#000000',
      strokeThickness: 3,
    });
    textObj.setOrigin(0.5);
    textObj.setDepth(48);

    this.tweens.add({
      targets: textObj,
      y: y - 35,
      alpha: 0,
      scaleX: isBig ? 1.3 : 1.1,
      scaleY: isBig ? 1.3 : 1.1,
      duration: isBig ? 950 : 700,
      ease: 'Cubic.easeOut',
      onComplete: () => textObj.destroy(),
    });
  }

  private spawnSplashParticles(x: number, y: number, color: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const radius = Phaser.Math.Between(2, 5);
      const particle = this.add.circle(x, y, radius, color, 0.85).setDepth(29);
      
      const angle = Phaser.Math.FloatBetween(0, Math.PI * 2);
      const speed = Phaser.Math.FloatBetween(35, 80);
      const dx = Math.cos(angle) * speed;
      const dy = Math.sin(angle) * speed;
      
      this.tweens.add({
        targets: particle,
        x: x + dx,
        y: y + dy,
        alpha: 0,
        scaleX: 0.2,
        scaleY: 0.2,
        duration: Phaser.Math.Between(250, 450),
        onComplete: () => particle.destroy()
      });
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

  private getSpecialBaseScale(kind: EnemyKind): number {
    switch (kind) {
      case 'flying-goblin': return (CELL_PX * 1.35) / 1024;
      case 'goblin-shaman': return (CELL_PX * 1.0) / 1024;
      case 'armored-crusader': return (CELL_PX * 1.1) / 1024;
      case 'goblin-trapper': return (CELL_PX * 0.95) / 1024;
      default: return 1.0;
    }
  }

  private createEnemyView(id: number, kind: EnemyKind): void {
    const state = this.engine.enemies.find((e) => e.id === id);
    if (!state) return;
    const px = state.x * CELL_PX + CELL_PX / 2;
    const py = state.y * CELL_PX + CELL_PX / 2;
    
    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];
    const isSpecial = specialKinds.includes(kind);
    const texture = isSpecial ? kind : enemyFrameKey(kind, 'walk-right', 0);
    const sprite = this.add.sprite(px, py, texture);
    
    if (isSpecial) {
      sprite.setScale(this.getSpecialBaseScale(kind));
    } else {
      sprite.setScale(this.enemyScale(kind));
      sprite.play(enemyAnimKey(kind, 'walk-right'));
    }
    
    sprite.setDepth(20 + py * 0.01);
    let aura: Phaser.GameObjects.Arc | undefined;
    if (this.isBoss(kind)) {
      aura = this.add.circle(px, py + 10, CELL_PX * 0.62, 0xff2d1a, 0.16).setDepth(19);
      this.tweens.add({ targets: aura, scale: { from: 0.85, to: 1.08 }, duration: 650, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.spawnBossTelegraph(px, py);
    }
    this.enemyViews.set(id, { sprite, kind, lastX: px, lastY: py, dir: 'right', renderedHp: state.hp, aura });
  }

  /** Announces a boss spawn so it reads as a distinct threat, not just a big goblin. */
  private spawnBossTelegraph(x: number, y: number): void {
    this.cameras.main.flash(220, 120, 0, 0);
    this.cameras.main.shake(200, 0.006);
    const labelX = Phaser.Math.Clamp(x, 90, this.mapDef.cols * CELL_PX - 90);
    const label = this.add.text(labelX, y - 46, 'BOSS INCOMING', {
      fontFamily: 'Georgia, serif',
      fontSize: '15px',
      fontStyle: 'bold',
      color: '#ff4d3d',
      stroke: '#150404',
      strokeThickness: 4,
    });
    label.setOrigin(0.5, 1).setDepth(46).setScale(0.6).setAlpha(0);
    this.tweens.add({
      targets: label,
      scale: 1,
      alpha: 1,
      y: y - 60,
      duration: 260,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.tweens.add({ targets: label, alpha: 0, delay: 700, duration: 400, onComplete: () => label.destroy() });
      },
    });
  }

  private destroyEnemyView(view: EnemyView): void {
    view.aura?.destroy();
  }

  private syncEnemies(): void {
    if (this.enemyViews.size === 0 && this.engine.enemies.length === 0) return;
    const alive = new Map<number, (typeof this.engine.enemies)[number]>();
    for (const e of this.engine.enemies) alive.set(e.id, e);

    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];

    for (const [id, view] of this.enemyViews) {
      const state = alive.get(id);
      if (!state) {
        // death/leak events normally handle removal; this is a safety net
        this.destroyEnemyView(view);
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
          if (!specialKinds.includes(view.kind)) {
            view.sprite.play(enemyAnimKey(view.kind, `walk-${dir}`), true);
          }
        }
      }
      view.lastX = px;
      view.lastY = py;
      view.sprite.setPosition(px, py);
      view.sprite.setDepth(20 + py * 0.01);
      view.aura?.setPosition(px, py + 10);

      // Procedural Walk Wobble Animation
      const isMoving = Math.abs(dx) + Math.abs(dy) > 0.01;
      const isFrozen = state.frozenUntilMs > this.engine.elapsedMs;

      if (isMoving && !isFrozen) {
        const speed = ENEMIES[view.kind].speedCellsPerSec;
        const phase = this.time.now * 0.015 * speed;
        view.sprite.setAngle(Math.sin(phase) * 6); // rotational wobble

        const baseScaleY = specialKinds.includes(view.kind) ? this.getSpecialBaseScale(view.kind) : this.enemyScale(view.kind);
        const baseScaleX = baseScaleY;

        const scaleBounceY = baseScaleY * (1 + Math.sin(phase * 2) * 0.05);
        const scaleBounceX = baseScaleX * (1 - Math.sin(phase * 2) * 0.03);

        if (state.enrageTriggered) {
          view.sprite.setScale(scaleBounceX * 1.4, scaleBounceY * 1.4);
        } else {
          view.sprite.setScale(scaleBounceX, scaleBounceY);
        }
      } else {
        view.sprite.setAngle(0);
        const baseScale = specialKinds.includes(view.kind) ? this.getSpecialBaseScale(view.kind) : this.enemyScale(view.kind);
        if (state.enrageTriggered) {
          view.sprite.setScale(baseScale * 1.4);
        } else {
          view.sprite.setScale(baseScale);
        }
      }

      this.applyStatusTint(view, state);
    }
  }

  private applyStatusTint(view: EnemyView, state: (typeof this.engine.enemies)[number]): void {
    const now = this.engine.elapsedMs;
    const frozen = state.frozenUntilMs > now;
    const enraged = state.enrageTriggered;
    const burning = state.burnUntilMs > now;
    const slowed = state.slowUntilMs > now && state.slowFactor < 1;

    if (frozen) {
      view.sprite.setTint(0x80d8ff); // icy blue
    } else if (enraged) {
      view.sprite.setTint(this.time.now % 200 < 100 ? 0xff4d4d : 0xffffff); // flashing red
    } else if (burning && slowed) {
      view.sprite.setTint(this.time.now % 300 < 150 ? 0xff9a4d : 0x7fb8ff);
    } else if (burning) {
      view.sprite.setTint(this.time.now % 200 < 100 ? 0xff9a4d : 0xffc999);
    } else if (slowed) {
      view.sprite.setTint(0x7fb8ff);
    } else {
      view.sprite.clearTint();
    }
  }

  /** Quick radial debris burst on any kill; bigger and redder for bosses. */
  private spawnDeathBurst(x: number, y: number, isBoss: boolean): void {
    const count = isBoss ? 14 : 6;
    const colors = isBoss ? [0xff5a3d, 0xffb03d, 0x8a8a8a] : [0x8a8a6a, 0x5c4a3a, 0xb0b0b0];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Phaser.Math.FloatBetween(-0.3, 0.3);
      const dist = isBoss ? Phaser.Math.Between(30, 60) : Phaser.Math.Between(12, 28);
      const size = isBoss ? Phaser.Math.Between(4, 8) : Phaser.Math.Between(2, 4);
      const chip = this.add.circle(x, y, size, Phaser.Math.RND.pick(colors), 0.9).setDepth(32);
      this.tweens.add({
        targets: chip,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist - 6,
        alpha: 0,
        duration: isBoss ? 420 : 260,
        ease: 'Cubic.easeOut',
        onComplete: () => chip.destroy(),
      });
    }
  }

  private playDeath(view: EnemyView): void {
    const sprite = view.sprite;
    sprite.clearTint();
    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];
    if (specialKinds.includes(view.kind)) {
      this.tweens.add({
        targets: sprite,
        alpha: 0,
        scale: 0,
        duration: 350,
        onComplete: () => sprite.destroy()
      });
    } else {
      sprite.play(enemyAnimKey(view.kind, 'die'));
      sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
        this.tweens.add({ targets: sprite, alpha: 0, duration: 260, onComplete: () => sprite.destroy() });
      });
    }
  }

  private drawHpBars(): void {
    this.hpGfx.clear();
    for (const [id, view] of this.enemyViews) {
      const state = this.engine.enemies.find((e) => e.id === id);
      if (!state) continue;
      if (state.hp <= 0) continue;

      if (view.renderedHp === undefined) {
        view.renderedHp = state.hp;
      } else {
        view.renderedHp = Phaser.Math.Linear(view.renderedHp, state.hp, 0.15);
        if (Math.abs(view.renderedHp - state.hp) < 0.2) {
          view.renderedHp = state.hp;
        }
      }

      const ratio = Phaser.Math.Clamp(state.hp / state.maxHp, 0, 1);
      const lagRatio = Phaser.Math.Clamp(view.renderedHp / state.maxHp, 0, 1);
      const width = this.isBoss(view.kind) ? 46 : 30;
      const x = view.sprite.x - width / 2;
      const y = view.sprite.y - view.sprite.displayHeight / 2 - 8;

      this.hpGfx.fillStyle(0x10141b, 0.85);
      this.hpGfx.fillRect(x - 1, y - 1, width + 2, 5);

      if (lagRatio > ratio) {
        this.hpGfx.fillStyle(0xe74c3c, 1);
        this.hpGfx.fillRect(x + width * ratio, y, width * (lagRatio - ratio), 3);
      }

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
      
      const dist = Math.hypot(view.lastTX - view.fromX, view.lastTY - view.fromY);
      const maxArcHeight = Math.min(100, dist * 0.28);
      const arcY = y - Math.sin(t * Math.PI) * maxArcHeight;
      
      view.sprite.setPosition(x, arcY);
      
      const dx = view.lastTX - view.fromX;
      const dy = (view.lastTY - view.fromY) - Math.cos(t * Math.PI) * Math.PI * maxArcHeight;
      view.sprite.setRotation(Math.atan2(dy, dx) + Math.PI);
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
    this.drawTowerBase(base, state.kind, state.tier, 1);
    const pips = this.add.graphics();
    this.drawTowerPips(pips, state.tier);
    
    const container = this.add.container(x, y, [base, pips]);
    container.setDepth(15);

    this.towerViews.set(state.id, {
      container,
      base,
      pips,
      tier: state.tier,
      kind: state.kind,
      cell: state.cell,
    });
  }

  private drawTowerBase(gfx: Phaser.GameObjects.Graphics, kind: TowerKind, tier: number, alpha: number): void {
    gfx.clear();

    // 1. Shaded Platform Base (stone pedestal)
    let pedestalColor = 0x222831;
    let shaftColor = 0x393e46;
    let trimColor = 0x00adb5;

    if (kind === 'fire') {
      pedestalColor = 0x241712;
      shaftColor = 0x3d251d;
      trimColor = 0xff5500;
    } else if (kind === 'water') {
      pedestalColor = 0x0e1726;
      shaftColor = 0x1c2b42;
      trimColor = 0x00b4d8;
    } else if (kind === 'slash') {
      pedestalColor = 0x1d1f21;
      shaftColor = 0x2d3135;
      trimColor = 0xffca28;
    }

    // Draw base ring shadow
    gfx.fillStyle(0x0a0c10, 0.45 * alpha);
    gfx.fillEllipse(0, 16, 21 + (tier * 2), 8);

    gfx.lineStyle(1.5, 0x10141b, alpha);

    if (tier === 1) {
      // Tier 1 Base Platform
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-16, 8, 32, 10, 3);
      gfx.strokeRoundedRect(-16, 8, 32, 10, 3);

      // Tier 1 Shaft
      gfx.fillStyle(shaftColor, alpha);
      gfx.fillRect(-10, -10, 20, 18);
      gfx.strokeRect(-10, -10, 20, 18);

      // Tier 1 Battlement cap
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-13, -15, 26, 6, 2);
      gfx.strokeRoundedRect(-13, -15, 26, 6, 2);

      // 3 teeth
      gfx.fillRect(-13, -18, 4, 3);
      gfx.fillRect(-2, -18, 4, 3);
      gfx.fillRect(9, -18, 4, 3);
    } else if (tier === 2) {
      // Tier 2 Double Step Base
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-19, 12, 38, 6, 2);
      gfx.strokeRoundedRect(-19, 12, 38, 6, 2);
      gfx.fillRoundedRect(-16, 6, 32, 6, 2);
      gfx.strokeRoundedRect(-16, 6, 32, 6, 2);

      // Tier 2 Shaft (wider)
      gfx.fillStyle(shaftColor, alpha);
      gfx.fillRect(-12, -10, 24, 16);
      gfx.strokeRect(-12, -10, 24, 16);

      // Side trim lines
      gfx.fillStyle(trimColor, 0.65 * alpha);
      gfx.fillRect(-12, -10, 2.5, 16);
      gfx.fillRect(9.5, -10, 2.5, 16);

      // Tier 2 Battlement cap
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-15, -15, 30, 6, 2);
      gfx.strokeRoundedRect(-15, -15, 30, 6, 2);

      // 4 teeth
      gfx.fillRect(-15, -18, 4, 3);
      gfx.fillRect(-6, -18, 4, 3);
      gfx.fillRect(3, -18, 4, 3);
      gfx.fillRect(11, -18, 4, 3);
    } else {
      // Tier 3 Triple Step foundation
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-22, 12, 44, 6, 2);
      gfx.strokeRoundedRect(-22, 12, 44, 6, 2);
      gfx.fillRoundedRect(-18, 6, 36, 6, 2);
      gfx.strokeRoundedRect(-18, 6, 36, 6, 2);
      gfx.fillRoundedRect(-15, 2, 30, 4, 2);
      gfx.strokeRoundedRect(-15, 2, 30, 4, 2);

      // Tier 3 Shaft (thickest)
      gfx.fillStyle(shaftColor, alpha);
      gfx.fillRect(-14, -10, 28, 12);
      gfx.strokeRect(-14, -10, 28, 12);

      // Side trim columns
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRect(-14, -10, 3, 12);
      gfx.fillRect(11, -10, 3, 12);
      gfx.strokeRect(-14, -10, 3, 12);
      gfx.strokeRect(11, -10, 3, 12);

      // Center glowing rune (horizontal & vertical lines)
      gfx.fillStyle(trimColor, 0.95 * alpha);
      gfx.fillRect(-1.5, -7, 3, 8);
      gfx.fillRect(-4, -4, 8, 2.5);

      // Tier 3 Battlement cap
      gfx.fillStyle(pedestalColor, alpha);
      gfx.fillRoundedRect(-17, -15, 34, 6, 2);
      gfx.strokeRoundedRect(-17, -15, 34, 6, 2);

      // 5 teeth
      gfx.fillRect(-17, -18, 4, 3);
      gfx.fillRect(-9, -18, 4, 3);
      gfx.fillRect(-1, -18, 3, 3);
      gfx.fillRect(6, -18, 4, 3);
      gfx.fillRect(13, -18, 4, 3);
    }

    // 2. Floating magical crystal topper
    // Dynamic seed offsets per kind to prevent uniform bobbing
    const offset = kind === 'fire' ? 0 : kind === 'water' ? 2 : 4;
    const bob = Math.sin((this.time.now / 180) + offset) * 1.6;
    const cy = -26 + bob; // crystal center Y

    const sizeMult = tier === 1 ? 1 : tier === 2 ? 1.25 : 1.5;

    // Glowing outer halo
    const glowAlpha = (0.24 + Math.sin((this.time.now / 100) + offset) * 0.08) * alpha;
    gfx.fillStyle(trimColor, glowAlpha);
    gfx.fillCircle(0, cy, 14 * sizeMult);

    // Draw Tier rings
    if (tier >= 2) {
      gfx.lineStyle(1.5, trimColor, 0.5 * alpha);
      gfx.strokeCircle(0, cy, 10 * sizeMult);
    }
    if (tier === 3) {
      gfx.lineStyle(1, 0xffffff, 0.35 * alpha);
      gfx.strokeEllipse(0, cy, 14 * sizeMult, 5 * sizeMult);

      // Orbiting particles (sparks)
      const angle = this.time.now * 0.005 + offset;
      const ox = Math.cos(angle) * 14 * sizeMult;
      const oy = Math.sin(angle) * 4 * sizeMult;
      gfx.fillStyle(0xffffff, alpha);
      gfx.fillCircle(ox, cy + oy, 1.8);
      gfx.fillCircle(-ox, cy - oy, 1.8);
    }

    // Inner core crystal
    let coreColor = 0xffffff;
    if (kind === 'fire') coreColor = 0xffe082;
    else if (kind === 'water') coreColor = 0xe0f7fa;
    else if (kind === 'slash') coreColor = 0xfff9c4;

    // Base crystal shape (diamond polygon)
    gfx.fillStyle(trimColor, alpha);
    gfx.beginPath();
    gfx.moveTo(0, cy - 7 * sizeMult);
    gfx.lineTo(5 * sizeMult, cy);
    gfx.lineTo(0, cy + 7 * sizeMult);
    gfx.lineTo(-5 * sizeMult, cy);
    gfx.closePath();
    gfx.fill();

    // Inner bright core
    gfx.fillStyle(coreColor, alpha);
    gfx.beginPath();
    gfx.moveTo(0, cy - 4 * sizeMult);
    gfx.lineTo(2.5 * sizeMult, cy);
    gfx.lineTo(0, cy + 4 * sizeMult);
    gfx.lineTo(-2.5 * sizeMult, cy);
    gfx.closePath();
    gfx.fill();
  }

  private updateTowerAnimations(): void {
    for (const [id, view] of this.towerViews) {
      const state = this.engine.towers.find((t) => t.id === id);
      if (state) {
        this.drawTowerBase(view.base, state.kind, state.tier, 1);
      }
    }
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
    this.ghost = this.add.container(0, 0, [this.ghostBase]);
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

  private toggleSpellMode(spell: 'meteor' | 'reinforce' | null): void {
    if (!spell) {
      this.cancelSpell();
      return;
    }
    const isMeteor = spell === 'meteor';
    const cd = isMeteor ? this.engine.meteorCooldown : this.engine.reinforceCooldown;
    if (cd > 0) {
      hud.toast('Spell is on cooldown!');
      return;
    }

    this.placingSpell = spell;
    this.cancelBuild();
    this.clearSelection();
    hud.setSpellActive(spell);
    this.input.setDefaultCursor('crosshair');
  }

  private cancelSpell(): void {
    this.placingSpell = null;
    hud.setSpellActive(null);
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
    this.ghostBase.fillStyle(valid ? 0x2e9e4f : 0xc0392b, 0.4);
    this.ghostBase.fillRoundedRect(-24, -24, 48, 48, 9);
    this.ghostBase.lineStyle(2, valid ? 0x59d97f : 0xe06552, 0.85);
    this.ghostBase.strokeRoundedRect(-24, -24, 48, 48, 9);
    
    // Draw the ghost tower base representation (Tier 1, alpha 0.7)
    this.drawTowerBase(this.ghostBase, kind, 1, 0.7);
  }

  private updateRangeCircle(): void {
    this.rangeGfx.clear();
    const pulse = 0.4 + Math.sin(this.time.now / 180) * 0.12;

    if (this.placingKind) {
      const kind = this.placingKind;
      const cell = this.ghostCell;
      const cost = TOWERS[kind].tiers[0].cost;
      const valid = this.engine.grid.canPlace(cell).ok && this.engine.gold >= cost;
      const color = valid ? 0x59d97f : 0xe06552;
      this.drawRangeCircle(cell, TOWERS[kind].tiers[0].rangeCells, color, pulse);
    } else if (this.selectedId !== null) {
      const tower = this.engine.towers.find((t) => t.id === this.selectedId);
      if (tower) {
        this.drawRangeCircle(tower.cell, this.towerTierStats(tower).rangeCells, 0x9fd6ff, pulse);
      }
    }
  }

  /** Tier-3 stats honor the tower's chosen branch; branch 'a' == tiers[2]. */
  private towerTierStats(tower: TowerState): TowerTierStats {
    const def = TOWERS[tower.kind];
    if (tower.tier === 3 && tower.branch && def.branches) return def.branches[tower.branch].stats;
    return def.tiers[tower.tier - 1];
  }

  private drawRangeCircle(cell: Cell, rangeCells: number, color: number, strokeAlpha: number): void {
    const x = cellCenter(cell.col);
    const y = cellCenter(cell.row);
    this.rangeGfx.fillStyle(color, 0.05);
    this.rangeGfx.fillCircle(x, y, rangeCells * CELL_PX);
    this.rangeGfx.lineStyle(2.5, color, strokeAlpha);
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
      this.cancelSpell();
      return;
    }
    const cell = this.pointerCell(pointer);
    if (this.placingSpell) {
      const isMeteor = this.placingSpell === 'meteor';
      if (isMeteor) {
        this.hookCastMeteor(cell.col, cell.row);
      } else {
        const pathCells = this.engine.grid.pathFromSpawn();
        const onPath = pathCells ? pathCells.some((c) => c.col === cell.col && c.row === cell.row) : false;
        if (!onPath) {
          hud.toast('Must place reinforcements on the path!');
          return;
        }
        this.hookCastReinforce(cell.col, cell.row);
      }
      this.cancelSpell();
      return;
    }
    if (this.placingKind) {
      this.ghostCell = cell;
      const result = this.engine.placeTower(this.placingKind, cell);
      if (result.ok) {
        this.cancelBuild();
        this.syncTowers();
        this.refreshHud();
        sfx.towerBuild();
      } else {
        hud.toast(PLACEMENT_ERROR[result.reason ?? 'blocked'] ?? 'Cannot build there');
        this.updateGhost();
        this.tweens.add({ targets: this.ghost, scale: { from: 1.18, to: 1 }, duration: 140 });
        sfx.denied();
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
    const pendingBranchChoice = tower.tier === 2 && def.branches;
    const upgradeCost = tower.tier === 3 || pendingBranchChoice ? null : def.tiers[tower.tier].cost;
    const gold = this.engine.gold;
    return {
      name: def.name,
      kind: tower.kind,
      tier: tower.tier,
      upgradeCost,
      affordable: upgradeCost !== null && gold >= upgradeCost,
      refund: this.engine.economy.sellRefund(tower.invested),
      priority: tower.priority,
      branchName: tower.tier === 3 && tower.branch ? def.branches?.[tower.branch].name : undefined,
      branchChoice: pendingBranchChoice
        ? {
            a: { name: def.branches!.a.name, description: def.branches!.a.description, cost: def.branches!.a.stats.cost, affordable: gold >= def.branches!.a.stats.cost },
            b: { name: def.branches!.b.name, description: def.branches!.b.description, cost: def.branches!.b.stats.cost, affordable: gold >= def.branches!.b.stats.cost },
          }
        : undefined,
    };
  }

  private selectTower(tower: TowerState): void {
    this.selectedId = tower.id;
    hud.setSelection(this.selectionInfo(tower));
  }

  private clearSelection(): void {
    if (this.selectedId === null) return;
    this.selectedId = null;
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
    hud.setSpellCooldowns(this.engine.meteorCooldown, this.engine.reinforceCooldown);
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

  hookUpgradeTower(id: number, branch?: TowerBranchId): boolean {
    const ok = this.engine.upgradeTower(id, branch);
    if (ok) {
      this.syncTowers();
      this.refreshHud();
      sfx.towerUpgrade();
    } else {
      sfx.denied();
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
    const preview = this.engine.nextWavePreview();
    const hasBoss = preview?.some((k) => this.isBoss(k)) ?? false;
    const waveNumber = this.engine.currentWaveNumber + 1;
    this.engine.callNextWave();
    this.refreshHud();
    sfx.waveStart(hasBoss);
    hud.waveBanner(waveNumber, hasBoss);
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

  hookWaveActive(): boolean {
    return this.engine.waveActive;
  }

  hookCastMeteor(col: number, row: number): void {
    this.engine.castMeteor(col, row);
    this.refreshHud();
  }

  hookCastReinforce(col: number, row: number): void {
    this.engine.castReinforce(col, row);
    this.refreshHud();
  }

  private spawnMeteorVfx(col: number, row: number): void {
    const tx = cellCenter(col);
    const ty = cellCenter(row);

    const maskGfx = this.add.graphics();
    maskGfx.fillStyle(0xffffff);
    maskGfx.fillCircle(0, 0, 48);
    const mask = maskGfx.createGeometryMask();

    // Spawn falling meteor sprite (scaled down from high-res generated meteor image)
    const meteor = this.add.sprite(tx + 150, -100, 'meteor-projectile').setScale(0.24).setDepth(45);
    meteor.setMask(mask);
    
    this.tweens.add({
      targets: meteor,
      x: tx,
      y: ty,
      duration: 600,
      ease: 'Quad.easeIn',
      onUpdate: () => {
        // Align mask with the core meteor head in the generated image
        maskGfx.setPosition(meteor.x - 16, meteor.y + 16);

        // Spawn fiery particle trails
        if (Math.random() < 0.8) {
          const size = Phaser.Math.Between(6, 12);
          const color = Phaser.Math.RND.pick([0xff3d00, 0xff7c00, 0xffd100]);
          const px = meteor.x + Phaser.Math.Between(-12, 12);
          const py = meteor.y + Phaser.Math.Between(-12, 12);
          const trail = this.add.circle(px, py, size, color, 0.8);
          trail.setDepth(44);

          this.tweens.add({
            targets: trail,
            scale: 0.1,
            alpha: 0,
            x: px + 25, // trail particles move backwards along flight path
            y: py - 25,
            duration: 260,
            onComplete: () => trail.destroy()
          });
        }
      },
      onComplete: () => {
        meteor.destroy();
        maskGfx.destroy();
        
        // Large explosion ring/splash animation - use burn animation for meteor impact
        const sprite = this.add.sprite(tx, ty, vfxFrameKey('burn', vfxFirstFrame('burn')));
        sprite.setTint(0xff3d00);
        sprite.setScale(3.0);
        sprite.setDepth(46);
        sprite.play(vfxAnimKey('burn'));
        sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => sprite.destroy());

        // Screen shake
        this.cameras.main.shake(200, 0.008);

        // Spawn embers
        this.spawnMeteorImpactEmbers(tx, ty);
      }
    });
  }

  private spawnMeteorImpactEmbers(x: number, y: number): void {
    for (let i = 0; i < 15; i++) {
      const p = this.add.sprite(x, y, 'particle').setTint(0xff7043).setScale(Phaser.Math.FloatBetween(1.5, 3.5)).setDepth(47);
      const angle = Math.random() * Math.PI * 2;
      const speed = Phaser.Math.Between(100, 220);
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed;

      this.tweens.add({
        targets: p,
        x: x + vx * 0.5,
        y: y + vy * 0.5 - 50, // drift up
        scale: 0,
        alpha: 0,
        duration: 500 + Math.random() * 300,
        onComplete: () => p.destroy()
      });
    }
  }

  private spawnBlockadeView(id: number, col: number, row: number): void {
    const x = cellCenter(col);
    const y = cellCenter(row);

    const blockadeGfx = this.add.graphics();
    blockadeGfx.fillStyle(0x795548, 1); // brown wood color
    blockadeGfx.fillRect(-18, -12, 36, 24);
    blockadeGfx.lineStyle(3, 0x3e2723, 1); // dark border
    blockadeGfx.strokeRect(-18, -12, 36, 24);
    
    // cross iron brackets
    blockadeGfx.lineStyle(2, 0xb0bec5, 1);
    blockadeGfx.beginPath();
    blockadeGfx.moveTo(-18, -12);
    blockadeGfx.lineTo(18, 12);
    blockadeGfx.moveTo(18, -12);
    blockadeGfx.lineTo(-18, 12);
    blockadeGfx.strokePath();

    const hpBar = this.add.graphics();
    this.drawBlockadeHpBar(hpBar, 200, 200);

    const container = this.add.container(x, y, [blockadeGfx, hpBar]);
    container.setDepth(11 + y * 0.01);

    this.blockadeViews.set(id, { container, hpBar });
  }

  private drawBlockadeHpBar(graphics: Phaser.GameObjects.Graphics, hp: number, maxHp: number): void {
    graphics.clear();
    if (hp <= 0) return;
    const width = 30;
    const x = -width / 2;
    const y = -22;
    const ratio = Phaser.Math.Clamp(hp / maxHp, 0, 1);

    graphics.fillStyle(0x10141b, 0.85);
    graphics.fillRect(x - 1, y - 1, width + 2, 5);

    const color = Phaser.Display.Color.HSVToRGB(ratio * 0.33, 0.8, 0.85) as Phaser.Display.Color;
    graphics.fillStyle(color.color, 1);
    graphics.fillRect(x, y, width * ratio, 3);
  }

  private updateBlockadeHp(id: number, hp: number): void {
    const view = this.blockadeViews.get(id);
    if (view) {
      this.drawBlockadeHpBar(view.hpBar, hp, 200);
    }
  }

  private destroyBlockadeView(id: number): void {
    const view = this.blockadeViews.get(id);
    if (view) {
      const x = view.container.x;
      const y = view.container.y;

      // splinter burst
      for (let i = 0; i < 8; i++) {
        const p = this.add.sprite(x, y, 'particle').setTint(0x8d6e63).setScale(Phaser.Math.FloatBetween(1, 2.5)).setDepth(45);
        const angle = Math.random() * Math.PI * 2;
        const dist = Phaser.Math.Between(20, 50);
        this.tweens.add({
          targets: p,
          x: x + Math.cos(angle) * dist,
          y: y + Math.sin(angle) * dist + 15, // fall down
          scale: 0,
          alpha: 0,
          duration: 350,
          onComplete: () => p.destroy()
        });
      }

      view.container.destroy();
      this.blockadeViews.delete(id);
    }
  }

  private syncLavaPools(): void {
    const livePools = new Set(this.engine.lavaPools.map((p) => p.id));

    // Clean up expired pools
    for (const [id, view] of this.lavaPoolViews) {
      if (!livePools.has(id)) {
        view.gfx.destroy();
        this.lavaPoolViews.delete(id);
      }
    }

    // Add/update pools
    for (const pool of this.engine.lavaPools) {
      if (!this.lavaPoolViews.has(pool.id)) {
        const x = cellCenter(pool.col);
        const y = cellCenter(pool.row);

        const gfx = this.add.graphics();
        gfx.fillStyle(0xff3d00, 0.4);
        gfx.fillCircle(x, y, 20);
        gfx.lineStyle(2, 0xff7043, 0.8);
        gfx.strokeCircle(x, y, 20);
        gfx.setDepth(3); // ground overlay

        // pulse effect
        this.tweens.add({
          targets: gfx,
          alpha: 0.15,
          scaleX: 1.15,
          scaleY: 1.15,
          duration: 600,
          yoyo: true,
          repeat: -1
        });

        this.lavaPoolViews.set(pool.id, { gfx, col: pool.col, row: pool.row });
      }
    }
  }

  private syncStatusEffects(): void {
    const now = this.engine.elapsedMs;

    // 1. Ice block stuns on frozen enemies
    const aliveEnemies = new Set(this.engine.enemies.map((e) => e.id));
    for (const [id, gfx] of this.frozenIceBlocks) {
      if (!aliveEnemies.has(id)) {
        gfx.destroy();
        this.frozenIceBlocks.delete(id);
      }
    }

    for (const e of this.engine.enemies) {
      const isFrozen = e.frozenUntilMs > now;
      const view = this.enemyViews.get(e.id);
      if (view && isFrozen) {
        if (!this.frozenIceBlocks.has(e.id)) {
          const gfx = this.add.graphics();
          gfx.fillStyle(0x00e5ff, 0.35); // translucent ice blue
          gfx.fillRect(-14, -14, 28, 28);
          gfx.lineStyle(2, 0xffffff, 0.7); // frosty border
          gfx.strokeRect(-14, -14, 28, 28);
          gfx.setDepth(21 + view.sprite.y * 0.01);
          this.frozenIceBlocks.set(e.id, gfx);
        }
        const gfx = this.frozenIceBlocks.get(e.id);
        if (gfx) {
          gfx.setPosition(view.sprite.x, view.sprite.y);
        }
      } else {
        const gfx = this.frozenIceBlocks.get(e.id);
        if (gfx) {
          gfx.destroy();
          this.frozenIceBlocks.delete(e.id);
        }
      }
    }

    // 2. Trapper disabled nets on towers
    const aliveTowers = new Set(this.engine.towers.map((t) => t.id));
    for (const [id, gfx] of this.disabledTowerNets) {
      if (!aliveTowers.has(id)) {
        gfx.destroy();
        this.disabledTowerNets.delete(id);
      }
    }

    for (const t of this.engine.towers) {
      const isDisabled = t.disabledUntilMs > now;
      const view = this.towerViews.get(t.id);
      if (view && isDisabled) {
        if (!this.disabledTowerNets.has(t.id)) {
          const gfx = this.add.graphics();
          const tx = cellCenter(t.cell.col);
          const ty = cellCenter(t.cell.row);
          gfx.setPosition(tx, ty - 120);
          gfx.setAlpha(0);
          gfx.setDepth(21); // draw on top of towers and elements!

          // 1. Spiked Bear Trap clamping the base:
          gfx.lineStyle(3, 0x546e7a, 1); // steel color
          gfx.strokeEllipse(0, 12, 17, 5);

          // Small spikes on the jaws
          gfx.fillStyle(0x37474f, 1);
          gfx.beginPath();
          gfx.moveTo(-15, 12); gfx.lineTo(-12, 6); gfx.lineTo(-9, 12);
          gfx.moveTo(9, 12); gfx.lineTo(12, 6); gfx.lineTo(15, 12);
          gfx.closePath();
          gfx.fill();

          // 2. Heavy ropes wrapping the crystal zone:
          gfx.lineStyle(2.2, 0x8d6e63, 0.95); // brown rope
          gfx.beginPath();
          gfx.moveTo(-14, -10); gfx.lineTo(14, -32);
          gfx.moveTo(14, -10); gfx.lineTo(-14, -32);
          gfx.moveTo(-16, -20); gfx.lineTo(16, -20);
          gfx.closePath();
          gfx.stroke();

          // 3. Purple disabling ring aura
          gfx.lineStyle(2, 0xe040fb, 0.85);
          gfx.strokeCircle(0, -26, 13);

          // Slam down bounce tween
          this.tweens.add({
            targets: gfx,
            y: ty,
            alpha: 1,
            duration: 350,
            ease: 'Bounce.easeOut'
          });

          this.disabledTowerNets.set(t.id, gfx);
        }
      } else {
        const gfx = this.disabledTowerNets.get(t.id);
        if (gfx) {
          gfx.destroy();
          this.disabledTowerNets.delete(t.id);
        }
      }
    }
  }

  private spawnHealPulseVfx(col: number, row: number): void {
      const x = cellCenter(col);
      const y = cellCenter(row);
      const gfx = this.add.graphics();
      gfx.lineStyle(3, 0x00e676, 1); // bright green
      gfx.strokeCircle(x, y, 10);
      gfx.setDepth(22);

      this.tweens.add({
        targets: gfx,
        scaleX: 3.5,
        scaleY: 3.5,
        alpha: 0,
        duration: 500,
        onComplete: () => gfx.destroy()
      });
    }

    private spawnTowerDisabledVfx(towerId: number): void {
      const view = this.towerViews.get(towerId);
      if (!view) return;

      // Create purple net/spark effect at tower position
      const x = cellCenter(view.cell.col);
      const y = cellCenter(view.cell.row);

      const gfx = this.add.graphics();
      gfx.lineStyle(3, 0xe040fb, 1); // glowing purple
    
      // Draw expanding net pattern
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        gfx.lineBetween(
          Math.cos(angle) * 8, Math.sin(angle) * 8,
          Math.cos(angle) * 20, Math.sin(angle) * 20
        );
      }
      gfx.strokeCircle(0, 0, 14);
      gfx.strokeCircle(0, 0, 22);
      gfx.setPosition(x, y);
      gfx.setDepth(16);

      // Animate: pulse and fade
      this.tweens.add({
        targets: gfx,
        scaleX: 1.5,
        scaleY: 1.5,
        alpha: 0,
        duration: 600,
        ease: 'Cubic.easeOut',
        onComplete: () => gfx.destroy()
      });

      // Also add particle sparks
      for (let i = 0; i < 8; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = Phaser.Math.Between(40, 80);
        const p = this.add.sprite(x, y, 'particle').setTint(0xe040fb).setScale(Phaser.Math.FloatBetween(1, 2)).setDepth(17);
        this.tweens.add({
          targets: p,
          x: x + Math.cos(angle) * speed,
          y: y + Math.sin(angle) * speed,
          scale: 0,
          alpha: 0,
          duration: 400,
          onComplete: () => p.destroy()
        });
      }
    }
  }
