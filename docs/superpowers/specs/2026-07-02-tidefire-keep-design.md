# Tidefire Keep — Design Spec

**Date:** 2026-07-02
**Status:** Approved by Justin

## Overview

Tidefire Keep is a browser-based, top-down 2D tower defense game set in a poisonous swamp bordering a goblin cave. The player defends an outpost (House prop) from waves of goblins pouring out of a Cave Entrance, by placing elemental towers on a grid. Tower placement is maze-style: towers occupy grid cells and reshape the enemies' path, which is recomputed on every placement. V1 ships with 3 maps of increasing difficulty, moving visually from open swamp toward the cave depths.

## Assets (all CraftPix freebies, royalty-free for commercial use)

Revised from the original plan: the actual packs downloaded lean swamp/cave rather than summer castle, so the setting pivoted to match what's on hand.

| Pack | Use in game |
|------|-------------|
| Free Poisonous Swamp Top-Down Tileset & Environment Pack | Terrain (56 ground tiles) + props: Cave Entrance (spawn point), House (defended outpost), boulders, bushes, rafflesia, water plants, sticks, wooden floor |
| Free Top-Down Pixel Art Cave Objects | Decorative clutter for cave-adjacent maps: crystals, bonfire, buildings, caveman statue, rocks |
| Free Rocky Area Objects (Pixel Art) | Decorative clutter for the rocky-approach map: mushrooms, pearls, cave entrances, dragon bones |
| Free Top-Down Goblin Character Sprite (480×480, 4 directions, 7 animations each) | Regular enemies: male, female, chief goblin |
| Free Top-Down Boss Character 4-Direction Pack | Bosses: Giant Goblin, Viking Leader, Caveman Boss |
| Free Water and Fire Magic Sprite Vector Pack | Fire tower VFX (Fire Spell/Fire Ball/Fire Arrow) and Water tower VFX (Water Spell/Water Ball/Water Arrow), plus spell icons for the HUD build menu |
| Free Flame Effects Sprite Pack (10 variants) | Extra Fire tower tier VFX / burn DoT visuals |
| Free Water Effects Sprite Pack (10 variants) | Extra Water tower tier VFX / slow debuff visuals |
| Free Slash Effects Sprite Pack (10 variants) | Slash tower VFX (replaces the originally-planned placeholder "generic" tower with a real asset-backed one) |

Only exported PNGs are used at runtime. Raw pack contents (AI/EPS/PNG originals, license files, source zips) live in an untracked `assets-src/` folder at the project root, organized by purpose:

```
assets-src/
  terrain/poison-swamp/        # ground tiles + props (House, Cave Entrance, etc.)
  props/cave-objects/          # cave decoration pack
  props/rocky-area/            # rocky decoration pack
  enemies/goblin/               # Male / Female / Chief Goblin
  enemies/boss/                 # Giant Goblin / Viking Leader / Caveman Boss
  towers/fire/magic/            # Fire Ball / Fire Spell / Fire Arrow
  towers/fire/effects/          # flame effects pack (flame1-10)
  towers/water/magic/           # Water Ball / Water Spell / Water Arrow
  towers/water/effects/         # water effects pack (Water1-10)
  towers/slash/effects/         # slash effects pack (slash-slash10)
  towers/icons/                 # HUD spell/tower icons
  _source-zips/                 # original downloaded zips, kept as backup
```

`src/assets/` (tracked, small) will hold only the specific exported PNGs/sprite sheets the build actually consumes, copied over from `assets-src/` during implementation.

## Tech stack

- **Phaser 3** (game framework: scenes, sprite animation, input, tweens, time scale)
- **easystar.js** (grid A* pathfinding)
- **Vite** (dev server + bundling), **Vitest** (unit tests)
- Client-only static app — no backend. Deployable to any static host later.
- Project root: `~/Documents/tidefire-keep`

## Gameplay

### Core loop
Place/upgrade/sell towers between and during waves → waves of goblins path from the Cave Entrance to the outpost → towers auto-attack → kills earn gold → leaked enemies cost lives → 0 lives = lose; survive all waves = win the map.

### Maps
- 3 handcrafted maps, defined as data (grid dimensions, blocked terrain cells, spawn cell(s), outpost cell, wave table). Maps are config, not code.
- Difficulty rises across maps, and the visual theme moves progressively deeper: swamp (poison-swamp tileset) → rocky approach (rocky-area props) → cave depths (cave-objects props).

### Maze-style tower placement
- Towers are placed on open grid cells and block movement.
- On every place/sell, the path grid recomputes (easystar A*). Enemies whose current route is broken re-path from their current cell.
- **Placement validation:** a placement that would leave no valid spawn→outpost path is rejected before it commits (trial-grid A* check; UI shows a red ghost and reason). Enemies can never be fully walled out.

### Towers
| Tower | Effect | VFX |
|-------|--------|-----|
| Fire | Single-target damage + burn DoT | Fire Spell / Fire Arrow / Fire Ball by tier, flame effects pack for higher tiers |
| Water | Splash damage + slow debuff | Water Spell / Water Arrow / Water Ball by tier, water effects pack for higher tiers |
| Slash | Cheap, fast, plain physical damage | Slash effects pack (slash1-10, cycled by tier) |

- **Upgrades:** each tower has 3 tiers; upgrading costs gold and boosts damage/range/effect strength. Tier is signaled visually (scale/tint/VFX swap).
- **Sell:** refunds ~70% of total invested gold (essential in maze TD to fix placement mistakes).
- **Targeting priority:** per-tower setting — First / Last / Strongest.
- **Range indicator:** shown while placing and when a tower is selected.

### Enemies
- Regular waves are a randomized mix of the 3 goblin variants with distinct stat profiles: male = baseline grunt, female = fast/low-HP, chief = slow/tanky.
- **A boss spawns every 5th wave**, cycling through Giant Goblin → Viking Leader → Caveman Boss. Bosses have large HP pools and reduced debuff sensitivity (slows/burns apply at reduced effect).
- Enemy stats and wave tables are config data.

### Economy & QoL
- Gold from kills; fixed starting gold and lives per map.
- **Next-wave preview** in the HUD, with an "early call" button that starts the next wave immediately for bonus gold.
- **Speed toggle** (1×/2×) and **pause**, via Phaser time scale.

## Architecture

### Scenes
- `BootScene` — loads sprite sheets/atlases; load failures render a visible error instead of a black screen.
- `MenuScene` — map select (3 maps).
- `GameScene` — all gameplay for one map.
- `GameOverScene` — win/lose result, retry / back to menu.

### Entities
- `Tower` (base) → Fire / Water / Slash subtypes; owns tier, targeting priority, fire cooldown.
- `Enemy` (base) → 3 goblin variants + 3 boss variants; owns HP, speed, debuffs, its own current path.
- `Projectile` — travels to target, applies damage + element effect on hit.

### Systems
- `WaveManager` — spawns per wave table; randomized goblin mix; boss every 5th wave; early-call handling.
- `PathGrid` — wraps easystar; single source of truth for cell occupancy; trial-grid validation for placements (spawn → outpost path must always exist); recompute + selective enemy re-path on changes.
- `Economy` — gold, lives, kill rewards, build/upgrade/sell transactions.
- `HUD` — gold/lives/wave counter, build menu, upgrade/sell/targeting panel, next-wave preview, speed/pause controls.

### Data flow (per tick)
WaveManager spawns → enemies advance along stored paths → towers acquire targets by priority within range → projectiles fly, apply damage + effects (burn DoT ticks, slow modifies speed) → kills award gold / leaks cost lives → HUD reflects state. Placement events flow through PathGrid validation before mutating the world.

### Config over code
All balance data lives in `src/config/`: map layouts, wave tables, tower stats per tier, enemy stats per variant, economy constants. Tuning is data edits only.

## Error handling

- Placement that would block the last path: rejected pre-commit with visual feedback.
- Asset load failure: visible BootScene error message.
- No network or persistence in v1 — no other error surface.

## Testing

- **Unit (Vitest, no Phaser):** pathfinding wrapper (recompute, trial validation, re-path selection), wave table generation (mix randomization, boss cadence), economy math (rewards, upgrade costs, sell refunds), placement rules.
- **End-to-end:** play the built game via Playwright (webapp-testing skill) at milestones — place towers of each type, run waves to a boss, verify win and lose flows, verify blocked-placement rejection.

## Out of scope for v1

- Backend, accounts, saves/persistence, leaderboards
- Additional maps beyond 3, additional tower elements
- Mobile/touch layout (desktop browser first)
- Sound (nice-to-have; can be added later without design changes)
