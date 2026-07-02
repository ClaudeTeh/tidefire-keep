// Gold and lives bookkeeping. Pure, no side effects beyond its own state.

export class Economy {
  gold: number;
  lives: number;

  constructor(startingGold: number, startingLives: number) {
    this.gold = startingGold;
    this.lives = startingLives;
  }

  canAfford(amount: number): boolean {
    return this.gold >= amount;
  }

  /** Deducts gold. Returns false (and deducts nothing) if unaffordable. */
  spend(amount: number): boolean {
    if (!this.canAfford(amount)) return false;
    this.gold -= amount;
    return true;
  }

  earn(amount: number): void {
    this.gold += amount;
  }

  /** Lives never go below 0. */
  loseLives(count: number): void {
    this.lives = Math.max(0, this.lives - count);
  }

  /** Sell refund: 70% of total invested gold, rounded down. */
  sellRefund(invested: number): number {
    return Math.floor(invested * 0.7);
  }
}
