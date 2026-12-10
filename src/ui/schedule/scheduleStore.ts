import { create } from 'zustand';
import type { RowMode, Zoom } from './scheduleData';

/**
 * How the Schedule view is set up. Kept outside the component so that the
 * choices survive a visit to another view. The run, the playhead and the
 * selection are not here: they are the flow map's, in ../run/runStore.
 */
interface ScheduleState {
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  rowMode: RowMode;
  setRowMode: (rowMode: RowMode) => void;
  grouped: boolean;
  setGrouped: (grouped: boolean) => void;
  /** Ids of the groups whose rows are hidden. */
  collapsed: ReadonlySet<string>;
  toggleCollapsed: (id: string) => void;
}

export const useScheduleStore = create<ScheduleState>((set) => ({
  zoom: 'quarter',
  setZoom: (zoom) => set({ zoom }),
  rowMode: 'people',
  setRowMode: (rowMode) => set({ rowMode }),
  grouped: true,
  setGrouped: (grouped) => set({ grouped }),
  collapsed: new Set<string>(),
  toggleCollapsed: (id) =>
    set((state) => {
      const next = new Set(state.collapsed);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { collapsed: next };
    }),
}));
