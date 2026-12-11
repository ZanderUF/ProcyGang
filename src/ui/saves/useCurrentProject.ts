import { useMemo } from 'react';
import { useAppStore } from '../store';
import { projectOf } from './savesLogic';
import type { ProjectState } from './savesLogic';

/** The project of the variant being edited. */
export function useCurrentProject(): ProjectState | null {
  const scenarios = useAppStore((s) => s.scenarios);
  const activeId = useAppStore((s) => s.activeId);
  return useMemo(() => projectOf(scenarios, activeId), [scenarios, activeId]);
}
