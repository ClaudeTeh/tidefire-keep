// Entry point: installs the window.__tidefire automation hook (always, not
// dev-only) and boots the Phaser game into the #game DOM container.

import Phaser from 'phaser';
import { installHook } from './game/bridge';
import { BootScene } from './game/BootScene';
import { MenuScene } from './game/MenuScene';
import { GameScene } from './game/GameScene';

installHook();

const startGame = () => {
  new Phaser.Game({
    type: Phaser.AUTO, // falls back to Canvas in headless Chromium
    parent: 'game',
    width: 1280,
    height: 640,
    backgroundColor: '#0d1117',
    banner: false,
    audio: { noAudio: true },
    disableContextMenu: true,
    scale: { mode: Phaser.Scale.NONE },
    render: { roundPixels: true },
    scene: [BootScene, MenuScene, GameScene],
  });
};

if (document.readyState === 'complete') {
  setTimeout(startGame, 50);
} else {
  window.addEventListener('load', () => setTimeout(startGame, 50));
}
