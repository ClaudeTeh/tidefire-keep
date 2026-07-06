// Shared contract between the pure simulation layer (src/sim, src/config —
// no Phaser imports allowed there) and the Phaser presentation layer (src/game).

export interface Cell {
  col: number;
  row: number;
}

export const CELL_PX = 64;

export type TowerKind = 'fire' | 'water' | 'slash';
export type TargetPriority = 'first' | 'last' | 'strongest';

// Damage types for elemental affinity system
export type DamageType = 'physical' | 'fire' | 'water' | 'magic';

// Elemental damage multipliers: [enemyKind][damageType] -> multiplier
// e.g., armored: physical 0.25, fire 1.5, water 1.0
export type ElementalMultipliers = Partial<Record<DamageType, number>>;

export type EnemyKind =
  | 'goblin-male'
  | 'goblin-female'
  | 'goblin-chief'
  | 'flying-goblin'      // Vulture Rider - flies straight to outpost
  | 'goblin-shaman'      // Healer - heals nearby enemies
  | 'armored-crusader'   // Physical shield - resistant to physical, weak to magic
  | 'goblin-trapper'     // Tower disabler - throws nets
  | 'boss-giant'
  | 'boss-viking'
  | 'boss-caveman';

export const BOSS_KINDS: EnemyKind[] = ['boss-giant', 'boss-viking', 'boss-caveman'];
export const SPECIAL_ENEMY_KINDS: EnemyKind[] = ['flying-goblin', 'goblin-shaman', 'armored-crusader', 'goblin-trapper'];

// Elemental multipliers per enemy kind
export const ELEMENTAL_MULTIPLIERS: Record<EnemyKind, ElementalMultipliers> = {
  'goblin-male': {},
  'goblin-female': {},
  'goblin-chief': {},
  'flying-goblin': { physical: 0, fire: 1, water: 1, magic: 1 }, // Immune to physical/slash
  'goblin-shaman': {},
  'armored-crusader': { physical: 0.25, fire: 1.5, water: 1.5, magic: 1.5 }, // Weak to magic (fire/water)
  'goblin-trapper': {},
  'boss-giant': { physical: 1, fire: 1, water: 1, magic: 1 },
  'boss-viking': { physical: 1, fire: 1, water: 1, magic: 1 },
  'boss-caveman': { physical: 1, fire: 1, water: 1, magic: 1 },
};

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

export type TowerBranchId = 'a' | 'b';

export interface TowerBranchDef {
  name: string;
  description: string;
  stats: TowerTierStats;
}

export interface TowerDef {
  kind: TowerKind;
  name: string;
  tiers: [TowerTierStats, TowerTierStats, TowerTierStats];
  /** Tier-3 specialization choice. Branch 'a' always equals tiers[2]. */
  branches?: Record<TowerBranchId, TowerBranchDef>;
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
  flying?: boolean;
  armored?: boolean;
  healer?: boolean;
  trapper?: boolean;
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
  frozenUntilMs: number;
  enrageTriggered: boolean;
  activeSpells: { meteorCooldownMs: number; reinforceCooldownMs: number };
  /** flying enemies ignore ground pathing and towers' range check */
  flying?: boolean;
  /** armored enemies have a damage shield that absorbs physical damage first */
  shield?: number;
  maxShield?: number;
  /** healer enemies can heal nearby allies */
  healer?: boolean;
  healCooldownMs?: number;
  /** trapper enemies can disable towers */
  trapper?: boolean;
  trapCooldownMs?: number;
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
  disabledUntilMs: number;
  /** tier-3 specialization; undefined until chosen, meaningless before tier 3 */
  branch?: TowerBranchId;
}

export interface LavaPoolState {
  id: number;
  col: number;
  row: number;
  expiresAtMs: number;
  damagePerSec: number;
}

export interface BlockadeState {
  id: number;
  col: number;
  row: number;
  hp: number;
  maxHp: number;
}

