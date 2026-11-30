/**
 * Tips in context (UI rules R12, R13): each tip shows once, the first time its situation comes
 * up, instead of a tutorial up front. Seen tips are remembered in this browser only.
 */
import type { CountryView } from '../../../engine/src/view.ts';

const KEY = 'warroom.tips.seen';

function load(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function save(seen: Set<string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...seen]));
  } catch {
    // Storage can be unavailable (private mode); tips then show once per session.
  }
}

export interface TipRule {
  id: string;
  text: string;
  when(view: CountryView): boolean;
}

/** Content of the tips, in the order they are checked. Comparisons follow R13. */
export const TIPS: TipRule[] = [
  {
    id: 'panel',
    text: 'The country panel (C) lists what needs doing next. Auto buttons hand any part of the economy to the AI.',
    when: () => true,
  },
  {
    id: 'full_screen',
    text: 'Press F (or ⤢ in the panel) to open the panel full screen, with the whole focus tree. Esc goes back to the map.',
    when: () => true,
  },
  {
    id: 'event',
    text: 'Events pause the game until you choose an answer.',
    when: (v) => v.pendingEvents.length > 0,
  },
  {
    id: 'war',
    text: 'You are at war. Zoom in to see armies: click your counters, then right-click land to move them.',
    when: (v) => v.diplomacy.wars.length > 0,
  },
  {
    id: 'war_goal',
    text: 'A war goal is like a reason the world accepts for war. Declare war from the Diplomacy tab.',
    when: (v) => v.diplomacy.warGoals.length > 0,
  },
  {
    id: 'manpower',
    text: 'Manpower is running low. Training and reinforcements draw on it; national focuses and decisions can add more.',
    when: (v) => v.manpower < 20000,
  },
];

export function createTips(show: (text: string) => void): (view: CountryView | null) => void {
  const seen = load();
  return (view) => {
    if (!view) return;
    for (const tip of TIPS) {
      if (seen.has(tip.id) || !tip.when(view)) continue;
      seen.add(tip.id);
      save(seen);
      show(tip.text);
      return; // one tip at a time
    }
  };
}
