/**
 * Organization presets. Each one rebuilds the groups and reporting lines
 * around the same people, so structures can be compared on an otherwise
 * identical scenario (FR-O5).
 */
import type { Group, OrgPreset, Person, Scenario } from '../engine/types';
import { slug } from './ids';

export type PresetName = Exclude<OrgPreset, 'custom'>;

export const PRESET_NAMES: readonly PresetName[] = ['product', 'functional', 'matrix', 'hybrid'];

export const ROOT_GROUP_ID = 'g-root';
/** Allocation given to split-time people in the matrix preset. */
export const MATRIX_SPLIT_ALLOCATION = 0.6;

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

function functionGroup(skill: string): Group {
  return {
    id: `g-fn-${slug(skill)}`,
    name: skillLabel(skill),
    kind: 'function',
    parentId: ROOT_GROUP_ID,
    leadTitle: `${skillLabel(skill)} lead`,
    canApproveGates: false,
  };
}

function poolGroup(skill: string): Group {
  return {
    id: `g-pool-${slug(skill)}`,
    name: `${skillLabel(skill)} pool`,
    kind: 'pool',
    parentId: ROOT_GROUP_ID,
    leadTitle: `${skillLabel(skill)} lead`,
    canApproveGates: false,
  };
}

/** The identity of a person that every preset keeps. */
function base(p: Person): Omit<Person, 'groupId' | 'secondLeadGroupId' | 'shared' | 'allocation'> {
  return {
    id: p.id,
    name: p.name,
    skill: p.skill,
    level: p.level,
    variability: p.variability,
    errorFactor: p.errorFactor,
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
 *               everyone. The first person of each skill that has two or more
 *               people is at 60% (split time); one-person skills are shared.
 * - hybrid:     a dedicated team for the skills with two or more people;
 *               each one-person skill sits in its own shared pool.
 *
 * Deterministic and idempotent. People keep id, name, skill, level,
 * variability, errorFactor and costPerDay.
 */
export function applyOrgPreset(scenario: Scenario, preset: PresetName): Scenario {
  const people = scenario.org.people;
  const counts = skillCounts(people);
  const skills = [...counts.keys()];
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
        allocation: 1,
        groupId: team.id,
        secondLeadGroupId: null,
        shared: false,
      }));
      break;
    }
    case 'functional': {
      groups = [root, ...skills.map(functionGroup)];
      nextPeople = people.map((p) => ({
        ...base(p),
        allocation: 1,
        groupId: `g-fn-${slug(p.skill)}`,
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
      groups = [root, ...skills.map(functionGroup), project];
      const seen = new Set<string>();
      nextPeople = people.map((p) => {
        const firstOfSkill = !seen.has(p.skill);
        seen.add(p.skill);
        const many = (counts.get(p.skill) ?? 0) >= 2;
        return {
          ...base(p),
          allocation: firstOfSkill && many ? MATRIX_SPLIT_ALLOCATION : 1,
          groupId: `g-fn-${slug(p.skill)}`,
          secondLeadGroupId: project.id,
          shared: !many,
        };
      });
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
      groups = [root, team, ...single.map(poolGroup)];
      nextPeople = people.map((p) => {
        const pooled = counts.get(p.skill) === 1;
        return {
          ...base(p),
          allocation: 1,
          groupId: pooled ? `g-pool-${slug(p.skill)}` : team.id,
          secondLeadGroupId: null,
          shared: pooled,
        };
      });
      break;
    }
  }

  return { ...scenario, org: { preset, groups, people: nextPeople } };
}
