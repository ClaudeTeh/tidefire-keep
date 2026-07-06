// DOM HUD controller. All interactive chrome lives in index.html's skeleton;
// this module fills it, wires callbacks, and swaps sections per phase.
// Text updates are diffed so the 100ms refresh loop never churns the DOM.

import type { EnemyKind, TargetPriority, TowerBranchId, TowerKind } from '../core/types';
import { TOWERS } from '../config/towers';
import { TOWER_KINDS } from './assets';
import { isMuted, toggleMuted, unlockAudio } from './sfx';

const ENEMY_SHORT: Record<EnemyKind, string> = {
  'goblin-male': 'Grunt',
  'goblin-female': 'Skirmisher',
  'goblin-chief': 'Chief',
  'flying-goblin': 'Vulture Rider',
  'goblin-shaman': 'Shaman',
  'armored-crusader': 'Armored',
  'goblin-trapper': 'Trapper',
  'boss-giant': 'Giant Goblin',
  'boss-viking': 'Viking Leader',
  'boss-caveman': 'Caveman Boss',
};

const PRIORITY_LABEL: Record<TargetPriority, string> = {
  first: 'First',
  last: 'Last',
  strongest: 'Strongest',
};

export interface GameHudCallbacks {
  onBuild(kind: TowerKind): void;
  onCallWave(): void;
  onToggleSpeed(): void;
  onTogglePause(): void;
  onUpgrade(): void;
  onChooseBranch(branch: TowerBranchId): void;
  onSell(): void;
  onPriority(): void;
  onRetry(): void;
  onMenu(): void;
  onSpell(spell: 'meteor' | 'reinforce' | null): void;
}

export interface HudStats {
  gold: number;
  lives: number;
  waveCurrent: number;
  waveTotal: number;
  preview: EnemyKind[] | null;
  speedLabel: string;
  paused: boolean;
  canCallWave: boolean;
}

export interface SelectionInfo {
  name: string;
  kind: TowerKind;
  tier: number;
  upgradeCost: number | null;
  affordable: boolean;
  refund: number;
  priority: TargetPriority;
  /** Active tier-3 specialization name, if chosen. */
  branchName?: string;
  /** Present only when the next upgrade is the tier2->3 branch choice. */
  branchChoice?: {
    a: { name: string; description: string; cost: number; affordable: boolean };
    b: { name: string; description: string; cost: number; affordable: boolean };
  };
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`HUD element #${id} missing`);
  return node as T;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function bumpOnChange(node: HTMLElement, next: number, prev: number | null): void {
  if (prev === null || next === prev) return;
  const cls = next > prev ? 'bump-up' : 'bump-down';
  node.classList.remove('bump-up', 'bump-down');
  // restart the CSS animation
  void node.offsetWidth;
  node.classList.add(cls);
}

class Hud {
  private lastGold: number | null = null;
  private lastLives: number | null = null;
  private lastPreviewText = '';
  private toastTimer: number | null = null;
  private waveBannerTimer: number | null = null;
  private activeBuild: TowerKind | null = null;
  private activeSpell: 'meteor' | 'reinforce' | null = null;
  private buildButtonsBuilt = false;

  private show(id: string, visible: boolean): void {
    el(id).classList.toggle('hidden', !visible);
  }

  // ---- menu ----

  showMenu(maps: { id: string; name: string; theme: string; waves: number }[], onSelect: (id: string) => void): void {
    this.show('hud-top', false);
    this.show('hud-bottom', false);
    this.show('result-overlay', false);
    this.show('menu-panel', true);
    const holder = el('map-buttons');
    holder.replaceChildren();
    maps.forEach((m, i) => {
      const btn = document.createElement('button');
      btn.className = 'map-btn';
      btn.dataset.testid = `map-${i + 1}`;
      btn.innerHTML = `<span>${m.name}</span><span class="map-sub">${m.theme} &middot; ${m.waves} waves</span>`;
      btn.onclick = () => onSelect(m.id);
      holder.appendChild(btn);
    });
  }

  // ---- in-game ----

  showGame(cb: GameHudCallbacks): void {
    this.show('menu-panel', false);
    this.show('result-overlay', false);
    this.show('hud-top', true);
    this.show('hud-bottom', true);
    this.setSelection(null);
    this.setBuildActive(null);
    this.setSpellActive(null);
    this.lastGold = null;
    this.lastLives = null;
    this.lastPreviewText = '';

    if (!this.buildButtonsBuilt) {
      this.buildButtonsBuilt = true;
      const holder = el('build-buttons');
      for (const kind of TOWER_KINDS) {
        const def = TOWERS[kind];
        const btn = document.createElement('button');
        btn.className = 'build-btn';
        btn.id = `build-${kind}`;
        btn.dataset.testid = `build-${kind}`;
        btn.innerHTML =
          `<img src="assets/icons/${kind}.png" alt="" />` +
          `<span class="bname">${def.name}</span>` +
          `<span class="bcost">${def.tiers[0].cost}g</span>`;
        holder.appendChild(btn);
      }
    }
    for (const kind of TOWER_KINDS) {
      el(`build-${kind}`).onclick = () => cb.onBuild(kind);
    }
    el('spell-meteor').onclick = () => {
      if (this.activeSpell === 'meteor') {
        cb.onSpell(null);
      } else {
        cb.onSpell('meteor');
      }
    };
    el('spell-reinforce').onclick = () => {
      if (this.activeSpell === 'reinforce') {
        cb.onSpell(null);
      } else {
        cb.onSpell('reinforce');
      }
    };
    el('call-wave').onclick = () => cb.onCallWave();
    el('speed-toggle').onclick = () => cb.onToggleSpeed();
    el('pause-toggle').onclick = () => cb.onTogglePause();
    const muteBtn = el('mute-toggle');
    muteBtn.textContent = isMuted() ? '🔇' : '🔊';
    muteBtn.onclick = () => {
      unlockAudio();
      muteBtn.textContent = toggleMuted() ? '🔇' : '🔊';
    };
    el('upgrade-tower').onclick = () => cb.onUpgrade();
    el('branch-a').onclick = () => cb.onChooseBranch('a');
    el('branch-b').onclick = () => cb.onChooseBranch('b');
    el('sell-tower').onclick = () => cb.onSell();
    el('priority-toggle').onclick = () => cb.onPriority();
    el('retry').onclick = () => cb.onRetry();
    el('back-to-menu').onclick = () => cb.onMenu();
  }

  setBuildActive(kind: TowerKind | null): void {
    if (this.activeBuild === kind) return;
    this.activeBuild = kind;
    for (const k of TOWER_KINDS) {
      el(`build-${k}`).classList.toggle('active', k === kind);
    }
  }

  setSpellActive(spell: 'meteor' | 'reinforce' | null): void {
    if (this.activeSpell === spell) return;
    this.activeSpell = spell;
    el('spell-meteor').classList.toggle('active', spell === 'meteor');
    el('spell-reinforce').classList.toggle('active', spell === 'reinforce');
  }

  setSpellCooldowns(meteorCdMs: number, reinforceCdMs: number): void {
    const metEl = el('cd-meteor');
    const reEl = el('cd-reinforce');
    
    if (meteorCdMs > 0) {
      setText(metEl, `${Math.ceil(meteorCdMs / 1000)}s`);
      metEl.classList.remove('hidden');
    } else {
      setText(metEl, '');
      metEl.classList.add('hidden');
    }

    if (reinforceCdMs > 0) {
      setText(reEl, `${Math.ceil(reinforceCdMs / 1000)}s`);
      reEl.classList.remove('hidden');
    } else {
      setText(reEl, '');
      reEl.classList.add('hidden');
    }
  }

  setStats(s: HudStats): void {
    const gold = el('hud-gold');
    const lives = el('hud-lives');
    bumpOnChange(gold, s.gold, this.lastGold);
    bumpOnChange(lives, s.lives, this.lastLives);
    setText(gold, String(s.gold));
    setText(lives, String(s.lives));
    this.lastGold = s.gold;
    this.lastLives = s.lives;
    setText(el('hud-wave'), `${s.waveCurrent}/${s.waveTotal}`);

    const speedBtn = el('speed-toggle');
    setText(speedBtn, `Speed ${s.speedLabel}`);
    setText(el('pause-toggle'), s.paused ? 'Resume' : 'Pause');

    const callBtn = el<HTMLButtonElement>('call-wave');
    callBtn.disabled = !s.canCallWave;
    setText(callBtn, s.waveCurrent === 0 ? 'Start Wave' : 'Call Wave');

    this.setPreview(s.preview);
  }

  private setPreview(preview: EnemyKind[] | null): void {
    const holder = el('wave-preview');
    if (!preview) {
      if (this.lastPreviewText !== 'final') {
        this.lastPreviewText = 'final';
        holder.replaceChildren(document.createTextNode('Final wave — hold the line!'));
      }
      return;
    }
    const counts = new Map<EnemyKind, number>();
    for (const k of preview) counts.set(k, (counts.get(k) ?? 0) + 1);
    const signature = [...counts.entries()].map(([k, n]) => `${k}:${n}`).join(',');
    if (signature === this.lastPreviewText) return;
    this.lastPreviewText = signature;
    holder.replaceChildren(document.createTextNode('Next: '));
    for (const [kind, n] of counts) {
      const chip = document.createElement('span');
      chip.className = kind.startsWith('boss-') ? 'chip boss' : 'chip';
      chip.textContent = `${n}× ${ENEMY_SHORT[kind]}`;
      holder.appendChild(chip);
    }
  }

  setSelection(info: SelectionInfo | null): void {
    const panel = el('tower-panel');
    if (!info) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');
    setText(el('tp-name'), info.name);
    setText(el('tp-tier'), info.branchName ? `Tier ${info.tier} / 3 — ${info.branchName}` : `Tier ${info.tier} / 3`);
    const up = el<HTMLButtonElement>('upgrade-tower');
    const choice = el('branch-choice');
    if (info.branchChoice) {
      up.classList.add('hidden');
      choice.classList.remove('hidden');
      for (const id of ['a', 'b'] as const) {
        const b = info.branchChoice[id];
        const btn = el<HTMLButtonElement>(`branch-${id}`);
        btn.innerHTML =
          `<span class="bn-name">${b.name}</span>` +
          `<span class="bn-desc">${b.description}</span>` +
          `<span class="bn-cost">${b.cost}g</span>`;
        btn.disabled = !b.affordable;
      }
    } else {
      choice.classList.add('hidden');
      up.classList.remove('hidden');
      if (info.upgradeCost === null) {
        setText(up, 'Max Tier');
        up.disabled = true;
      } else {
        setText(up, `Upgrade (${info.upgradeCost}g)`);
        up.disabled = !info.affordable;
      }
    }
    setText(el('sell-tower'), `Sell (+${info.refund}g)`);
    setText(el('priority-toggle'), `Target: ${PRIORITY_LABEL[info.priority]}`);
  }

  // ---- overlays ----

  showResult(won: boolean, mapName: string, wave: number, total: number): void {
    const banner = el('result-banner');
    banner.textContent = won ? 'Victory!' : 'Defeat';
    banner.classList.toggle('win', won);
    banner.classList.toggle('lose', !won);
    setText(
      el('result-sub'),
      won
        ? `${mapName} held through all ${total} waves.`
        : `${mapName} fell on wave ${wave} of ${total}.`,
    );
    this.show('result-overlay', true);
  }

  hideResult(): void {
    this.show('result-overlay', false);
  }

  toast(message: string): void {
    const node = el('toast');
    node.textContent = message;
    node.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => node.classList.add('hidden'), 1500);
  }

  waveBanner(waveNumber: number, hasBoss: boolean): void {
    const node = el('wave-banner');
    node.textContent = hasBoss ? `WAVE ${waveNumber} — BOSS INCOMING` : `WAVE ${waveNumber}`;
    node.classList.remove('hidden');
    node.classList.toggle('boss', hasBoss);
    // reflow so re-triggering the transition restarts the fade even if
    // called again before the previous banner finished.
    void node.offsetWidth;
    node.classList.add('show');
    if (this.waveBannerTimer !== null) window.clearTimeout(this.waveBannerTimer);
    this.waveBannerTimer = window.setTimeout(() => {
      node.classList.remove('show');
      window.setTimeout(() => node.classList.add('hidden'), 400);
    }, 1400);
  }

  showBootError(failures: string[]): void {
    const node = el('boot-error');
    node.replaceChildren();
    const h = document.createElement('h2');
    h.textContent = 'Failed to load game assets';
    const p = document.createElement('div');
    p.textContent = `${failures.length} file(s) could not be loaded:`;
    const pre = document.createElement('pre');
    pre.textContent = failures.slice(0, 20).join('\n');
    node.append(h, p, pre);
    node.classList.remove('hidden');
  }
}

export const hud = new Hud();
