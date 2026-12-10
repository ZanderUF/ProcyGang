/**
 * Structural queries on an organization. Shared by the engine (to apply the
 * organization effects during a run) and the UI (to show their size while
 * editing). Pure functions, no randomness.
 */
import type { Group, Organization, Person } from './types';

export function groupById(org: Organization, id: string): Group | undefined {
  return org.groups.find((g) => g.id === id);
}

export function rootGroup(org: Organization): Group | undefined {
  return org.groups.find((g) => g.parentId === null);
}

/** Number of edges from the group up to the root. Root = 0. Cycles and orphans stop the climb. */
export function groupDepth(org: Organization, groupId: string): number {
  let depth = 0;
  const seen = new Set<string>();
  let g = groupById(org, groupId);
  while (g && g.parentId !== null && !seen.has(g.id)) {
    seen.add(g.id);
    g = groupById(org, g.parentId);
    depth++;
  }
  return depth;
}

/**
 * How connected two people are, which sets the hand-off cost between them.
 *   0   same person, or same primary group: no hand-off cost
 *   0.5 linked only through a second lead (a matrix project team): half cost
 *   1   unconnected groups: full cost
 */
export function handoffFactor(a: Person, b: Person): 0 | 0.5 | 1 {
  if (a.id === b.id || a.groupId === b.groupId) return 0;
  const a2 = a.secondLeadGroupId;
  const b2 = b.secondLeadGroupId;
  if (a2 && (a2 === b.groupId || a2 === b2)) return 0.5;
  if (b2 && b2 === a.groupId) return 0.5;
  return 1;
}

/**
 * Number of approval levels a gate needs for work done by this person.
 * One level for their own lead, plus one for each step up the reporting line
 * until a group that can approve gates (the root always can), plus one more
 * if they have a second lead who must also agree.
 *
 *   product team that can approve its own gates  -> 1
 *   function group under the head of engineering -> 2
 *   the same with a second (project) lead        -> 3
 */
export function approvalLevels(org: Organization, person: Person): number {
  let levels = 1;
  const seen = new Set<string>();
  let g = groupById(org, person.groupId);
  while (g && g.parentId !== null && !g.canApproveGates && !seen.has(g.id)) {
    seen.add(g.id);
    g = groupById(org, g.parentId);
    levels++;
  }
  if (hasTwoLeads(person)) levels++;
  return levels;
}

/** True when the person has a second lead in a group other than their primary one. */
export function hasTwoLeads(person: Person): boolean {
  return Boolean(person.secondLeadGroupId) && person.secondLeadGroupId !== person.groupId;
}

/**
 * Fraction of a full-time person actually available to the project:
 * allocation, less the switching cost if they answer to two leads.
 * The switching cost is read as a fraction in 0..1 (values outside are
 * clamped, a non-number is 0); the result is never below 0.01 and never above 1.
 */
export function effectiveCapacity(person: Person, switchingCost: number): number {
  const cost = Number.isFinite(switchingCost) ? Math.min(1, Math.max(0, switchingCost)) : 0;
  const loss = hasTwoLeads(person) ? cost : 0;
  const allocation = Number.isFinite(person.allocation) ? Math.min(1, Math.max(0, person.allocation)) : 0;
  return Math.max(0.01, allocation * (1 - loss));
}
