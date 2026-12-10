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
