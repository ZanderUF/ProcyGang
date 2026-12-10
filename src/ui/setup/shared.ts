import type { Scenario } from '../../engine/types';
import type { ValidationIssue } from '../../model';

export type Update = (recipe: (s: Scenario) => Scenario, coalesceKey?: string) => void;

export interface EditorProps {
  scenario: Scenario;
  issues: readonly ValidationIssue[];
  update: Update;
}

/** Message of the first issue at exactly this path. */
export function issueAt(issues: readonly ValidationIssue[], path: string): string | undefined {
  return issues.find((i) => i.path === path)?.message;
}

/** Whether any error sits at or under this path. */
export function hasErrorUnder(issues: readonly ValidationIssue[], prefix: string): boolean {
  return issues.some(
    (i) => i.level === 'error' && i.path !== undefined && (i.path === prefix || i.path.startsWith(`${prefix}.`)),
  );
}

export function weekOf(day: number): number {
  return Math.floor(day / 5) + 1;
}

export type SetupTab = 'project' | 'deliverables' | 'processes' | 'milestones' | 'rules' | 'scorecard' | 'io';

/** Which part of the app an issue's path points at. */
export function locateIssue(
  path: string | undefined,
): { tab: SetupTab | 'org'; label: string; processId?: string; stageId?: string } | null {
  if (!path) return null;
  const [head, id, sub, subId] = path.split('.');
  switch (head) {
    case 'processes':
      return { tab: 'processes', label: 'Processes', processId: id, stageId: sub === 'stages' ? subId : undefined };
    case 'deliverables':
      return { tab: 'deliverables', label: 'Deliverables' };
    case 'milestones':
      return { tab: 'milestones', label: 'Milestones' };
    case 'rules':
      return { tab: 'rules', label: 'Rules' };
    case 'scorecard':
      return { tab: 'scorecard', label: 'Scorecard' };
    case 'project':
    case 'seed':
      return { tab: 'project', label: 'Project' };
    case 'org':
      return { tab: 'org', label: 'Organization view' };
    default:
      return null;
  }
}
