/**
 * Preferences of the app shell: colour theme and whether the sidebar is
 * collapsed. Kept in localStorage under their own key, apart from the
 * scenarios. index.html reads the same key before the first paint, so the
 * page never flashes the other theme.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { View } from '../store';

export const PREFS_KEY = 'procygang.ui';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

/**
 * The sidebar is remembered separately for the views that have a rail of
 * their own (Organization, Setup) and for the others, so opening it on the
 * dashboard does not squeeze the editors. null = not chosen yet: follow the
 * window width.
 */
export interface SidebarChoice {
  plain: boolean | null;
  railed: boolean | null;
}

export interface Prefs {
  theme: ThemeChoice;
  /** true = collapsed to the icon rail. */
  sidebar: SidebarChoice;
  /** "Show all settings": the editors open every "More settings". Left out when off. */
  showAllSettings?: boolean;
}

export const DEFAULT_PREFS: Prefs = { theme: 'system', sidebar: { plain: null, railed: null } };

/** Under this width the sidebar starts collapsed on every view. */
export const NARROW_WIDTH = 1100;
/** Under this width it starts collapsed on the views with their own left rail. */
export const RAILED_WIDTH = 1500;

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === 'light' || v === 'dark' || v === 'system';
}

/** Preferences from saved text; anything missing or malformed falls back to the default. */
export function parsePrefs(raw: string | null | undefined): Prefs {
  if (!raw) return DEFAULT_PREFS;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return DEFAULT_PREFS;
    const { theme, sidebar, showAllSettings } = data as { theme?: unknown; sidebar?: unknown; showAllSettings?: unknown };
    const side = (typeof sidebar === 'object' && sidebar !== null ? sidebar : {}) as Record<string, unknown>;
    const flag = (v: unknown) => (typeof v === 'boolean' ? v : null);
    return {
      theme: isThemeChoice(theme) ? theme : 'system',
      sidebar: { plain: flag(side['plain']), railed: flag(side['railed']) },
      ...(showAllSettings === true ? { showAllSettings: true } : {}),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** The theme to show for a choice, given what the system asks for. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === 'system') return systemDark ? 'dark' : 'light';
  return choice;
}

/** Whether a view has a left rail of its own. */
export function isRailedView(view: View): boolean {
  return view === 'org' || view === 'setup';
}

/** Whether the sidebar is collapsed on `view` in a window `width` px wide. */
export function sidebarCollapsed(choice: SidebarChoice, view: View, width: number): boolean {
  const railed = isRailedView(view);
  const chosen = railed ? choice.railed : choice.plain;
  if (chosen !== null) return chosen;
  return width < (railed ? RAILED_WIDTH : NARROW_WIDTH);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

interface PrefsState extends Prefs {
  setTheme: (theme: ThemeChoice) => void;
  /** Set the sidebar for the kind of view `view` is. */
  setCollapsed: (view: View, collapsed: boolean) => void;
  setShowAllSettings: (on: boolean) => void;
}

export const usePrefs = create<PrefsState>((set, get) => ({
  ...parsePrefs(storage()?.getItem(PREFS_KEY)),
  setTheme: (theme) => set({ theme }),
  setCollapsed: (view, collapsed) => {
    const key = isRailedView(view) ? 'railed' : 'plain';
    set({ sidebar: { ...get().sidebar, [key]: collapsed } });
  },
  setShowAllSettings: (on) => set({ showAllSettings: on }),
}));

usePrefs.subscribe((state) => {
  try {
    const data: Prefs = {
      theme: state.theme,
      sidebar: state.sidebar,
      ...(state.showAllSettings ? { showAllSettings: true } : {}),
    };
    storage()?.setItem(PREFS_KEY, JSON.stringify(data));
  } catch {
    // Storage full or unavailable: the choice lasts for this visit.
  }
});

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Keep `data-theme` on the document in step with the choice and, for System, with the system. */
export function useApplyTheme(): void {
  const choice = usePrefs((s) => s.theme);
  useEffect(() => {
    const media = typeof matchMedia === 'function' ? matchMedia(DARK_QUERY) : null;
    const apply = () => {
      document.documentElement.dataset['theme'] = resolveTheme(choice, media?.matches ?? false);
    };
    apply();
    if (choice !== 'system' || !media) return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [choice]);
}

/** Width of the window, followed as it is resized. */
export function useWindowWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}
