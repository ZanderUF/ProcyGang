/**
 * Pure, immutable edits to a scenario's organization. Edits that change the
 * structure mark the organization as 'custom' (no longer a preset).
 */
import type { Group, GroupKind, OrgEffects, Organization, Person, Scenario } from '../../engine/types';
import { DEFAULT_GROUP_CAN_APPROVE_GATES, DEFAULT_PERSON, FALLBACK_SKILL, markManual, newId } from '../../model';

function withOrg(s: Scenario, org: Organization, structural: boolean): Scenario {
  return { ...s, org: structural ? { ...org, preset: 'custom' } : org };
}

/** Fields of a person that do not change the structure (presets keep them). */
const IDENTITY_FIELDS: readonly (keyof Person)[] = ['name', 'level', 'variability', 'errorFactor', 'costPerDay'];

/** Fields of a person whose source is recorded (see `Scenario.sources`). */
const INPUT_FIELDS: readonly (keyof Person)[] = ['level', 'variability', 'errorFactor', 'allocation', 'costPerDay'];

export function patchPerson(s: Scenario, id: string, patch: Partial<Omit<Person, 'id'>>): Scenario {
  const current = s.org.people.find((p) => p.id === id);
  if (!current) return s;
  const keys = Object.keys(patch) as (keyof Person)[];
  if (keys.every((k) => patch[k as keyof typeof patch] === current[k])) return s;
  const structural = keys.some((k) => !IDENTITY_FIELDS.includes(k));
  const people = s.org.people.map((p) => (p.id === id ? { ...p, ...patch } : p));
  // The numbers of a person are model inputs with a recorded source; a changed one is now a manual entry.
  const inputs = keys.filter((k) => INPUT_FIELDS.includes(k) && patch[k as keyof typeof patch] !== current[k]);
  return markManual(
    withOrg(s, { ...s.org, people }, structural),
    inputs.map((k) => `org.people.${id}.${k}`),
  );
}

/** Set the strength of one organization effect, and record it as a manual entry. */
export function setEffect(s: Scenario, key: keyof OrgEffects, value: number): Scenario {
  if (s.effects[key] === value) return s;
  return markManual({ ...s, effects: { ...s.effects, [key]: value } }, [`org.effects.${key}`]);
}

/**
 * Move a person to another primary group. `secondLead`: a group id sets the
 * second lead, null removes it, undefined keeps it (unless it is the new
 * primary group, in which case it is removed).
 */
export function movePerson(s: Scenario, id: string, groupId: string, secondLead?: string | null): Scenario {
  const current = s.org.people.find((p) => p.id === id);
  if (!current || !s.org.groups.some((g) => g.id === groupId)) return s;
  let second = secondLead === undefined ? (current.secondLeadGroupId ?? null) : secondLead;
  if (second === groupId) second = null;
  if (current.groupId === groupId && (current.secondLeadGroupId ?? null) === second) return s;
  return patchPerson(s, id, { groupId, secondLeadGroupId: second });
}

export function addPerson(s: Scenario, groupId: string, secondLead: string | null): { scenario: Scenario; id: string } {
  const inGroup = s.org.people.filter((p) => p.groupId === groupId);
  const skill = inGroup[0]?.skill ?? s.org.people[0]?.skill ?? FALLBACK_SKILL;
  const label = skill.charAt(0).toUpperCase() + skill.slice(1);
  const names = new Set(s.org.people.map((p) => p.name));
  let n = s.org.people.filter((p) => p.skill === skill).length + 1;
  while (names.has(`${label} ${n}`)) n++;
  const person: Person = {
    id: newId('p'),
    name: `${label} ${n}`,
    skill,
    level: DEFAULT_PERSON.level,
    variability: DEFAULT_PERSON.variability,
    errorFactor: DEFAULT_PERSON.errorFactor,
    allocation: DEFAULT_PERSON.allocation,
    costPerDay: DEFAULT_PERSON.costPerDay,
    groupId,
    secondLeadGroupId: secondLead === groupId ? null : secondLead,
    shared: DEFAULT_PERSON.shared,
  };
  return { scenario: withOrg(s, { ...s.org, people: [...s.org.people, person] }, true), id: person.id };
}

export function removePerson(s: Scenario, id: string): Scenario {
  if (!s.org.people.some((p) => p.id === id)) return s;
  return withOrg(s, { ...s.org, people: s.org.people.filter((p) => p.id !== id) }, true);
}

export function addGroup(s: Scenario, parentId: string, kind: GroupKind): { scenario: Scenario; id: string } {
  const names = new Set(s.org.groups.map((g) => g.name));
  let name = 'New group';
  for (let i = 2; names.has(name); i++) name = `New group ${i}`;
  const group: Group = {
    id: newId('g'),
    name,
    kind,
    parentId,
    leadTitle: kind === 'project' ? 'Project lead' : 'Group lead',
    canApproveGates: DEFAULT_GROUP_CAN_APPROVE_GATES,
  };
  return { scenario: withOrg(s, { ...s.org, groups: [...s.org.groups, group] }, true), id: group.id };
}

export function patchGroup(s: Scenario, id: string, patch: Partial<Omit<Group, 'id'>>): Scenario {
  const current = s.org.groups.find((g) => g.id === id);
  if (!current) return s;
  const keys = Object.keys(patch) as (keyof Group)[];
  if (keys.every((k) => patch[k as keyof typeof patch] === current[k])) return s;
  const groups = s.org.groups.map((g) => (g.id === id ? { ...g, ...patch } : g));
  return withOrg(s, { ...s.org, groups }, true);
}

/** Why a group cannot be deleted, or null if it can. */
export function deleteBlocker(org: Organization, id: string): string | null {
  const g = org.groups.find((x) => x.id === id);
  if (!g) return 'This group no longer exists.';
  if (g.parentId === null) return 'The top group cannot be deleted.';
  const members = org.people.filter((p) => p.groupId === id).length;
  if (members > 0) return `Move its ${members} ${members === 1 ? 'person' : 'people'} to another group first.`;
  if (org.groups.some((x) => x.parentId === id)) return 'Move or delete the groups under it first.';
  return null;
}

/** Delete an empty group. People who had it as second lead lose that lead. */
export function deleteGroup(s: Scenario, id: string): Scenario {
  if (deleteBlocker(s.org, id) !== null) return s;
  const people = s.org.people.map((p) => (p.secondLeadGroupId === id ? { ...p, secondLeadGroupId: null } : p));
  return withOrg(s, { ...s.org, groups: s.org.groups.filter((g) => g.id !== id), people }, true);
}

/** Ids of a group and every group below it. */
export function subtreeIds(org: Organization, id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of org.groups) {
      if (g.parentId !== null && out.has(g.parentId) && !out.has(g.id)) {
        out.add(g.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * How to name a group's lead where the bare title would be ambiguous:
 * "Firmware lead" stays as it is, "Project lead" of the group "Gateway"
 * becomes "Gateway project lead".
 */
export function leadLabel(group: Group): string {
  const title = group.leadTitle.trim();
  const name = group.name.trim();
  if (title === '') return name === '' ? 'Lead' : `${name} lead`;
  if (name === '' || title.toLowerCase().includes(name.toLowerCase())) return title;
  return `${name} ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
}

/**
 * Leads that must sign off a gate for this person's work, in the order they
 * sign: their own lead, their second lead if they have one, then up the
 * reporting line to the first group that can approve gates. Its length is
 * the engine's `approvalLevels`.
 */
export function approvalChain(org: Organization, person: Person): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let g = org.groups.find((x) => x.id === person.groupId);
  if (!g) return ['(unknown group)'];
  chain.push(g.leadTitle || g.name);
  if (person.secondLeadGroupId) {
    const second = org.groups.find((x) => x.id === person.secondLeadGroupId);
    chain.push(second ? leadLabel(second) : '(unknown second lead)');
  }
  while (g && g.parentId !== null && !g.canApproveGates && !seen.has(g.id)) {
    seen.add(g.id);
    const parentId: string = g.parentId;
    g = org.groups.find((x) => x.id === parentId);
    if (g) chain.push(g.leadTitle || g.name);
  }
  return chain;
}

/**
 * Whether the organization can be drawn as a matrix (function groups across,
 * project groups down) without hiding a reporting line: it has a project
 * group, and every group reports straight to the top group. A deeper
 * hierarchy is drawn as a tree instead.
 */
export function usesMatrixLayout(org: Organization): boolean {
  const root = org.groups.find((g) => g.parentId === null);
  if (!root || !org.groups.some((g) => g.kind === 'project')) return false;
  return org.groups.every((g) => g.id === root.id || g.parentId === root.id);
}
