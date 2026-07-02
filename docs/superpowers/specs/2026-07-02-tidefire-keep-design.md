# Tidefire Keep — Design Spec

**Date:** 2026-07-02
**Status:** Approved by Justin

## Overview

Tidefire Keep is a browser-based, top-down 2D tower defense game. The player defends a castle keep from waves of goblins by placing elemental towers on a grid. Tower placement is maze-style: towers occupy grid cells and reshape the enemies' path, which is recomputed on every placement. V1 ships with 3 maps of increasing difficulty.

## Assets (all CraftPix freebies, royalty-free for commercial use)

| Pack | Use in game |
|------|-------------|
| Free Simple Summer Top-Down Vector Tileset (256×256 tiles) | Terrain, roads, castle keep (the defended core), decorations |
| Free Top-Down Goblin Character Sprite (480×480, 4 directions, 7 animations each) | Regular enemies: male, female, chief goblin |
| Free Top-Down Boss Character 4-Direction Pack | Bosses: Giant Goblin, Viking Leader, Caveman Boss |
| Free Water and Fire Magic Sprite Vector Pack | Tower projectiles/impacts: Fire Spell/Fireball/Fire Arrow, Water Spell/Water Orb/Water Arrow |

Only exported PNGs are used at runtime. Vector sources (AI/EPS) stay out of the repo or in an untracked `assets-src/` folder. The user downloads the packs from CraftPix manually (login/download step is theirs).

## Tech stack

- **Phaser 3** (game framework: scenes, sprite animation, input, tweens, time scale)
- **easystar.js** (grid A* pathfinding)
- **Vite** (dev server + bundling), **Vitest** (unit tests)
- Client-only static app — no backend. Deployable to any static host later.
- Project root: `~/Documents/tidefire-keep`

## Gameplay

### Core loop
Place/upgrade/sell towers between and during waves → waves of goblins path from spawn point(s) to the keep → towers auto-attack → kills earn gold → leaked enemies cost lives → 0 lives = lose; survive all waves = win the map.

### Maps
- 3 handcrafted maps, defined as data (grid dimensions, blocked terrain cells, spawn cell(s), keep cell, wave table). Maps are config, not code.
- Difficulty rises across maps: longer wave tables, tougher spawn mixes, tighter buildable space.

### Maze-style tower placement
- Towers are placed on open grid cells and block movement.
- On every place/sell, the path grid recomputes (easystar A*). Enemies whose current route is broken re-path from their current cell.
- **Placement validation:** a placement that would leave no valid spawn→keep path is rejected before it commits (trial-grid A* check; UI shows a red ghost and reason). Enemies can never be fully walled out.

### Towers
| Tower | Effect | VFX |
|-------|--------|-----|
| Fire | Single-target damage + burn DoT | Fire Spell / Fire Arrow / Fireball by tier |
| Water | Splash damage + slow debuff | Water Spell / Water Orb by tier |
| Arrow (generic) | Cheap, fast, plain physical damage | Simple drawn projectile (no CraftPix pack needed) |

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
- `Tower` (base) → Fire / Water / Arrow subtypes; owns tier, targeting priority, fire cooldown.
- `Enemy` (base) → 3 goblin variants + 3 boss variants; owns HP, speed, debuffs, its own current path.
- `Projectile` — travels to target, applies damage + element effect on hit.

### Systems
- `WaveManager` — spawns per wave table; randomized goblin mix; boss every 5th wave; early-call handling.
- `PathGrid` — wraps easystar; single source of truth for cell occupancy; trial-grid validation for placements; recompute + selective enemy re-path on changes.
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
