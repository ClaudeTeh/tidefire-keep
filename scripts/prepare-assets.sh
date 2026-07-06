#!/bin/bash
# Exports downscaled runtime PNGs from assets-src/ into public/assets/.
# public/assets/ is generated output — gitignored, rebuilt by re-running this.
# Uses macOS sips (no extra deps). Frame counts are halved (every 2nd frame)
# to keep texture memory and load time sane.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/assets-src"
OUT="$ROOT/public/assets"

rm -rf "$OUT"
mkdir -p "$OUT"

# copy_seq <src-dir> <out-dir> <out-prefix> <max-px> [step]
# Copies every `step`-th PNG (sorted) from src-dir, resized to max-px.
copy_seq() {
  local src="$1" out="$2" prefix="$3" px="$4" step="${5:-2}"
  mkdir -p "$out"
  local i=0 n=0
  while IFS= read -r f; do
    if (( i % step == 0 )); then
      local dest
      dest=$(printf '%s/%s_%02d.png' "$out" "$prefix" "$n")
      cp "$f" "$dest"
      sips -Z "$px" "$dest" >/dev/null
      n=$((n+1))
    fi
    i=$((i+1))
  done < <(find "$src" -maxdepth 1 -name '*.png' | sort)
  echo "  $prefix: $n frames"
}

# copy_one <src-file> <out-file> <max-px>
copy_one() {
  cp "$1" "$2"
  sips -Z "$3" "$2" >/dev/null
}

# ---------- enemies ----------
enemy() {
  local srcdir="$1" outname="$2" px="$3"
  echo "enemy: $outname"
  local seq="$srcdir/PNG/PNG Sequences"
  copy_seq "$seq/Front - Walking" "$OUT/enemies/$outname" "walk-down" "$px"
  copy_seq "$seq/Back - Walking"  "$OUT/enemies/$outname" "walk-up" "$px"
  copy_seq "$seq/Left - Walking"  "$OUT/enemies/$outname" "walk-left" "$px"
  copy_seq "$seq/Right - Walking" "$OUT/enemies/$outname" "walk-right" "$px"
  copy_seq "$seq/Dying"           "$OUT/enemies/$outname" "die" "$px"
}
enemy "$SRC/enemies/goblin/Male Goblin"   "goblin-male"   96
enemy "$SRC/enemies/goblin/Female Goblin" "goblin-female" 96
enemy "$SRC/enemies/goblin/Chief Goblin"  "goblin-chief"  96
enemy "$SRC/enemies/boss/Giant Goblin"    "boss-giant"    160
enemy "$SRC/enemies/boss/Viking Leader"   "boss-viking"   160
enemy "$SRC/enemies/boss/Caveman Boss"    "boss-caveman"  160

# ---------- tower projectile VFX (magic pack) ----------
magic() {
  local pack="$1" outname="$2"
  echo "magic: $outname"
  copy_seq "$SRC/towers/$pack/PNG" "$OUT/vfx" "$outname" 96 1
}
magic "fire/magic/Fire Arrow"  "fire-arrow"
magic "fire/magic/Fire Ball"   "fire-ball"
magic "fire/magic/Fire Spell"  "fire-spell"
magic "water/magic/Water Arrow" "water-arrow"
magic "water/magic/Water Ball"  "water-ball"
magic "water/magic/Water Spell" "water-spell"

# ---------- effects packs (frame dirs vary in case: png/Png/image/Image) ----------
fx() {
  local vardir="$1" outname="$2"
  local frames
  frames=$(find "$vardir" -maxdepth 1 -type d \( -iname png -o -iname image -o -iname images \) | sort | head -1)
  if [ -z "$frames" ]; then echo "  WARN no frame dir in $vardir"; return; fi
  echo "fx: $outname (from ${frames#$SRC/})"
  copy_seq "$frames" "$OUT/vfx" "$outname" 96 2
}
fx "$SRC/towers/fire/effects/flame2"   "burn"
fx "$SRC/towers/water/effects/water2"  "splash"
fx "$SRC/towers/slash/effects/slash"   "slash-1"
fx "$SRC/towers/slash/effects/slash3"  "slash-2"
fx "$SRC/towers/slash/effects/slash6"  "slash-3"

# ---------- terrain tiles ----------
echo "terrain"
mkdir -p "$OUT/terrain"
T="$SRC/terrain/poison-swamp/PNG"
for n in 01 03 07 09 10 12 14 16 18 20 22 23 24 26 43 52; do
  copy_one "$T/Top-Down Poisonous Swamp_Ground $n.png" "$OUT/terrain/ground-$n.png" 64
done

# ---------- props ----------
echo "props"
mkdir -p "$OUT/props"
copy_one "$T/Top-Down Poisonous Swamp_Prop - House.png"          "$OUT/props/house.png" 128
copy_one "$T/Top-Down Poisonous Swamp_Prop - Cave Enterance.png" "$OUT/props/cave-entrance.png" 128
copy_one "$T/Top-Down Poisonous Swamp_Prop - Boulder 1.png"      "$OUT/props/boulder.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Bushes 1.png"       "$OUT/props/bush.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Rock 1.png"         "$OUT/props/rock.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Water Plant 1.png"  "$OUT/props/water-plant.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Shrub Swamp 1.png"  "$OUT/props/shrub.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Rafflesia.png"      "$OUT/props/rafflesia.png" 72
copy_one "$T/Top-Down Poisonous Swamp_Prop - Danger Sign.png"    "$OUT/props/danger-sign.png" 72

C="$SRC/props/cave-objects/PNG/Objects_separately/64"
copy_one "$C/Blue-green_crystal_dark_shadow1.png" "$OUT/props/crystal-1.png" 72
copy_one "$C/Blue-green_crystal_dark_shadow2.png" "$OUT/props/crystal-2.png" 72
copy_one "$C/Bonefire_dark_shadow.png"            "$OUT/props/bonfire.png" 72
copy_one "$C/caveman_statue_dark_shadow1.png"     "$OUT/props/statue.png" 72
copy_one "$SRC/props/cave-objects/PNG/Objects_separately/128/magic_circle_dark_shadow.png" "$OUT/props/magic-circle.png" 96

R="$SRC/props/rocky-area/PNG/Objects_separately"
copy_one "$R/Black_mushrooms1_ground_shadow.png"     "$OUT/props/mushrooms.png" 72
copy_one "$R/Dragon_bones_full_ground_shadow.png"    "$OUT/props/dragon-bones.png" 96
copy_one "$R/Cave_entrance1_ground_shadow.png"       "$OUT/props/rocky-cave.png" 96

# ---------- HUD icons ----------
echo "icons"
mkdir -p "$OUT/icons"
I="$SRC/towers/icons/PNG"
copy_one "$I/Icons_Fire Arrow.png"  "$OUT/icons/fire.png" 64
copy_one "$I/Icons_Water Arrow.png" "$OUT/icons/water.png" 64
# slash tower icon: first slash frame as icon
sl=$(find "$SRC/towers/slash/effects/slash" -maxdepth 2 -iname '*.png' -ipath '*png*' | sort | head -1)
copy_one "$sl" "$OUT/icons/slash.png" 64

echo
echo "total size: $(du -sh "$OUT" | cut -f1)"
echo "file count: $(find "$OUT" -name '*.png' | wc -l | tr -d ' ')"
