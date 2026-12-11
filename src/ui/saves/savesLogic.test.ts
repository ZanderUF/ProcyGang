import { describe, expect, it } from 'vitest';
import { runBatch } from '../../engine';
import type { Scenario } from '../../engine';
import { applyOrgPreset, makeVariant, sampleScenario } from '../../model';
import { allMetricStats, causeProfile, scoringFingerprint, shareOnScheduleAndBudget, simulationFingerprint } from '../results/logic';
import type { BatchEntry } from '../results/resultsStore';
import { familyKey, scenarioFamilies } from '../store';
import {
  AUTO_LIMIT,
  autoSavePointName,
  autoToPrune,
  batchesToInstall,
  changesSince,
  changesSummary,
  cleanSavePointName,
  defaultSavePointName,
  entryFits,
  filePresence,
  fileState,
  fileStateHint,
  fileStateText,
  formatBytes,
  formatDateTime,
  formatWhen,
  makeSavePoint,
  newProjectPlan,
  newestFirst,
  projectByKey,
  projectOf,
  projectSignature,
  quoted,
  replacePlan,
  restorePlan,
  totalBytes,
  uniqueAmong,
} from './savesLogic';
import type { FileStatus, SavePoint } from './savesLogic';

function family(): [Scenario, Scenario, Scenario] {
  const base: Scenario = { ...sampleScenario(), name: 'Matrix' };
  const product = applyOrgPreset(makeVariant(base, 'Product team'), 'product');
  const hybrid = applyOrgPreset(makeVariant(product, 'Hybrid'), 'hybrid');
  return [base, product, hybrid];
}

function other(): Scenario {
  return { ...sampleScenario(), id: 'other-1', name: 'Solo', project: { ...sampleScenario().project, name: 'Other project' } };
}

function entryFor(scenario: Scenario, n = 20): BatchEntry {
  const result = runBatch(scenario, n);
  return {
    scenarioId: scenario.id,
    result,
    stats: allMetricStats(scenario, result),
    fingerprint: simulationFingerprint(scenario),
    scoreFingerprint: scoringFingerprint(scenario),
    profile: causeProfile(result),
    both: shareOnScheduleAndBudget(scenario, result.summaries),
    restored: false,
    durationMs: 5,
    usedWorker: true,
  };
}

function ids(): () => string {
  let n = 0;
  return () => `fresh-${++n}`;
}

function point(over: Partial<SavePoint> & { variants: Scenario[] }): SavePoint {
  return {
    id: 'sp-1',
    projectKey: over.variants[0]!.id,
    projectName: over.variants[0]!.project.name,
    name: 'A save point',
    createdAt: 1000,
    kind: 'named',
    activeId: over.variants[0]!.id,
    batches: {},
    score: null,
    bytes: 100,
    ...over,
  };
}

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime();

describe('projects', () => {
  it('finds the project of a scenario: its family, named after the first variant', () => {
    const [base, product, hybrid] = family();
    const all = [base, other(), product, hybrid];
    const project = projectOf(all, hybrid.id)!;
    expect(project.key).toBe(base.id);
    expect(project.name).toBe(base.project.name);
    expect(project.variants).toEqual([base, product, hybrid]);
    expect(project.activeId).toBe(hybrid.id);
    expect(projectOf(all, 'nope')).toBeNull();
    expect(projectByKey(all, 'other-1')!.variants.map((v) => v.name)).toEqual(['Solo']);
    expect(projectByKey(all, base.id, product.id)!.activeId).toBe(product.id);
    expect(projectByKey(all, base.id, 'other-1')!.activeId).toBe(base.id);
    expect(projectByKey(all, 'nope')).toBeNull();
  });
});

describe('dates and sizes', () => {
  it('writes a time shortly when it is recent', () => {
    const now = at(2026, 12, 11, 15, 0);
    expect(formatWhen(at(2026, 12, 11, 10, 42), now)).toBe('10:42');
    expect(formatWhen(at(2026, 12, 9, 8, 5), now)).toBe('9 Dec, 08:05');
    expect(formatWhen(at(2025, 3, 1, 23, 59), now)).toBe('1 Mar 2025, 23:59');
    expect(formatDateTime(at(2026, 12, 11, 10, 42))).toBe('11 Dec 2026, 10:42');
    expect(formatWhen(Number.NaN, now)).toBe('unknown time');
  });
  it('writes sizes in plain units', () => {
    expect(formatBytes(640)).toBe('640 bytes');
    expect(formatBytes(12_400)).toBe('12 KB');
    expect(formatBytes(1_440_000)).toBe('1.4 MB');
    expect(formatBytes(-1)).toBe('0 bytes');
  });
});

describe('save point names', () => {
  it('offers the date and time, made unique', () => {
    const now = at(2026, 12, 11, 10, 42);
    expect(defaultSavePointName(now)).toBe('Save point 11 Dec, 10:42');
    expect(defaultSavePointName(now, ['Save point 11 Dec, 10:42'])).toBe('Save point 11 Dec, 10:42 (2)');
    expect(uniqueAmong('a', ['a', 'a (2)'])).toBe('a (3)');
    expect(quoted('Start')).toBe('“Start”');
    expect(quoted('Before deleting “Hybrid”')).toBe('Before deleting “Hybrid”');
  });
  it('tidies what was typed and falls back to the default', () => {
    const now = at(2026, 12, 11, 10, 42);
    expect(cleanSavePointName('  Before   matrix changes ', now)).toBe('Before matrix changes');
    expect(cleanSavePointName('   ', now)).toBe('Save point 11 Dec, 10:42');
    expect(cleanSavePointName('x'.repeat(200), now)).toHaveLength(80);
    // A typed name may repeat: the time tells them apart.
    expect(cleanSavePointName('Same', now, ['Same'])).toBe('Same');
  });
  it('names automatic save points after what was about to happen', () => {
    expect(autoSavePointName({ kind: 'restore', name: 'Before matrix changes' })).toBe('Before restoring “Before matrix changes”');
    expect(autoSavePointName({ kind: 'restore', name: 'Before deleting “Hybrid”', auto: true })).toBe('Before restoring an automatic save point');
    expect(autoSavePointName({ kind: 'replace', fileName: 'a.procygang.json' })).toBe('Before replacing with a.procygang.json');
    expect(autoSavePointName({ kind: 'reset' })).toBe('Before reset to sample');
    expect(autoSavePointName({ kind: 'delete', name: 'Hybrid' })).toBe('Before deleting “Hybrid”');
  });
});

describe('makeSavePoint', () => {
  it('copies the project, its batches without runs, and the score of the open variant', () => {
    const [base, product, hybrid] = family();
    const all = [base, product, hybrid, other()];
    const entries = { [product.id]: entryFor(product), 'other-1': entryFor(other()) };
    const project = projectOf(all, product.id)!;
    const sp = makeSavePoint({ id: 'sp-9', name: 'Mine', kind: 'named', now: 42, project, entries });
    expect(sp.projectKey).toBe(base.id);
    expect(sp.projectName).toBe(base.project.name);
    expect(sp.variants).toEqual([base, product, hybrid]);
    expect(sp.activeId).toBe(product.id);
    expect(sp.createdAt).toBe(42);
    expect(Object.keys(sp.batches)).toEqual([product.id]);
    expect(sp.batches[product.id]!.restored).toBe(true);
    expect(sp.batches[product.id]!.result.summaries).toEqual([]);
    expect(sp.score).toBe(Math.round(entries[product.id]!.result.score.total));
    expect(sp.bytes).toBeGreaterThan(1000);
    // The entry that was passed in still has its runs.
    expect(entries[product.id]!.result.summaries.length).toBe(20);
  });
  it('has no score when the open variant has no batch, or one that no longer fits', () => {
    const [base, product, hybrid] = family();
    const all = [base, product, hybrid];
    const none = makeSavePoint({ id: 'a', name: 'n', kind: 'auto', now: 1, project: projectOf(all, base.id)!, entries: {} });
    expect(none.score).toBeNull();
    const stale = { ...entryFor(base), fingerprint: 'old' };
    const sp = makeSavePoint({ id: 'a', name: 'n', kind: 'auto', now: 1, project: projectOf(all, base.id)!, entries: { [base.id]: stale } });
    expect(sp.score).toBeNull();
    expect(sp.batches[base.id]).toBeDefined();
    expect(entryFits(stale, base)).toBe(false);
  });
});

describe('retention', () => {
  const [base] = family();
  const make = (n: number, kind: SavePoint['kind'], projectKey = 'p') =>
    point({ id: `${projectKey}-${kind}-${n}`, kind, createdAt: n, projectKey, variants: [base] });

  it('lists newest first', () => {
    expect(newestFirst([make(1, 'named'), make(3, 'auto'), make(2, 'named')]).map((p) => p.createdAt)).toEqual([3, 2, 1]);
  });
  it('removes the oldest automatic ones beyond the limit, per project, and never a named one', () => {
    const points = [
      ...Array.from({ length: 13 }, (_, i) => make(i + 1, 'auto')),
      ...Array.from({ length: 15 }, (_, i) => make(100 + i, 'named')),
      ...Array.from({ length: 3 }, (_, i) => make(i + 1, 'auto', 'q')),
    ];
    expect(AUTO_LIMIT).toBe(10);
    expect(autoToPrune(points).sort()).toEqual(['p-auto-1', 'p-auto-2', 'p-auto-3']);
    expect(autoToPrune(points, 2).filter((id) => id.startsWith('q-'))).toEqual(['q-auto-1']);
    expect(autoToPrune(points, 2).some((id) => id.includes('named'))).toBe(false);
    expect(autoToPrune([])).toEqual([]);
  });
  it('adds up sizes', () => {
    expect(totalBytes([make(1, 'auto'), make(2, 'named')])).toBe(200);
  });
});

describe('newProjectPlan', () => {
  it('keeps ids and names when nothing here is in the way', () => {
    const variants = family();
    const here = [other()];
    const plan = newProjectPlan({ variants, activeVariantId: variants[2].id }, here, ids());
    expect(plan.remapped).toBe(false);
    expect(plan.remove).toEqual([]);
    expect(plan.add).toEqual(variants);
    expect(plan.activeId).toBe(variants[2].id);
  });

  it('gives new ids when the project is here already, so nothing is overwritten, and keeps the family together', () => {
    const [base, product, hybrid] = family();
    const here = [base, product, hybrid];
    const plan = newProjectPlan(
      { variants: [base, product, hybrid], activeVariantId: product.id, results: { batches: { [product.id]: { scenarioId: product.id } }, rankings: {} } },
      here,
      ids(),
    );
    expect(plan.remapped).toBe(true);
    expect(plan.remove).toEqual([]);
    const after = [...here, ...plan.add];
    expect(new Set(after.map((s) => s.id)).size).toBe(6);
    const families = scenarioFamilies(after);
    expect(families.map((f) => f.variants.length)).toEqual([3, 3]);
    expect(families[1]!.variants).toEqual(plan.add);
    expect(plan.add[1]!.basedOn).toBe(plan.add[0]!.id);
    expect(plan.add[2]!.basedOn).toBe(plan.add[1]!.id);
    expect(plan.activeId).toBe(plan.add[1]!.id);
    expect(Object.keys(plan.results.batches)).toEqual([plan.add[1]!.id]);
    // Same project name here: the new one can be told apart.
    expect(plan.add.map((v) => v.project.name)).toEqual(Array(3).fill(`${base.project.name} (2)`));
    expect(plan.add.map((v) => v.name)).toEqual(['Matrix', 'Product team', 'Hybrid']);
  });

  it('also gives new ids when only the origin of the variants is here', () => {
    const [base, product, hybrid] = family();
    const plan = newProjectPlan({ variants: [product, hybrid], activeVariantId: product.id }, [base], ids());
    expect(plan.remapped).toBe(true);
    const after = [base, ...plan.add];
    expect(scenarioFamilies(after).map((f) => f.variants.length)).toEqual([1, 2]);
  });
});

describe('filePresence and replacePlan', () => {
  it('finds the project that is here by project id or by a shared variant', () => {
    const [base, product, hybrid] = family();
    const extra = makeVariant(base, 'Extra');
    const here = [other(), base, product, extra];
    const byVariant = filePresence({ projectId: null, variants: [base, product, hybrid] }, here);
    expect(byVariant.families.map((f) => f.key)).toEqual([base.id]);
    expect(byVariant.inBoth).toBe(2);
    expect(byVariant.notInFile).toEqual([extra]);
    const byKey = filePresence({ projectId: base.id, variants: [{ ...hybrid, basedOn: null }] }, here);
    expect(byKey.families.map((f) => f.key)).toEqual([base.id]);
    expect(byKey.inBoth).toBe(0);
    expect(filePresence({ projectId: 'elsewhere', variants: [{ ...hybrid, basedOn: null }] }, here).families).toEqual([]);
  });

  it('replaces every variant of the project that is here with the file, under the file ids', () => {
    const [base, product, hybrid] = family();
    const extra = makeVariant(base, 'Extra');
    const edited = { ...base, seed: 77 };
    const here = [other(), edited, product, extra];
    const plan = replacePlan(
      { projectId: base.id, variants: [base, product, hybrid], activeVariantId: hybrid.id, results: { batches: {}, rankings: {} } },
      here,
      ids(),
    );
    expect(plan.remapped).toBe(false);
    expect(plan.remove.sort()).toEqual([base.id, product.id, extra.id].sort());
    expect(plan.add).toEqual([base, product, hybrid]);
    expect(plan.activeId).toBe(hybrid.id);
  });

  it('is the same as opening as new when the project is not here', () => {
    const variants = family();
    const plan = replacePlan(
      { projectId: 'p', variants, activeVariantId: variants[0].id, results: { batches: {}, rankings: {} } },
      [other()],
      ids(),
    );
    expect(plan.remove).toEqual([]);
    expect(plan.add).toEqual(variants);
  });
});

describe('restorePlan', () => {
  it('swaps the variants the project has now for the saved ones', () => {
    const [base, product, hybrid] = family();
    const sp = point({ variants: [base, product], activeId: product.id, batches: {} });
    const edited = { ...base, seed: 5 };
    const here = [other(), edited, product, hybrid];
    const plan = restorePlan(sp, here, ids());
    expect(plan.remove.sort()).toEqual([base.id, product.id, hybrid.id].sort());
    expect(plan.add).toEqual([base, product]);
    expect(plan.activeId).toBe(product.id);
    expect(plan.remapped).toBe(false);
  });

  it('puts a project back that is no longer open', () => {
    const [base, product] = family();
    const sp = point({ variants: [base, product] });
    const plan = restorePlan(sp, [other()], ids());
    expect(plan.remove).toEqual([]);
    expect(plan.add).toEqual([base, product]);
    expect(familyKey(plan.add[1]!, [other(), ...plan.add])).toBe(sp.projectKey);
  });

  it('comes in as a new project when a saved id belongs to another project now', () => {
    const [base, product] = family();
    const sp = point({ variants: [base, product], projectKey: 'no-longer' });
    const plan = restorePlan(sp, [base], ids());
    expect(plan.remapped).toBe(true);
    expect(plan.remove).toEqual([]);
    expect(plan.add.map((v) => v.id)).not.toContain(base.id);
  });
});

describe('batchesToInstall', () => {
  it('puts back a saved batch unless the one that is here fits', () => {
    const [base, product, hybrid] = family();
    const savedBase = { ...entryFor(base), restored: true };
    const savedProduct = { ...entryFor(product), restored: true };
    const liveProduct = entryFor(product);
    const out = batchesToInstall(
      [base, product, hybrid],
      { [base.id]: savedBase, [product.id]: savedProduct },
      { [base.id]: { ...entryFor(base), fingerprint: 'edited' }, [product.id]: liveProduct },
    );
    expect(Object.keys(out)).toEqual([base.id]);
    expect(out[base.id]!.restored).toBe(true);
    expect(out[base.id]!.result.summaries).toEqual([]);
  });
  it('keeps what is here when the saved batch does not fit either, and takes a saved one when there is nothing', () => {
    const [base, product] = family();
    const stale = { ...entryFor(base), fingerprint: 'older', restored: true };
    expect(batchesToInstall([base], { [base.id]: stale }, { [base.id]: { ...entryFor(base), fingerprint: 'edited' } })).toEqual({});
    expect(Object.keys(batchesToInstall([base, product], { [base.id]: stale }, {}))).toEqual([base.id]);
  });
});

describe('changesSince', () => {
  it('says nothing changed for the same scenarios', () => {
    const variants = family();
    const changes = changesSince(variants, variants);
    expect(changes.map((c) => c.status)).toEqual(['same', 'same', 'same']);
    expect(changesSummary(changes)).toBe('Nothing has changed since this save point.');
    // The same content in another object is the same too.
    expect(changesSince(variants, variants.map((v) => structuredClone(v))).map((c) => c.status)).toEqual(['same', 'same', 'same']);
  });

  it('lists the settings that differ, per variant, as then and now', () => {
    const [base, product, hybrid] = family();
    const edited: Scenario = { ...base, name: 'Matrix v2', seed: 9, project: { ...base.project, targetDay: base.project.targetDay + 10 } };
    const added = makeVariant(base, 'New one');
    const changes = changesSince([base, product, hybrid], [edited, product, added]);
    expect(changes.map((c) => [c.name, c.status])).toEqual([
      ['Matrix v2', 'changed'],
      ['Product team', 'same'],
      ['New one', 'added'],
      ['Hybrid', 'removed'],
    ]);
    const first = changes[0]!;
    expect(first.summary).toMatch(/^Renamed from “Matrix”/);
    expect(first.rows[0]).toMatchObject({ label: 'Variant name', then: 'Matrix', now: 'Matrix v2' });
    const target = first.rows.find((r) => r.then.includes(String(base.project.targetDay)) && r.now.includes(String(edited.project.targetDay)));
    expect(target).toBeDefined();
    expect(first.rows.length).toBeGreaterThanOrEqual(3);
    expect(new Set(first.rows.map((r) => r.key)).size).toBe(first.rows.length);
    expect(changesSummary(changes)).toBe('Of 4 variants: 1 changed, 1 added, 1 deleted.');
  });

  it('shows a structure change', () => {
    const [base] = family();
    const now = applyOrgPreset(base, 'functional');
    const [change] = changesSince([base], [now]);
    expect(change!.status).toBe('changed');
    expect(change!.summary).toMatch(/Structure/);
    expect(change!.rows.length).toBeGreaterThan(0);
  });
});

describe('saved to a file', () => {
  it('changes its signature with any edit, and not with which variant is open', () => {
    const [base, product] = family();
    const a = projectSignature([base, product]);
    expect(projectSignature([base, product])).toBe(a);
    expect(projectSignature([structuredClone(base), product])).toBe(a);
    expect(projectSignature([{ ...base, seed: 2 }, product])).not.toBe(a);
    expect(projectSignature([{ ...base, name: 'M' }, product])).not.toBe(a);
    expect(projectSignature([base])).not.toBe(a);
    expect(projectSignature([product, base])).not.toBe(a);
  });

  it('says not saved, saved at a time, or changes since', () => {
    const [base, product] = family();
    const sig = projectSignature([base, product]);
    const now = at(2026, 12, 11, 15, 0);
    const saved: FileStatus = { fileName: 'p.procygang.json', at: at(2026, 12, 11, 10, 42), kind: 'saved', signature: sig };
    expect(fileState(undefined, sig)).toBe('none');
    expect(fileStateText(undefined, sig, now)).toBe('Not saved to a file');
    expect(fileState(saved, sig)).toBe('clean');
    expect(fileStateText(saved, sig, now)).toBe('Saved 10:42');
    expect(fileState(saved, 'other')).toBe('changed');
    expect(fileStateText(saved, 'other', now)).toBe('Changes since last save');
    const opened: FileStatus = { ...saved, kind: 'opened', at: at(2026, 12, 10, 9, 5) };
    expect(fileStateText(opened, sig, now)).toBe('Opened 10 Dec, 09:05');
    expect(fileStateText(opened, 'other', now)).toBe('Changes since opening');
    expect(fileStateHint(undefined, sig)).toMatch(/has not been saved to a file/);
    expect(fileStateHint(saved, 'other')).toMatch(/Edited since it was saved to p\.procygang\.json on 11 Dec 2026, 10:42/);
    expect(fileStateHint(opened, sig)).toMatch(/No changes since it was opened from/);
  });
});
