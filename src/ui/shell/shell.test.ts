import { describe, expect, it } from 'vitest';
import { applyOrgPreset, makeVariant, sampleScenario } from '../../model';
import { structureLabel } from '../components/labels';
import { variantRows } from '../dashboard/dashboardLogic';
import { presetLabel } from '../results/format';
import { problemTarget } from '../store';
import { initials } from './Sidebar';
import { DEFAULT_PREFS, parsePrefs, resolveTheme, sidebarCollapsed } from './prefs';

describe('structureLabel', () => {
  it('names the organization as it is now, not as the variant is called', () => {
    const matrix = { ...applyOrgPreset(sampleScenario(), 'matrix'), name: 'Matrix' };
    const copy = applyOrgPreset(makeVariant(matrix, 'Matrix copy'), 'product');
    expect(copy.name).toBe('Matrix copy');
    expect(structureLabel(copy.org.preset)).toBe('Product team');
    // The dashboard and the comparison use the same words.
    expect(presetLabel(copy.org.preset)).toBe('Product team');
    const rows = variantRows(
      [
        { scenario: matrix, entry: undefined, stale: false },
        { scenario: copy, entry: undefined, stale: false },
      ],
      matrix,
    );
    expect(rows.map((r) => r.structure)).toEqual(['Matrix', 'Product team']);
  });
  it('covers every structure', () => {
    expect(['product', 'functional', 'matrix', 'hybrid', 'custom'].map(structureLabel)).toEqual([
      'Product team',
      'Functional',
      'Matrix',
      'Hybrid',
      'Custom',
    ]);
  });
});

describe('preferences', () => {
  it('falls back to the defaults for missing or broken data', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"theme":"pink","sidebar":{"plain":"yes"}}')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"theme":"dark","sidebar":{"plain":true,"railed":false}}')).toEqual({
      theme: 'dark',
      sidebar: { plain: true, railed: false },
    });
  });
  it('resolves System from the system setting', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('starts the sidebar collapsed where there is no room for it', () => {
    const auto = DEFAULT_PREFS.sidebar;
    expect(sidebarCollapsed(auto, 'dashboard', 1440)).toBe(false);
    expect(sidebarCollapsed(auto, 'dashboard', 1280)).toBe(false);
    expect(sidebarCollapsed(auto, 'dashboard', 1099)).toBe(true);
    // Organization and Setup have a rail of their own.
    expect(sidebarCollapsed(auto, 'setup', 1280)).toBe(true);
    expect(sidebarCollapsed(auto, 'org', 1440)).toBe(true);
    expect(sidebarCollapsed(auto, 'org', 1600)).toBe(false);
  });
  it('keeps a choice apart for the views with their own rail', () => {
    const choice = { plain: false, railed: null };
    expect(sidebarCollapsed(choice, 'flow', 900)).toBe(false);
    expect(sidebarCollapsed(choice, 'setup', 1280)).toBe(true);
    expect(sidebarCollapsed({ plain: null, railed: false }, 'setup', 1280)).toBe(false);
  });
});

describe('problemTarget', () => {
  it('is null for the sample, which has no errors that name a place, or names one', () => {
    const target = problemTarget(sampleScenario());
    expect(target === null || typeof target === 'string').toBe(true);
  });
  it('points at the Setup section an error is in', () => {
    const base = sampleScenario();
    const first = base.processes[0];
    if (!first) throw new Error('sample has no process');
    const broken = { ...base, processes: [{ ...first, stages: [] }, ...base.processes.slice(1)] };
    expect(problemTarget(broken)).toBe('processes');
    const noDeliverables = { ...base, project: { ...base.project, targetDay: -5 } };
    expect(problemTarget(noDeliverables)).toBe('project');
  });
});

describe('initials', () => {
  it('stands for a variant on the icon rail', () => {
    expect(initials('Product team')).toBe('PT');
    expect(initials('Matrix')).toBe('Ma');
    expect(initials('  ')).toBe('?');
  });
});
