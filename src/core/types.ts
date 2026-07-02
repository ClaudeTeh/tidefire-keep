// Shared contract between the pure simulation layer (src/sim, src/config —
// no Phaser imports allowed there) and the Phaser presentation layer (src/game).

export interface Cell {
  col: number;
  row: number;
}

export const CELL_PX = 64;

export type TowerKind = 'fire' | 'water' | 'slash';
export type TargetPriority = 'first' | 'last' | 'strongest';

export type EnemyKind =
  | 'goblin-male'
  | 'goblin-female'
  | 'goblin-chief'
  | 'boss-giant'
  | 'boss-viking'
  | 'boss-caveman';

export const BOSS_KINDS: EnemyKind[] = ['boss-giant', 'boss-viking', 'boss-caveman'];

export interface TowerTierStats {
  /** gold to buy (tier 1) or upgrade into this tier */
  cost: number;
  damage: number;
  rangeCells: number;
  cooldownMs: number;
  projectileSpeedPxPerSec: number;
  /** water: splash radius in cells (0 = single target) */
  splashCells?: number;
  /** fire: burn damage per second and duration */
  burnDps?: number;
  burnMs?: number;
  /** water: speed multiplier while slowed (e.g. 0.55) and duration */
  slowFactor?: number;
  slowMs?: number;
}

export interface TowerDef {
  kind: TowerKind;
  name: string;
  tiers: [TowerTierStats, TowerTierStats, TowerTierStats];
}

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  hp: number;
  speedCellsPerSec: number;
  /** gold awarded on kill */
  bounty: number;
  /** lives lost if it reaches the outpost */
  livesCost: number;
  /** 0 = debuffs apply fully, 0.7 = bosses take 30% effect */
  debuffResist: number;
  /** relative weight when composing random wave mixes (0 for bosses) */
  mixWeight: number;
  /** approximate point cost against a wave's budget */
  budgetCost: number;
}

export interface WaveDef {
  /** point budget spent on a random goblin mix (0 for pure boss waves) */
  budget: number;
  /** ms between individual spawns */
  spawnIntervalMs: number;
  /** flat gold bonus for clearing the wave */
  clearBonus: number;
  /** set on every 5th wave; spawned after the mix */
  boss?: EnemyKind;
}

export type MapTheme = 'swamp' | 'rocky' | 'cave';

export interface DecorDef {
  /** texture key under public/assets/props */
  key: string;
  cell: Cell;
}

export interface MapDef {
  id: string;
  name: string;
  cols: number;
  rows: number;
  theme: MapTheme;
  /** enemies enter here (cave entrance prop) */
  spawn: Cell;
  /** enemies leaving here cost lives (house prop) */
  outpost: Cell;
  /** permanently unbuildable/unwalkable terrain cells */
  blocked: Cell[];
  /** purely visual props placed on blocked cells */
  decor: DecorDef[];
  startingGold: number;
  startingLives: number;
  waves: WaveDef[];
  /** ground tile variation seed */
  groundSeed: number;
}

export interface PlacementResult {
  ok: boolean;
  reason?: 'occupied' | 'blocked' | 'would-block-path' | 'not-enough-gold';
}

/** A live enemy in the sim. The Phaser layer mirrors these by id. */
export interface EnemyState {
  id: number;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  /** position in fractional cell coordinates */
  x: number;
  y: number;
  /** remaining path (cells) to the outpost */
  path: Cell[];
  slowUntilMs: number;
  slowFactor: number;
  burnUntilMs: number;
  burnDps: number;
  dead: boolean;
  leaked: boolean;
}

export interface TowerState {
  id: number;
  kind: TowerKind;
  tier: 1 | 2 | 3;
  cell: Cell;
  priority: TargetPriority;
  cooldownRemainingMs: number;
  /** total gold spent on this tower (for sell refunds) */
  invested: number;
}
