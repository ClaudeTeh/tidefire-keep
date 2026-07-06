// Tower balance data. Tier N upgrade cost lives at tiers[N-1].cost;
// total tier-3 investment stays under ~200 gold per tower.

import type { TowerDef, TowerKind } from '../core/types';

export const TOWERS: Record<TowerKind, TowerDef> = {
  fire: {
    kind: 'fire',
    name: 'Fire Tower',
    // total invested at tier 3: 50 + 40 + 60 = 150
    tiers: [
      {
        cost: 50,
        damage: 18,
        rangeCells: 2.8,
        cooldownMs: 900,
        projectileSpeedPxPerSec: 480,
        burnDps: 4,
        burnMs: 2000,
      },
      {
        cost: 40,
        damage: 30,
        rangeCells: 3.0,
        cooldownMs: 850,
        projectileSpeedPxPerSec: 520,
        burnDps: 7,
        burnMs: 2500,
      },
      {
        cost: 60,
        damage: 50,
        rangeCells: 3.3,
        cooldownMs: 800,
        projectileSpeedPxPerSec: 560,
        burnDps: 12,
        burnMs: 3000,
      },
    ],
    branches: {
      a: {
        name: 'Inferno',
        description: 'Focused single-target burn — highest per-hit damage.',
        stats: {
          cost: 60,
          damage: 50,
          rangeCells: 3.3,
          cooldownMs: 800,
          projectileSpeedPxPerSec: 560,
          burnDps: 12,
          burnMs: 3000,
        },
      },
      b: {
        name: 'Wildfire',
        description: 'Trades raw damage for a burning splash that spreads to nearby enemies.',
        stats: {
          cost: 60,
          damage: 34,
          rangeCells: 3.1,
          cooldownMs: 850,
          projectileSpeedPxPerSec: 540,
          burnDps: 9,
          burnMs: 2600,
          splashCells: 1.1,
        },
      },
    },
  },
  water: {
    kind: 'water',
    name: 'Water Tower',
    // total invested at tier 3: 70 + 50 + 75 = 195
    tiers: [
      {
        cost: 70,
        damage: 10,
        rangeCells: 2.6,
        cooldownMs: 1100,
        projectileSpeedPxPerSec: 420,
        splashCells: 1.0,
        slowFactor: 0.6,
        slowMs: 1500,
      },
      {
        cost: 50,
        damage: 16,
        rangeCells: 2.8,
        cooldownMs: 1050,
        projectileSpeedPxPerSec: 450,
        splashCells: 1.2,
        slowFactor: 0.55,
        slowMs: 1800,
      },
      {
        cost: 75,
        damage: 26,
        rangeCells: 3.0,
        cooldownMs: 1000,
        projectileSpeedPxPerSec: 480,
        splashCells: 1.5,
        slowFactor: 0.5,
        slowMs: 2200,
      },
    ],
    branches: {
      a: {
        name: 'Deluge',
        description: 'Wide splash and steady slow — best for crowd control.',
        stats: {
          cost: 75,
          damage: 26,
          rangeCells: 3.0,
          cooldownMs: 1000,
          projectileSpeedPxPerSec: 480,
          splashCells: 1.5,
          slowFactor: 0.5,
          slowMs: 2200,
        },
      },
      b: {
        name: 'Frostbite',
        description: 'Tighter splash but freezes far more often — sets up Slash Shatter combos.',
        stats: {
          cost: 75,
          damage: 18,
          rangeCells: 2.8,
          cooldownMs: 1000,
          projectileSpeedPxPerSec: 480,
          splashCells: 1.0,
          slowFactor: 0.35,
          slowMs: 2600,
        },
      },
    },
  },
  slash: {
    kind: 'slash',
    name: 'Slash Tower',
    // total invested at tier 3: 40 + 30 + 50 = 120
    tiers: [
      {
        cost: 40,
        damage: 12,
        rangeCells: 2.2,
        cooldownMs: 500,
        projectileSpeedPxPerSec: 0, // instant hit — no projectile
      },
      {
        cost: 30,
        damage: 20,
        rangeCells: 2.4,
        cooldownMs: 450,
        projectileSpeedPxPerSec: 0,
      },
      {
        cost: 50,
        damage: 34,
        rangeCells: 2.6,
        cooldownMs: 400,
        projectileSpeedPxPerSec: 0,
      },
    ],
    branches: {
      a: {
        name: 'Executioner',
        description: 'Chance to critically strike or instantly execute weakened enemies.',
        stats: {
          cost: 50,
          damage: 34,
          rangeCells: 2.6,
          cooldownMs: 400,
          projectileSpeedPxPerSec: 0,
        },
      },
      b: {
        name: 'Whirlwind',
        description: 'No crits, but attacks much faster for reliable sustained damage.',
        stats: {
          cost: 50,
          damage: 22,
          rangeCells: 2.5,
          cooldownMs: 230,
          projectileSpeedPxPerSec: 0,
        },
      },
    },
  },
};
