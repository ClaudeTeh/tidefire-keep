// Grid pathfinding wrapper around easystar.js. Single source of truth for
// cell walkability/occupancy. Pure TS — runs in Node for Vitest.

import { js as EasyStarJs } from 'easystarjs';
import type { Cell, MapDef, PlacementResult } from '../core/types';

const WALKABLE = 0;
const UNWALKABLE = 1;

function key(cell: Cell): string {
  return `${cell.col},${cell.row}`;
}

export class PathGrid {
  private readonly map: MapDef;
  /** grid[row][col]: WALKABLE or UNWALKABLE (terrain + towers) */
  private readonly grid: number[][];
  private readonly blockedSet: Set<string>;
  private readonly occupiedSet = new Set<string>();
  private readonly star: InstanceType<typeof EasyStarJs>;

  constructor(map: MapDef) {
    this.map = map;
    this.blockedSet = new Set(map.blocked.map(key));
    this.grid = [];
    for (let row = 0; row < map.rows; row++) {
      const line: number[] = [];
      for (let col = 0; col < map.cols; col++) {
        line.push(this.blockedSet.has(key({ col, row })) ? UNWALKABLE : WALKABLE);
      }
      this.grid.push(line);
    }
    this.star = new EasyStarJs();
    this.star.enableSync();
    this.star.setAcceptableTiles([WALKABLE]);
    // 4-directional only: diagonals are disabled by default and never enabled.
  }

  private inBounds(cell: Cell): boolean {
    return cell.col >= 0 && cell.col < this.map.cols && cell.row >= 0 && cell.row < this.map.rows;
  }

  private isEndpoint(cell: Cell): boolean {
    const { spawn, outpost } = this.map;
    return (
      (cell.col === spawn.col && cell.row === spawn.row) ||
      (cell.col === outpost.col && cell.row === outpost.row)
    );
  }

  /** Mark a cell as occupied by a tower. */
  occupy(cell: Cell): void {
    this.occupiedSet.add(key(cell));
    this.grid[cell.row][cell.col] = UNWALKABLE;
  }

  /** Free a previously occupied cell (tower sold). Terrain stays blocked. */
  free(cell: Cell): void {
    this.occupiedSet.delete(key(cell));
    if (!this.blockedSet.has(key(cell))) {
      this.grid[cell.row][cell.col] = WALKABLE;
    }
  }

  isOccupied(cell: Cell): boolean {
    return this.occupiedSet.has(key(cell));
  }

  isBlocked(cell: Cell): boolean {
    return this.blockedSet.has(key(cell));
  }

  /** Buildable: in bounds, not terrain-blocked, not occupied, not spawn/outpost. */
  isFree(cell: Cell): boolean {
    return (
      this.inBounds(cell) &&
      !this.blockedSet.has(key(cell)) &&
      !this.occupiedSet.has(key(cell)) &&
      !this.isEndpoint(cell)
    );
  }

  /**
   * Placement validation: rejects occupied/blocked cells, then runs a
   * trial-grid A* — placing here must still leave a spawn->outpost path.
   */
  canPlace(cell: Cell): PlacementResult {
    if (!this.inBounds(cell) || this.blockedSet.has(key(cell)) || this.isEndpoint(cell)) {
      return { ok: false, reason: 'blocked' };
    }
    if (this.occupiedSet.has(key(cell))) {
      return { ok: false, reason: 'occupied' };
    }
    // Trial: temporarily block the cell and check the main path survives.
    this.grid[cell.row][cell.col] = UNWALKABLE;
    const path = this.search(this.map.spawn, this.map.outpost);
    this.grid[cell.row][cell.col] = WALKABLE;
    if (path === null) {
      return { ok: false, reason: 'would-block-path' };
    }
    return { ok: true };
  }

  /** Synchronous A* (4-directional). Returns cells including `from`, or null. */
  findPath(from: Cell, to: Cell): Cell[] | null {
    if (!this.inBounds(from) || !this.inBounds(to)) return null;
    return this.search(from, to);
  }

  /** Convenience: current spawn -> outpost path. */
  pathFromSpawn(): Cell[] | null {
    return this.search(this.map.spawn, this.map.outpost);
  }

  private search(from: Cell, to: Cell): Cell[] | null {
    // With enableSync(), the callback fires synchronously — either directly
    // inside findPath (trivial/unreachable cases) or inside calculate().
    let result: Cell[] | null = null;
    let called = false;
    this.star.setGrid(this.grid);
    this.star.findPath(from.col, from.row, to.col, to.row, (path) => {
      called = true;
      result = path === null ? null : path.map((p) => ({ col: p.x, row: p.y }));
    });
    if (!called) this.star.calculate();
    // Same-cell start/end yields []; normalize to a single-cell path.
    if (result !== null && (result as Cell[]).length === 0) {
      return [{ col: from.col, row: from.row }];
    }
    return result;
  }
}
