// Asset manifest: texture/animation key helpers plus the frame counts of every
// sequence under public/assets. BootScene loads exactly this list.

import type { EnemyKind, TowerKind } from '../core/types';
import { MAPS } from '../config/maps';

export const ENEMY_KINDS: EnemyKind[] = [
  'goblin-male',
  'goblin-female',
  'goblin-chief',
  'boss-giant',
  'boss-viking',
  'boss-caveman',
  'flying-goblin',
  'goblin-shaman',
  'armored-crusader',
  'goblin-trapper',
];

export const WALK_DIRS = ['down', 'up', 'left', 'right'] as const;
export type WalkDir = (typeof WALK_DIRS)[number];
export const WALK_FRAMES = 10;
export const DIE_FRAMES = 5;

const range = (start: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => start + i);

/**
 * vfx/<name>_<NN>.png frame indices. Four files in the prepared pack are
 * broken exports with an opaque background (splash_00, slash-1_09,
 * slash-2_06, slash-3_05), so those frames are excluded here rather than
 * rendered as solid boxes.
 */
export const VFX_FRAMES: Record<string, number[]> = {
  'fire-arrow': range(0, 8),
  'fire-ball': range(0, 8),
  'fire-spell': range(0, 8),
  'water-arrow': range(0, 8),
  'water-ball': range(0, 12),
  'water-spell': range(0, 8),
  burn: range(0, 9),
  splash: range(1, 8),
  'slash-1': range(0, 9),
  'slash-2': range(0, 6),
  'slash-3': range(0, 5),
};

/** First usable frame of a vfx sequence (its placeholder texture). */
export const vfxFirstFrame = (name: string): number => VFX_FRAMES[name][0];

/** One-shot vfx; everything else loops (projectile flight anims). */
export const VFX_ONESHOT = new Set(['burn', 'splash', 'slash-1', 'slash-2', 'slash-3']);

// The swamp tileset is an autotile set: plain light grass, plain dark swamp,
// and transition tiles that sit on a GRASS cell showing where dark swamp
// borders it (bands, inner corners, diagonal corner nibs).
export const GRASS_PLAIN = ['ground-14', 'ground-23'];
export const SWAMP_PLAIN = ['ground-43', 'ground-52'];

/** Grass-cell transition tile keyed by which neighbors are swamp:
 *  N/E/S/W = edge neighbor, two letters = both edges, d* = diagonal only. */
export const SWAMP_EDGE: Record<string, string> = {
  N: 'ground-20',
  E: 'ground-24',
  S: 'ground-26',
  W: 'ground-22',
  NE: 'ground-12',
  NW: 'ground-10',
  SE: 'ground-18',
  SW: 'ground-16',
  dNE: 'ground-07',
  dNW: 'ground-09',
  dSE: 'ground-01',
  dSW: 'ground-03',
};

export const GROUND_TILES = [...GRASS_PLAIN, ...SWAMP_PLAIN, ...Object.values(SWAMP_EDGE)];

export const TOWER_KINDS: TowerKind[] = ['fire', 'water', 'slash'];

/** Projectile flight animation per tower kind and tier (1-3). */
export const PROJECTILE_ANIM: Record<'fire' | 'water', [string, string, string]> = {
  fire: ['fire-arrow', 'fire-ball', 'fire-spell'],
  water: ['water-arrow', 'water-ball', 'water-spell'],
};

/** Slash impact animation by tier (1-3). */
export const SLASH_ANIM: [string, string, string] = ['slash-1', 'slash-2', 'slash-3'];

/** Every prop file any map references, plus the two landmark props. */
export function allPropFiles(): string[] {
  const files = new Set<string>(['house.png', 'cave-entrance.png']);
  for (const map of MAPS) for (const d of map.decor) files.add(d.key);
  return [...files];
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');

export const groundKey = (name: string): string => `ground:${name}`;
export const propKey = (file: string): string => `prop:${file}`;
export const iconKey = (kind: TowerKind): string => `icon:${kind}`;
export const enemyFrameKey = (kind: EnemyKind, anim: string, i: number): string =>
  `en:${kind}:${anim}:${i}`;
export const vfxFrameKey = (name: string, i: number): string => `vfx:${name}:${i}`;

export const enemyAnimKey = (kind: EnemyKind, anim: string): string => `${kind}-${anim}`;
export const vfxAnimKey = (name: string): string => `vfx-${name}`;
