import { describe, expect, it } from 'vitest';
import { PathGrid } from '../src/sim/PathGrid';
import { MAPS, MAP_SWAMP } from '../src/config/maps';
import type { Cell } from '../src/core/types';

const sameCell = (a: Cell, b: Cell) => a.col === b.col && a.row === b.row;

describe('map definitions', () => {
  it.each(MAPS.map((m) => [m.id, m] as const))('%s has a valid initial path', (_id, map) => {
    const grid = new PathGrid(map);
    const path = grid.pathFromSpawn();
    expect(path).not.toBeNull();
    expect(path![0]).toEqual(map.spawn);
    expect(path![path!.length - 1]).toEqual(map.outpost);
  });

  it.each(MAPS.map((m) => [m.id, m] as const))(
    '%s: blocked cells never overlap spawn/outpost and stay in bounds',
    (_id, map) => {
      for (const b of map.blocked) {
        expect(sameCell(b, map.spawn)).toBe(false);
        expect(sameCell(b, map.outpost)).toBe(false);
        expect(b.col).toBeGreaterThanOrEqual(0);
        expect(b.col).toBeLessThan(map.cols);
        expect(b.row).toBeGreaterThanOrEqual(0);
        expect(b.row).toBeLessThan(map.rows);
      }
      expect(map.blocked.length).toBeGreaterThanOrEqual(8);
      expect(map.blocked.length).toBeLessThanOrEqual(20);
    },
  );

  it.each(MAPS.map((m) => [m.id, m] as const))(
    '%s: decor sits on blocked cells and references known props',
    (_id, map) => {
      const props = [
        'house.png', 'cave-entrance.png', 'boulder.png', 'bush.png', 'rock.png',
        'water-plant.png', 'shrub.png', 'rafflesia.png', 'danger-sign.png',
        'crystal-1.png', 'crystal-2.png', 'bonfire.png', 'statue.png',
        'magic-circle.png', 'mushrooms.png', 'dragon-bones.png', 'rocky-cave.png',
      ];
      for (const d of map.decor) {
        expect(props).toContain(d.key);
        expect(map.blocked.some((b) => sameCell(b, d.cell))).toBe(true);
      }
    },
  );

  it('wave counts are 15 / 15 / 20 with bosses on every 5th wave', () => {
    expect(MAPS.map((m) => m.waves.length)).toEqual([15, 15, 20]);
    const cycle = ['boss-giant', 'boss-viking', 'boss-caveman'];
    for (const map of MAPS) {
      map.waves.forEach((wave, i) => {
        const n = i + 1;
        if (n % 5 === 0) {
          expect(wave.boss).toBe(cycle[(n / 5 - 1) % 3]);
        } else {
          expect(wave.boss).toBeUndefined();
        }
      });
    }
  });
});

describe('PathGrid', () => {
  it('finds a 4-directional path (no diagonals)', () => {
    const grid = new PathGrid(MAP_SWAMP);
    const path = grid.pathFromSpawn()!;
    for (let i = 1; i < path.length; i++) {
      const dc = Math.abs(path[i].col - path[i - 1].col);
      const dr = Math.abs(path[i].row - path[i - 1].row);
      expect(dc + dr).toBe(1);
    }
  });

  it('canPlace rejects occupied cells', () => {
    const grid = new PathGrid(MAP_SWAMP);
    const cell = { col: 3, row: 3 };
    expect(grid.canPlace(cell)).toEqual({ ok: true });
    grid.occupy(cell);
    expect(grid.canPlace(cell)).toEqual({ ok: false, reason: 'occupied' });
  });

  it('canPlace rejects terrain-blocked cells, spawn, and outpost', () => {
    const grid = new PathGrid(MAP_SWAMP);
    expect(grid.canPlace(MAP_SWAMP.blocked[0]).reason).toBe('blocked');
    expect(grid.canPlace(MAP_SWAMP.spawn).reason).toBe('blocked');
    expect(grid.canPlace(MAP_SWAMP.outpost).reason).toBe('blocked');
    expect(grid.canPlace({ col: -1, row: 0 }).reason).toBe('blocked');
  });

  it('walling off the spawn returns would-block-path', () => {
    const grid = new PathGrid(MAP_SWAMP);
    // Wall column 1 except the spawn row; each placement must be legal.
    for (let row = 0; row < MAP_SWAMP.rows; row++) {
      if (row === MAP_SWAMP.spawn.row) continue;
      expect(grid.canPlace({ col: 1, row }).ok).toBe(true);
      grid.occupy({ col: 1, row });
    }
    // Sealing the last gap would strand the spawn.
    const result = grid.canPlace({ col: 1, row: MAP_SWAMP.spawn.row });
    expect(result).toEqual({ ok: false, reason: 'would-block-path' });
    // ...and the rejected trial must not corrupt the live grid.
    expect(grid.pathFromSpawn()).not.toBeNull();
  });

  it('re-paths around a newly occupied cell', () => {
    const grid = new PathGrid(MAP_SWAMP);
    const before = grid.pathFromSpawn()!;
    const mid = before[Math.floor(before.length / 2)];
    grid.occupy(mid);
    const after = grid.pathFromSpawn()!;
    expect(after.some((c) => sameCell(c, mid))).toBe(false);
  });

  it('free() makes an occupied cell buildable again', () => {
    const grid = new PathGrid(MAP_SWAMP);
    const cell = { col: 8, row: 8 };
    grid.occupy(cell);
    expect(grid.isFree(cell)).toBe(false);
    grid.free(cell);
    expect(grid.isFree(cell)).toBe(true);
    // freeing a terrain-blocked cell must not make it walkable
    grid.free(MAP_SWAMP.blocked[0]);
    expect(grid.isFree(MAP_SWAMP.blocked[0])).toBe(false);
  });

  it('findPath from a cell to itself yields a single-cell path', () => {
    const grid = new PathGrid(MAP_SWAMP);
    expect(grid.findPath({ col: 2, row: 2 }, { col: 2, row: 2 })).toEqual([{ col: 2, row: 2 }]);
  });
});
