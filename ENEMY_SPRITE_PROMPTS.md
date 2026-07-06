# Tidefire Keep — Enemy Sprite Generation Prompts

**Copy-paste these prompts into your vision AI (Midjourney, DALL-E, Stable Diffusion, etc.) to generate compatible enemy sprites.**

---

## 📐 **Technical Specifications (MUST FOLLOW)**

| Property | Value |
|----------|-------|
| **Perspective** | Top-down 45° isometric (classic RPG view) |
| **Canvas per frame** | 96×96px (goblins) / 160×160px (bosses) |
| **Character size** | ~64×64px within 96×96 frame |
| **Background** | Transparent (alpha channel) |
| **Format** | PNG, no compression artifacts |
| **Lighting** | Consistent top-left light source |
| **Style** | Dark fantasy / swamp aesthetic, pixel art |
| **Palette** | Muted earth tones, dark greens, browns, greys |

### Animation Requirements

| Animation | Frames | Directions | Loop |
|-----------|--------|------------|------|
| **Walk** | 10 | Front, Back, Left, Right | Seamless (frame 0 = frame 9) |
| **Die** | 5 | Front only | No |
| **Hurt** | 8 | Front only | Optional |
| **Attack** | 8 | Front only | Optional |
| **Idle** | 10 | Front only | Optional |

---

## 📁 **Required Output Folder Structure**

```
[enemy-name]/
├── PNG/
│   └── PNG Sequences/
│       ├── Front - Walking/     (walk-00.png ... walk-09.png)
│       ├── Back - Walking/      (walk-00.png ... walk-09.png)
│       ├── Left - Walking/      (walk-00.png ... walk-09.png)
│       ├── Right - Walking/     (walk-00.png ... walk-09.png)
│       ├── Front - Hurt/        (hurt_00.png ... hurt_07.png)      [optional]
│       ├── Front - Attack/      (attack_00.png ... attack_07.png)  [optional]
│       ├── Front - Idle/        (idle_00.png ... idle_09.png)      [optional]
│       └── Dying/               (die_00.png ... die_04.png)
```

---

## 🎯 **Master Prompts — Copy & Customize**

### **PROMPT 1: Base Character Design (4-direction reference)**
```
Create a top-down 45° isometric pixel art character sheet for a [ENEMY NAME] enemy for a tower defense game.

SPECIFICATIONS:
- Style: Dark fantasy / swamp aesthetic, similar to Kingdom Rush or Element TD
- Perspective: 45° top-down (classic RPG view)
- Canvas: 384x384px grid (4 directions × 96px each)
- Background: Transparent
- Color palette: Muted earth tones, dark greens, browns, greys
- Lighting: Consistent top-left light source
- Scale: Character fits in ~64x64px within 96x96 frame

DELIVERABLE: Single PNG with 4 directional views arranged in 2x2 grid:
[Front] [Back]
[Left]  [Right]

Each view shows neutral standing pose. Character should be clearly readable at 64px.
```

---

### **PROMPT 2: Walk Cycle — FRONT (10 frames)**
```
Generate a 10-frame walk cycle animation for the [ENEMY NAME] in FRONT view.

SPECIFICATIONS:
- Format: 10 separate 96x96px PNG frames (walk-00.png through walk-09.png)
- Perspective: Top-down 45° FRONT view (character facing camera, slightly down)
- Animation: Smooth 10-frame walk loop, frames 0-9
- Movement: Clear weight shift, leg alternation, subtle body bob (1-2px vertical)
- Timing: Frame 0 = frame 9 (seamless loop)
- Style: Match the base character design exactly
- Background: Transparent
- Naming: walk-front_00.png through walk-front_09.png
```

---

### **PROMPT 3: Walk Cycle — BACK (10 frames)**
```
Generate a 10-frame walk cycle animation for the [ENEMY NAME] in BACK view.

SPECIFICATIONS:
- Format: 10 separate 96x96px PNG frames (walk-00.png through walk-09.png)
- Perspective: Top-down 45° BACK view (character facing away, slightly up)
- Animation: Smooth 10-frame walk loop, frames 0-9
- Movement: Clear weight shift, leg alternation, subtle body bob (1-2px vertical)
- Timing: Frame 0 = frame 9 (seamless loop)
- Style: Match the base character design exactly
- Background: Transparent
- Naming: walk-back_00.png through walk-back_09.png
```

---

### **PROMPT 4: Walk Cycle — LEFT (10 frames)**
```
Generate a 10-frame walk cycle animation for the [ENEMY NAME] in LEFT view.

SPECIFICATIONS:
- Format: 10 separate 96x96px PNG frames (walk-00.png through walk-09.png)
- Perspective: Top-down 45° LEFT view (character profile, facing left)
- Animation: Smooth 10-frame walk loop, frames 0-9
- Movement: Clear weight shift, leg alternation, subtle body bob (1-2px vertical)
- Timing: Frame 0 = frame 9 (seamless loop)
- Style: Match the base character design exactly
- Background: Transparent
- Naming: walk-left_00.png through walk-left_09.png
```

---

### **PROMPT 5: Walk Cycle — RIGHT (10 frames)**
```
Generate a 10-frame walk cycle animation for the [ENEMY NAME] in RIGHT view.

SPECIFICATIONS:
- Format: 10 separate 96x96px PNG frames (walk-00.png through walk-09.png)
- Perspective: Top-down 45° RIGHT view (character profile, facing right)
- Animation: Smooth 10-frame walk loop, frames 0-9
- Movement: Clear weight shift, leg alternation, subtle body bob (1-2px vertical)
- Timing: Frame 0 = frame 9 (seamless loop)
- Style: Match the base character design exactly
- Background: Transparent
- Naming: walk-right_00.png through walk-right_09.png
```

---

### **PROMPT 6: Death Animation (5 frames)**
```
Generate a 5-frame death animation for the [ENEMY NAME] in FRONT view.

SPECIFICATIONS:
- Format: 5 separate 96x96px PNG frames (die_00.png through die_04.png)
- Animation: Collapse/fall sequence, frames 0-4
- Frame 0: Standing alive, neutral pose
- Frame 1: Beginning to fall / loss of balance
- Frame 2: Mid-fall / impact
- Frame 3: Hitting ground
- Frame 4: Lying dead on ground (final pose, readable silhouette)
- Style: Match character design, dramatic but not gory
- Background: Transparent
- Naming: die_00.png through die_04.png
```

---

### **PROMPT 7: Hurt Animation — Optional (8 frames)**
```
Generate an 8-frame hurt/flinch animation for the [ENEMY NAME] in FRONT view.

SPECIFICATIONS:
- Format: 8 separate 96x96px PNG frames (hurt_00.png through hurt_07.png)
- Animation: Quick recoil/flinch, frames 0-7
- Frame 0: Neutral standing
- Frame 1-2: Sudden impact/recoil (head snap, body jerk)
- Frame 3-4: Maximum distortion
- Frame 5-7: Recovery back to neutral
- Style: Sharp, readable impact — not subtle
- Background: Transparent
- Naming: hurt_00.png through hurt_07.png
```

---

### **PROMPT 8: Attack Animation — Optional (8 frames)**
```
Generate an 8-frame attack animation for the [ENEMY NAME] in FRONT view.

SPECIFICATIONS:
- Format: 8 separate 96x96px PNG frames (attack_00.png through attack_07.png)
- Animation: Windup → strike → recovery, frames 0-7
- Frame 0: Neutral standing
- Frame 1-2: Windup (pull back weapon, lean back)
- Frame 3-4: Strike (full extension, motion lines implied)
- Frame 5: Impact freeze frame
- Frame 6-7: Recovery back to neutral
- Style: Clear readable key poses
- Background: Transparent
- Naming: attack_00.png through attack_07.png
```

---

### **PROMPT 9: Idle Animation — Optional (10 frames)**
```
Generate a 10-frame idle/breathing animation for the [ENEMY NAME] in FRONT view.

SPECIFICATIONS:
- Format: 10 separate 96x96px PNG frames (idle_00.png through idle_09.png)
- Animation: Subtle breathing/life loop, frames 0-9
- Movement: 1-2px chest rise/fall, slight weapon sway, blink
- Timing: Frame 0 = frame 9 (seamless loop)
- Style: Alive but stationary
- Background: Transparent
- Naming: idle_00.png through idle_09.png
```

---

## 🎨 **Enemy-Specific Description Prompts**

### **Flying Goblin (Vulture Rider)**
```
A goblin riding a giant vulture/bat creature. Goblin wears leather harness, holds spear.
Vulture has tattered wings (70-80px wingspan), glowing eyes.
Goblin: ~40px tall, hunched forward in saddle.
Colors: Dark greys, sickly greens, leather browns, bone whites.
Wings: Ragged membrane, visible bone structure.
Animation note: Wings should have subtle flap in walk cycles.
```

### **Goblin Shaman**
```
Hunched goblin in tattered robes with bone necklace, staff topped with glowing crystal.
Green mystical aura around hands (subtle particle glow).
Colors: Moss greens, bone whites, glowing teal/crystal, dark fabric.
Posture: Hunched, shuffling gait, staff drags slightly.
Animation note: Crystal pulses gently in idle/walk.
```

### **Armored Crusader**
```
Heavy iron-plated goblin in full plate armor, tower shield on back, morningstar weapon.
Armor: Dark steel with rivets, worn scratches, dented plates.
Colors: Gunmetal greys, rust accents, dark red cloak, dull gold trim.
Massive silhouette (~80px tall), slow deliberate movement.
Shield on back visible in back view.
Animation note: Heavy footfalls, armor plates shift slightly.
```

### **Goblin Trapper**
```
Lanky goblin in camouflaged leather gear, carrying net bag and trap mechanisms.
Colors: Mud browns, swamp greens, rope textures, dark leather.
Hunched, sneaking posture, elbows out.
Quick, jerky movements, head darting.
Net bag visibly bulging on hip.
Animation note: Snappy, twitchy movement style.
```

---

## ⚙️ **Post-Generation Integration**

```bash
# 1. Place folder in assets-src/enemies/
#    assets-src/enemies/[enemy-name]/

# 2. Run asset processor (downscales, renames, optimizes)
cd /Users/justindev/Documents/tidefire-keep
./scripts/prepare-assets.sh

# 3. Register in asset loader
# Edit src/game/assets.ts → add to ENEMY_KINDS array:
# export const ENEMY_KINDS: EnemyKind[] = [
#   ...existing,
#   'your-enemy-name',
# ];

# 4. Add balance config
# Edit src/config/enemies.ts → add EnemyDef entry:
# 'your-enemy-name': {
#   kind: 'your-enemy-name',
#   name: 'Display Name',
#   hp: 100,
#   speedCellsPerSec: 1.5,
#   bounty: 15,
#   livesCost: 1,
#   debuffResist: 0,
#   mixWeight: 1,
#   budgetCost: 3,
#   flying: false,   // or true for flying enemies
#   armored: false,  // or true for armored
#   healer: false,   // or true for healer
#   trapper: false,  // or true for trapper
# },

# 5. Add elemental multipliers (if special resistances)
# Edit src/core/types.ts → ELEMENTAL_MULTIPLIERS:
# 'your-enemy-name': { physical: 1, fire: 1, water: 1, magic: 1 },

# 6. Add to wave mixes
# Edit src/config/maps.ts → increase mixWeight in desired waves

# 7. Test
npm run dev
```

---

## ✅ **Quality Checklist Before Integration**

- [ ] All 40 walk frames exist (10 × 4 directions)
- [ ] 5 death frames exist
- [ ] Naming matches exactly: `walk-front_00.png` etc.
- [ ] Transparent backgrounds (no white/grey backdrop)
- [ ] Consistent scale across all frames
- [ ] Seamless walk loop (frame 0 = frame 9)
- [ ] Consistent lighting (top-left)
- [ ] Character readable at 64px
- [ ] Style matches existing goblins

---

## 💡 **Pro Tips for Better AI Results**

| Tip | Command Addition |
|-----|------------------|
| **Reference existing sprite** | Add `--cref [URL_TO_GOBLIN_SPRITE] --cw 50` (Midjourney) or "Style reference: [attach existing goblin sprite]" |
| **Force pixel art** | "Hard pixel edges, no anti-aliasing, no smooth gradients" |
| **Prevent extra details** | "No watermarks, signatures, borders, text, or UI elements" |
| **Batch directions** | Generate one direction at a time for better consistency |
| **Fix scale issues** | "Character occupies exactly 60% of 96x96 canvas height" |

---

## 🔄 **Quick Reference: Frame Naming Convention**

```
Walk Front:  walk-front_00.png → walk-front_09.png
Walk Back:   walk-back_00.png  → walk-back_09.png
Walk Left:   walk-left_00.png  → walk-left_09.png
Walk Right:  walk-right_00.png → walk-right_09.png

Die:         die_00.png → die_04.png

Hurt:        hurt_00.png → hurt_07.png      [optional]
Attack:      attack_00.png → attack_07.png   [optional]
Idle:        idle_00.png → idle_09.png       [optional]
```

---

## 📝 **Usage Example**

```bash
# For a new "Goblin Bomber" enemy:

# 1. Run Prompt 1 with [ENEMY NAME] = "Goblin Bomber"
#    Description: "Bloated goblin carrying explosive barrels, fuse burning, maniacal grin"

# 2. Run Prompts 2-5 for each direction
#    (copy each prompt, replace [ENEMY NAME] with "Goblin Bomber")

# 3. Run Prompt 6 for death

# 4. Optionally Prompts 7-9

# 5. Save to assets-src/enemies/goblin-bomber/

# 6. ./scripts/prepare-assets.sh

# 7. Register in code (see integration steps above)

# 8. npm run dev → test!
```

---

*Save this file as `ENEMY_SPRITE_PROMPTS.md` in your project root for easy access.*