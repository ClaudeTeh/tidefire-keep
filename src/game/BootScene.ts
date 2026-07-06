// Loads every asset the game uses and registers all animations.
// Any load failure surfaces as a visible DOM error panel instead of a black screen.

import Phaser from 'phaser';
import {
  DIE_FRAMES,
  ENEMY_KINDS,
  GROUND_TILES,
  TOWER_KINDS,
  VFX_FRAMES,
  VFX_ONESHOT,
  WALK_DIRS,
  WALK_FRAMES,
  allPropFiles,
  enemyAnimKey,
  enemyFrameKey,
  groundKey,
  iconKey,
  pad2,
  propKey,
  vfxAnimKey,
  vfxFrameKey,
} from './assets';
import { hud } from './hud';

export class BootScene extends Phaser.Scene {
  private loadFailures: string[] = [];

  constructor() {
    super('boot');
  }

  preload(): void {
    this.load.setPath('assets');
    this.load.on('loaderror', (file: Phaser.Loader.File) => {
      this.loadFailures.push(file.src || file.key);
    });

    for (const name of GROUND_TILES) this.load.image(groundKey(name), `terrain/${name}.png`);
    for (const file of allPropFiles()) this.load.image(propKey(file), `props/${file}`);
    for (const kind of TOWER_KINDS) this.load.image(iconKey(kind), `icons/${kind}.png`);

    this.load.image('meteor-projectile', 'icons/meteor.png');

    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];
    for (const kind of ENEMY_KINDS) {
      if (specialKinds.includes(kind)) {
        this.load.image(kind, `enemies/${kind}.png`);
        continue;
      }
      for (const dir of WALK_DIRS) {
        for (let i = 0; i < WALK_FRAMES; i++) {
          this.load.image(enemyFrameKey(kind, `walk-${dir}`, i), `enemies/${kind}/walk-${dir}_${pad2(i)}.png`);
        }
      }
      for (let i = 0; i < DIE_FRAMES; i++) {
        this.load.image(enemyFrameKey(kind, 'die', i), `enemies/${kind}/die_${pad2(i)}.png`);
      }
    }

    for (const [name, frames] of Object.entries(VFX_FRAMES)) {
      for (const i of frames) {
        this.load.image(vfxFrameKey(name, i), `vfx/${name}_${pad2(i)}.png`);
      }
    }
  }

  create(): void {
    if (this.loadFailures.length > 0) {
      hud.showBootError(this.loadFailures);
      return; // stay in 'boot' phase; the error panel is the terminal state
    }
    const loading = document.getElementById('loading');
    if (loading) loading.classList.add('hidden');

    this.registerAnims();
    this.scene.start('menu');
  }

  private registerAnims(): void {
    const frames = (make: (i: number) => string, count: number) =>
      Array.from({ length: count }, (_, i) => ({ key: make(i) }));

    const specialKinds = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];
    for (const kind of ENEMY_KINDS) {
      if (specialKinds.includes(kind)) continue;
      for (const dir of WALK_DIRS) {
        this.anims.create({
          key: enemyAnimKey(kind, `walk-${dir}`),
          frames: frames((i) => enemyFrameKey(kind, `walk-${dir}`, i), WALK_FRAMES),
          frameRate: 10,
          repeat: -1,
        });
      }
      this.anims.create({
        key: enemyAnimKey(kind, 'die'),
        frames: frames((i) => enemyFrameKey(kind, 'die', i), DIE_FRAMES),
        frameRate: 10,
        repeat: 0,
      });
    }

    for (const [name, frameIdx] of Object.entries(VFX_FRAMES)) {
      const oneShot = VFX_ONESHOT.has(name);
      this.anims.create({
        key: vfxAnimKey(name),
        frames: frameIdx.map((i) => ({ key: vfxFrameKey(name, i) })),
        frameRate: oneShot ? 18 : 14,
        repeat: oneShot ? 0 : -1,
      });
    }
  }
}
