import { describe, expect, it } from 'vitest';
import { Economy } from '../src/sim/economy';

describe('Economy', () => {
  it('canAfford is inclusive at the boundary', () => {
    const eco = new Economy(100, 20);
    expect(eco.canAfford(100)).toBe(true);
    expect(eco.canAfford(101)).toBe(false);
  });

  it('spend deducts on success and refuses without deducting on failure', () => {
    const eco = new Economy(50, 20);
    expect(eco.spend(30)).toBe(true);
    expect(eco.gold).toBe(20);
    expect(eco.spend(21)).toBe(false);
    expect(eco.gold).toBe(20);
  });

  it('earn adds gold', () => {
    const eco = new Economy(10, 20);
    eco.earn(15);
    expect(eco.gold).toBe(25);
  });

  it('loseLives floors at zero', () => {
    const eco = new Economy(0, 3);
    eco.loseLives(2);
    expect(eco.lives).toBe(1);
    eco.loseLives(5);
    expect(eco.lives).toBe(0);
  });

  it('sellRefund is floor(invested * 0.7)', () => {
    const eco = new Economy(0, 0);
    expect(eco.sellRefund(100)).toBe(70);
    expect(eco.sellRefund(45)).toBe(31); // 31.5 floored
    expect(eco.sellRefund(150)).toBe(105);
    expect(eco.sellRefund(0)).toBe(0);
  });
});
