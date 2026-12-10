/**
 * Organization presets. Each one rebuilds the groups and reporting lines
 * around the same people, so structures can be compared on an otherwise
 * identical scenario (FR-O5). A preset changes ONLY structure: each person's
 * group, second lead and whether they are a shared specialist. Capacity
 * (allocation), skill, level, variability, error factor and cost are kept, so
 * a difference between two presets is caused by structure alone.
 */
import type { Group, OrgPreset, Person, Scenario } from '../engine/types';
import { slug } from './ids';

export type PresetName = Exclude<OrgPreset, 'custom'>;

export const PRESET_NAMES: readonly PresetName[] = ['product', 'functional', 'matrix', 'hybrid'];

export const ROOT_GROUP_ID = 'g-root';

/** What each preset changes, for display where a preset is chosen. */
export const PRESET_DESCRIPTIONS: Record<PresetName, string> = {
  product:
    'One team that approves its own gates. Nobody is shared and nobody has a second lead. No hand-offs between groups.',
  functional:
    'One group per skill under the head of engineering, who approves gates. Work is handed off between groups; one-person skills are shared specialists with a pooled wait.',
  matrix:
    'Function groups plus a project lead for everyone: two leads cost each person the switching cost, gates need one more approval, hand-offs are halved. One-person skills are shared specialists.',
  hybrid:
    'A dedicated team that approves its own gates for skills with two or more people; each one-person skill sits in a shared pool, with hand-offs to and from the team.',
};

/** "electrical" -> "Electrical". */
export function skillLabel(skill: string): string {
  const s = skill.trim();
  return s === '' ? 'Unassigned' : s.charAt(0).toUpperCase() + s.slice(1);
}

/** Distinct skills in order of first appearance, with how many people have each. */
export function skillCounts(people: readonly Person[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of people) counts.set(p.skill, (counts.get(p.skill) ?? 0) + 1);
  return counts;
}

function rootGroup(): Group {
  return {
    id: ROOT_GROUP_ID,
    name: 'Head of engineering',
    kind: 'root',
    parentId: null,
    leadTitle: 'Head of engineering',
    canApproveGates: true,
  };
}

/**
 * A distinct group id per distinct skill string. Skills whose slugs collide
 * ("C++" and "C#", "Test" and "test") get a numeric suffix: g-fn-c, g-fn-c-2.
 */
function groupIds(prefix: string, skills: readonly string[]): Map<string, string> {
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const skill of skills) {
    const stem = `${prefix}${slug(skill)}`;
    let id = stem;
    for (let n = 2; used.has(id); n++) id = `${stem}-${n}`;
    used.add(id);
    ids.set(skill, id);
  }
  return ids;
}

function functionGroup(skill: string, id: string): Group {
  return {
    id,
    name: skillLabel(skill),
    kind: 'function',
    parentId: ROOT_GROUP_ID,
    leadTitle: `${skillLabel(skill)} lead`,
    canApproveGates: false,
  };
}

function poolGroup(skill: string, id: string): Group {
  return {
    id,
    name: `${skillLabel(skill)} pool`,
    kind: 'pool',
    parentId: ROOT_GROUP_ID,
    leadTitle: `${skillLabel(skill)} lead`,
    canApproveGates: false,
  };
}

/** Everything about a person that every preset keeps. */
function base(p: Person): Omit<Person, 'groupId' | 'secondLeadGroupId' | 'shared'> {
  return {
    id: p.id,
    name: p.name,
    skill: p.skill,
    level: p.level,
    variability: p.variability,
    errorFactor: p.errorFactor,
    allocation: p.allocation,
    costPerDay: p.costPerDay,
  };
}

/**
 * Rebuild the organization as one of the four presets.
 *
 * - product:    one team that approves its own gates; everyone dedicated.
 * - functional: one group per skill under the head of engineering;
 *               one-person skills are shared specialists.
 * - matrix:     function groups as primary lead plus a project lead for
 *               everyone (the switching cost applies to all); one-person
 *               skills are shared.
 * - hybrid:     a dedicated team for the skills with two or more people;
 *               each one-person skill sits in its own shared pool.
 *
 * Deterministic and idempotent. People keep id, name, skill, level,
 * variability, errorFactor, allocation and costPerDay.
 */
export function applyOrgPreset(scenario: Scenario, preset: PresetName): Scenario {
  const people = scenario.org.people;
  const counts = skillCounts(people);
  const skills = [...counts.keys()];
  const fnIds = groupIds('g-fn-', skills);
  const projectName = scenario.project.name.trim() || 'Project';
  const root = rootGroup();
  let groups: Group[];
  let nextPeople: Person[];

  switch (preset) {
    case 'product': {
      const team: Group = {
        id: 'g-team',
        name: `${projectName} team`,
        kind: 'team',
        parentId: ROOT_GROUP_ID,
        leadTitle: 'Team lead',
        canApproveGates: true,
      };
      groups = [root, team];
      nextPeople = people.map((p) => ({
        ...base(p),
        groupId: team.id,
        secondLeadGroupId: null,
        shared: false,
      }));
      break;
    }
    case 'functional': {
      groups = [root, ...skills.map((s) => functionGroup(s, fnIds.get(s) as string))];
      nextPeople = people.map((p) => ({
        ...base(p),
        groupId: fnIds.get(p.skill) as string,
        secondLeadGroupId: null,
        shared: counts.get(p.skill) === 1,
      }));
      break;
    }
    case 'matrix': {
      const project: Group = {
        id: 'g-project',
        name: projectName,
        kind: 'project',
        parentId: ROOT_GROUP_ID,
        leadTitle: 'Project lead',
        canApproveGates: false,
      };
      groups = [root, ...skills.map((s) => functionGroup(s, fnIds.get(s) as string)), project];
      nextPeople = people.map((p) => ({
        ...base(p),
        groupId: fnIds.get(p.skill) as string,
        secondLeadGroupId: project.id,
        shared: counts.get(p.skill) === 1,
      }));
      break;
    }
    case 'hybrid': {
      const team: Group = {
        id: 'g-team',
        name: `${projectName} team`,
        kind: 'team',
        parentId: ROOT_GROUP_ID,
        leadTitle: 'Team lead',
        canApproveGates: true,
      };
      const single = skills.filter((s) => counts.get(s) === 1);
      const poolIds = groupIds('g-pool-', single);
      groups = [root, team, ...single.map((s) => poolGroup(s, poolIds.get(s) as string))];
      nextPeople = people.map((p) => {
        const pooled = counts.get(p.skill) === 1;
        return {
          ...base(p),
            groupId: pooled ? (poolIds.get(p.skill) as string) : team.id,
          secondLeadGroupId: null,
          shared: pooled,
        };
      });
      break;
    }
  }

  return { ...scenario, org: { preset, groups, people: nextPeople } };
}
