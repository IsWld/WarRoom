/**
 * What the player should do next, worked out from the country view. Each tab of the country
 * panel leads with its own items (UI rule R7), tabs show a count badge (R9, Zeigarnik), and the
 * overview lists them all.
 */
import type { CountryView } from '../../../engine/src/view.ts';

export type PanelTab =
  | 'Overview'
  | 'Focus'
  | 'Research'
  | 'Production'
  | 'Construction'
  | 'Diplomacy';

export interface NextAction {
  tab: PanelTab;
  text: string;
  /** Higher first. */
  priority: number;
}

export function nextActions(v: CountryView): NextAction[] {
  const out: NextAction[] = [];
  if (v.pendingEvents.length > 0)
    out.push({ tab: 'Overview', text: 'An event is waiting for your answer', priority: 100 });
  for (const leader of v.diplomacy.invites)
    out.push({
      tab: 'Diplomacy',
      text: `Answer the faction invitation from ${leader}`,
      priority: 80,
    });
  if (!v.focus && v.availableFocuses.length > 0)
    out.push({
      tab: 'Focus',
      text: `Pick a national focus (${v.availableFocuses.length} available)`,
      priority: 70,
    });
  const emptySlots = v.research.filter((r) => r === null).length;
  if (emptySlots > 0 && v.availableTechs.length > 0)
    out.push({
      tab: 'Research',
      text: `${emptySlots} research slot${emptySlots > 1 ? 's' : ''} empty`,
      priority: 60,
    });
  const assigned = v.lines.reduce((n, l) => n + l.factories, 0);
  const idle = v.industry.military - assigned;
  if (idle > 0)
    out.push({
      tab: 'Production',
      text: `${idle} military ${idle > 1 ? 'factories' : 'factory'} idle`,
      priority: 50,
    });
  if (v.industry.construction > 0 && v.construction.length === 0 && v.buildable.length > 0)
    out.push({ tab: 'Construction', text: 'Construction queue is empty', priority: 40 });
  for (const g of v.diplomacy.warGoals)
    if (!v.diplomacy.wars.includes(g.target))
      out.push({ tab: 'Diplomacy', text: `War goal ready against ${g.target}`, priority: 30 });
  const affordable = v.decisions.filter((d) => d.available).length;
  if (affordable > 0)
    out.push({
      tab: 'Overview',
      text: `${affordable} decision${affordable > 1 ? 's' : ''} available`,
      priority: 10,
    });
  return out.sort((a, b) => b.priority - a.priority);
}

/** Count of open items per tab, for the tab badges. */
export function tabBadges(actions: readonly NextAction[]): Map<PanelTab, number> {
  const m = new Map<PanelTab, number>();
  for (const a of actions) m.set(a.tab, (m.get(a.tab) ?? 0) + 1);
  return m;
}
