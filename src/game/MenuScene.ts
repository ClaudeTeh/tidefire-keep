// Map select. The interactive menu is DOM (see hud.ts); the canvas behind it
// shows a decorative swamp backdrop.

import Phaser from 'phaser';
import { CELL_PX } from '../core/types';
import { MAPS } from '../config/maps';
import { mulberry32 } from '../sim/rng';
import { GROUND_TILES, groundKey, propKey } from './assets';
import { bridge } from './bridge';
import { hud } from './hud';

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('menu');
  }

  create(): void {
    bridge.phase = 'menu';
    bridge.game = null;
    bridge.selectMap = (id: string) => this.startMap(id);

    this.drawBackdrop();
    hud.showMenu(
      MAPS.map((m) => ({ id: m.id, name: m.name, theme: m.theme, waves: m.waves.length })),
      (id) => this.startMap(id),
    );
  }

  private startMap(id: string): void {
    if (bridge.phase !== 'menu') return;
    const map = MAPS.find((m) => m.id === id) ?? MAPS[Number(id) - 1];
    if (!map) return;
    this.scene.start('game', { mapId: map.id });
  }

  private drawBackdrop(): void {
    const cols = Math.ceil(Number(this.game.config.width) / CELL_PX);
    const rows = Math.ceil(Number(this.game.config.height) / CELL_PX);
    const rng = mulberry32(777);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const tile = GROUND_TILES[Math.floor(rng() * GROUND_TILES.length)];
        this.add.image(col * CELL_PX + CELL_PX / 2, row * CELL_PX + CELL_PX / 2, groundKey(tile));
      }
    }
    // landmark props framing the (DOM) title
    this.add.image(180, 560, propKey('cave-entrance.png')).setOrigin(0.5, 1).setScale(1.4);
    this.add.image(1100, 560, propKey('house.png')).setOrigin(0.5, 1).setScale(1.4);
    const veil = this.add.graphics();
    veil.fillStyle(0x070a10, 0.45);
    veil.fillRect(0, 0, cols * CELL_PX, rows * CELL_PX);
  }
}
