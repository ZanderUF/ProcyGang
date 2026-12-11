import { beforeEach, describe, expect, it } from 'vitest';
import { runBatch } from '../../engine';
import type { Scenario } from '../../engine';
import { parseProjectFile, runSensitivity, sensitivityRanks } from '../../model';
import { allMetricStats, causeProfile, scoringFingerprint, shareOnScheduleAndBudget, simulationFingerprint } from '../results/logic';
import { isStale, useResultsStore } from '../results/resultsStore';
import type { BatchEntry } from '../results/resultsStore';
import { reviveRanking, slimRanking } from '../sensitivity/persist';
import { isRankingStale, useSensitivityStore } from '../sensitivity/sensitivityStore';
import type { SensitivityEntry } from '../sensitivity/sensitivityStore';
import { scenarioFamilies, useAppStore } from '../store';
import {
  currentProject,
  deleteVariant,
  openProjectAsNew,
  openSavePointAsCopy,
  projectFileText,
  replaceWithProject,
  resetToSample,
  restoreSavePoint,
  savePointNow,
} from './actions';
import { isQuotaError, memoryDb, reviveSavePoint, storageProblem } from './db';
import type { SaveDb } from './db';
import { parseFileStore, useFileStore } from './fileStore';
import { AUTO_LIMIT, fileState, projectSignature } from './savesLogic';
import { savesIdle, useSavesStore } from './savesStore';
import { useProjectUi } from './uiStore';

const app = () => useAppStore.getState();
const saves = () => useSavesStore.getState();
const names = () => app().scenarios.map((s) => s.name);
const active = (): Scenario => app().scenarios.find((s) => s.id === app().activeId)!;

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

function rankingFor(scenario: Scenario): SensitivityEntry {
  const result = runSensitivity(scenario, { runs: 8, screenRuns: 4, refineTop: 3, noiseBlocks: 1 });
  return {
    scenarioId: scenario.id,
    result,
    ranks: sensitivityRanks(result),
    simulation: simulationFingerprint(scenario),
    scoring: scoringFingerprint(scenario),
    durationMs: 3,
    usedWorker: false,
  };
}

function projectFromText(text: string) {
  const parsed = parseProjectFile(text);
  if (!parsed.ok) throw new Error(parsed.problems.join(' '));
  return parsed.project;
}

let db: SaveDb;

beforeEach(async () => {
  app().resetToSample();
  useResultsStore.setState({ entries: {} });
  useSensitivityStore.setState({ entries: {} });
  useFileStore.setState({ statuses: {}, includeResults: true });
  useProjectUi.setState({ dialog: null, notice: null });
  db = memoryDb();
  await saves().load(db);
});

describe('save points', () => {
  it('makes a named save point of the project being edited and stores it', async () => {
    const entry = entryFor(active());
    useResultsStore.setState({ entries: { [active().id]: entry } });
    const point = savePointNow('  Before matrix changes ');
    expect(point.name).toBe('Before matrix changes');
    expect(point.kind).toBe('named');
    expect(point.variants).toEqual(app().scenarios);
    expect(point.activeId).toBe(app().activeId);
    expect(point.score).toBe(Math.round(entry.result.score.total));
    expect(saves().points).toEqual([point]);
    expect(useProjectUi.getState().notice?.text).toMatch(/Save point “Before matrix changes” made: 2 variants/);
    await savesIdle();
    const stored = await db.all();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.variants).toEqual(point.variants);
    expect(stored[0]!.batches[active().id]!.result.summaries).toEqual([]);
  });

  it('gives an empty name the default, made unique', () => {
    const a = savePointNow('');
    const b = savePointNow('');
    expect(a.name).toMatch(/^Save point \d+ \w+, \d\d:\d\d$/);
    expect(b.name).toBe(`${a.name} (2)`);
  });

  it('reads the stored save points back, newest first, and drops what is not one', async () => {
    const first = savePointNow('One');
    await savesIdle();
    await db.put({ ...first, id: 'sp-old', name: 'Older', createdAt: first.createdAt - 1000 });
    await db.put({ ...first, id: 'sp-bad', variants: [] });
    await saves().load(db);
    expect(saves().ready).toBe(true);
    expect(saves().backend).toBe('memory');
    expect(saves().points.map((p) => p.name)).toEqual(['One', 'Older']);
  });

  it('restores a save point and keeps what was there as an automatic one', () => {
    const before = app().scenarios;
    const id = active().id;
    const point = savePointNow('Start');
    app().updateScenario(id, (s) => ({ ...s, seed: 1234 }));
    app().addVariant(id, 'Third');
    expect(names()).toEqual(['Matrix', 'Product team', 'Third']);
    const edited = app().scenarios;

    expect(restoreSavePoint(point.id)).toEqual({ ok: true });
    expect(app().scenarios).toEqual(before);
    expect(app().activeId).toBe(point.activeId);
    expect(app().history[id]).toBeUndefined();

    const auto = saves().points.find((p) => p.kind === 'auto')!;
    expect(auto.name).toBe('Before restoring “Start”');
    expect(auto.variants).toEqual(edited);
    expect(saves().points.map((p) => p.name)).toEqual(['Before restoring “Start”', 'Start']);

    // The way back: the notice offers it, and it is the automatic save point.
    const notice = useProjectUi.getState().notice!;
    expect(notice.text).toMatch(/Restored “Start”/);
    expect(notice.action?.label).toBe('Undo restore');
    notice.action!.run();
    expect(app().scenarios).toEqual(edited);
    expect(names()).toEqual(['Matrix', 'Product team', 'Third']);
  });

  it('does nothing, and makes no automatic save point, when nothing changed', () => {
    const point = savePointNow('Start');
    expect(restoreSavePoint(point.id)).toEqual({ ok: true });
    expect(saves().points).toHaveLength(1);
    expect(useProjectUi.getState().notice?.text).toMatch(/Nothing to restore/);
    expect(restoreSavePoint('nope')).toEqual({ ok: false, message: 'That save point no longer exists.' });
  });

  it('puts the saved batch back when it fits the restored variant', () => {
    const id = active().id;
    const entry = entryFor(active());
    useResultsStore.setState({ entries: { [id]: entry } });
    const point = savePointNow('Scored');
    app().updateScenario(id, (s) => ({ ...s, seed: 4321 }));
    expect(isStale(useResultsStore.getState().entries[id]!, active())).toBe(true);
    restoreSavePoint(point.id);
    const restored = useResultsStore.getState().entries[id]!;
    expect(isStale(restored, active())).toBe(false);
    expect(Math.round(restored.result.score.total)).toBe(point.score);
  });

  it('opens a save point as a copy: a new project, nothing replaced', () => {
    const before = app().scenarios;
    const point = savePointNow('Start');
    expect(openSavePointAsCopy(point.id)).toEqual({ ok: true });
    expect(app().scenarios).toHaveLength(4);
    expect(app().scenarios.slice(0, 2)).toEqual(before);
    const families = scenarioFamilies(app().scenarios);
    expect(families.map((f) => f.variants.length)).toEqual([2, 2]);
    const copy = families[1]!.variants;
    expect(copy.map((v) => v.name)).toEqual(['Matrix', 'Product team']);
    expect(copy[1]!.basedOn).toBe(copy[0]!.id);
    expect(copy[0]!.project.name).toBe(`${before[0]!.project.name} (2)`);
    expect(app().activeId).toBe(copy[0]!.id);
    expect(saves().points).toHaveLength(1);
  });

  it('makes an automatic save point before a variant is deleted, and can bring it back', () => {
    const before = app().scenarios;
    const doomed = before[1]!;
    deleteVariant(doomed.id);
    expect(names()).toEqual(['Matrix']);
    const auto = saves().points[0]!;
    expect(auto.kind).toBe('auto');
    expect(auto.name).toBe('Before deleting “Product team”');
    expect(auto.variants).toEqual(before);
    useProjectUi.getState().notice!.action!.run();
    expect(app().scenarios).toEqual(before);
    // The last scenario is not deleted, and no save point is made for it.
    app().deleteScenario(doomed.id);
    const count = saves().points.length;
    deleteVariant(app().scenarios[0]!.id);
    expect(app().scenarios).toHaveLength(1);
    expect(saves().points).toHaveLength(count);
  });

  it('stays in the project when the open variant is deleted', () => {
    const [matrix, product] = app().scenarios as [Scenario, Scenario];
    app().newScenario('Another project');
    app().setActive(product.id);
    deleteVariant(product.id);
    expect(app().activeId).toBe(matrix.id);
  });

  it('makes an automatic save point of every project before a reset to the sample', () => {
    app().updateScenario(active().id, (s) => ({ ...s, seed: 99 }));
    app().newScenario('Another project');
    const before = app().scenarios;
    resetToSample();
    expect(names()).toEqual(['Matrix', 'Product team']);
    const autos = saves().points.filter((p) => p.kind === 'auto');
    expect(autos.map((p) => p.name)).toEqual(['Before reset to sample', 'Before reset to sample']);
    expect(autos.flatMap((p) => p.variants).map((v) => v.name).sort()).toEqual(before.map((v) => v.name).sort());
    // A project that is no longer open is put back by a restore.
    const other = autos.find((p) => p.variants.length === 1)!;
    restoreSavePoint(other.id);
    expect(names()).toContain('Another project');
  });

  it('keeps at most the limit of automatic save points per project, and every named one', async () => {
    const id = active().id;
    const named = savePointNow('Keep me');
    for (let i = 0; i < AUTO_LIMIT + 4; i++) {
      const extra = app().addVariant(id, `Extra ${i}`);
      deleteVariant(extra);
    }
    const mine = saves().points;
    expect(mine.filter((p) => p.kind === 'auto')).toHaveLength(AUTO_LIMIT);
    expect(mine.some((p) => p.id === named.id)).toBe(true);
    await savesIdle();
    expect(await db.all()).toHaveLength(AUTO_LIMIT + 1);
  });

  it('renames and deletes', async () => {
    const point = savePointNow('Old name');
    saves().rename(point.id, '  New   name ');
    expect(saves().points[0]!.name).toBe('New name');
    saves().rename(point.id, '   ');
    expect(saves().points[0]!.name).toBe('New name');
    await savesIdle();
    expect((await db.all())[0]!.name).toBe('New name');
    saves().remove(point.id);
    expect(saves().points).toEqual([]);
    await savesIdle();
    expect(await db.all()).toEqual([]);
  });

  it('keeps a save point in memory and says so when the storage is full', async () => {
    const full: SaveDb = {
      kind: 'indexeddb',
      all: () => Promise.resolve([]),
      put: () => Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })),
      remove: () => Promise.resolve(),
    };
    await saves().load(full);
    const point = savePointNow('No room');
    await savesIdle();
    expect(saves().points).toEqual([point]);
    expect(saves().problem).toMatch(/no room left to store save points/);
    expect(saves().problem).toMatch(/“No room” is kept until you close this tab/);
    saves().clearProblem();
    expect(saves().problem).toBeNull();
    // It can still be restored.
    app().updateScenario(active().id, (s) => ({ ...s, seed: 3 }));
    expect(restoreSavePoint(point.id)).toEqual({ ok: true });
    expect(active().seed).toBe(point.variants[0]!.seed);
  });

  it('goes on in memory when the stored save points cannot be read', async () => {
    const broken: SaveDb = {
      kind: 'indexeddb',
      all: () => Promise.reject(new Error('corrupt')),
      put: () => Promise.reject(new Error('corrupt')),
      remove: () => Promise.reject(new Error('corrupt')),
    };
    await saves().load(broken);
    expect(saves().ready).toBe(true);
    expect(saves().backend).toBe('memory');
    expect(saves().problem).toMatch(/could not be read/);
    savePointNow('Still works');
    await savesIdle();
    expect(saves().points).toHaveLength(1);
  });
});

describe('storage records', () => {
  it('tells a full storage from other failures', () => {
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaError(new Error('x'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
    expect(storageProblem(new Error('x'), 'P')).toMatch(/could not be written/);
  });
  it('drops records that are not save points and repairs small things', () => {
    const point = savePointNow('P');
    expect(reviveSavePoint(point)).toEqual(point);
    expect(reviveSavePoint(null)).toBeNull();
    expect(reviveSavePoint({ ...point, variants: [{ id: 'x' }] })).toBeNull();
    expect(reviveSavePoint({ ...point, variants: [point.variants[0], point.variants[0]] })).toBeNull();
    expect(reviveSavePoint({ ...point, createdAt: 'now' })).toBeNull();
    const repaired = reviveSavePoint({ ...point, activeId: 'gone', kind: 'odd', score: 'high', batches: { stranger: {} } })!;
    expect(repaired.activeId).toBe(point.variants[0]!.id);
    expect(repaired.kind).toBe('named');
    expect(repaired.score).toBeNull();
    expect(repaired.batches).toEqual({});
  });
});

describe('project files', () => {
  it('writes the project with its results and reads it back', () => {
    const [matrix, product] = app().scenarios as [Scenario, Scenario];
    app().setActive(product.id);
    useResultsStore.setState({ entries: { [matrix.id]: entryFor(matrix), [product.id]: entryFor(product) } });
    useSensitivityStore.setState({ entries: { [matrix.id]: rankingFor(matrix) } });
    const text = projectFileText(currentProject(), new Date('2026-12-11T10:42:07.000Z'));
    const project = projectFromText(text);
    expect(project.name).toBe(matrix.project.name);
    expect(project.projectId).toBe(matrix.id);
    expect(project.activeVariantId).toBe(product.id);
    expect(project.variants).toEqual([matrix, product]);
    expect(Object.keys(project.results.batches).sort()).toEqual([matrix.id, product.id].sort());
    expect(Object.keys(project.results.rankings)).toEqual([matrix.id]);
    expect(text).not.toContain('"summaries": [\n   {');
    // Fingerprints travel with the results.
    expect((project.results.batches[matrix.id] as BatchEntry).fingerprint).toBe(simulationFingerprint(matrix));
    expect((project.results.rankings[matrix.id] as SensitivityEntry).simulation).toBe(simulationFingerprint(matrix));
  });

  it('leaves results out when asked to', () => {
    const [matrix] = app().scenarios as [Scenario];
    useResultsStore.setState({ entries: { [matrix.id]: entryFor(matrix) } });
    useFileStore.getState().setIncludeResults(false);
    const project = projectFromText(projectFileText(currentProject()));
    expect(project.results).toEqual({ batches: {}, rankings: {} });
  });

  it('opens a file in an empty place with variants, open variant, scores and ranking back', () => {
    const [matrix, product] = app().scenarios as [Scenario, Scenario];
    app().setActive(product.id);
    const entries = { [matrix.id]: entryFor(matrix), [product.id]: entryFor(product) };
    useResultsStore.setState({ entries });
    useSensitivityStore.setState({ entries: { [product.id]: rankingFor(product) } });
    const text = projectFileText(currentProject());

    // Another browser: a different project is there, with no results.
    app().replaceScenarios({ remove: [matrix.id, product.id], add: [{ ...matrix, id: 'elsewhere', name: 'Elsewhere', project: { ...matrix.project, name: 'P2' } }] });
    useResultsStore.setState({ entries: {} });
    useSensitivityStore.setState({ entries: {} });

    openProjectAsNew(projectFromText(text), 'sensor.procygang.json');
    expect(names()).toEqual(['Elsewhere', 'Matrix', 'Product team']);
    expect(app().activeId).toBe(product.id);
    expect(app().scenarios.slice(1)).toEqual([matrix, product]);
    const got = useResultsStore.getState().entries;
    for (const s of [matrix, product]) {
      expect(Math.round(got[s.id]!.result.score.total)).toBe(Math.round(entries[s.id]!.result.score.total));
      expect(got[s.id]!.restored).toBe(true);
      expect(isStale(got[s.id]!, s)).toBe(false);
    }
    const ranking = useSensitivityStore.getState().entries[product.id]!;
    expect(isRankingStale(ranking, product)).toBe(false);
    expect(ranking.ranks.size).toBe(sensitivityRanks(ranking.result).size);
    // The project counts as opened from the file, unchanged.
    const status = useFileStore.getState().statuses[matrix.id]!;
    expect(status).toMatchObject({ fileName: 'sensor.procygang.json', kind: 'opened' });
    expect(fileState(status, projectSignature([matrix, product]))).toBe('clean');
    app().updateScenario(matrix.id, (s) => ({ ...s, seed: 8 }));
    expect(fileState(status, projectSignature(currentProject().variants))).toBe('changed');
  });

  it('opens a file whose project is here as a new project: new ids, nothing overwritten', () => {
    const before = app().scenarios;
    const [matrix, product] = before as [Scenario, Scenario];
    useResultsStore.setState({ entries: { [product.id]: entryFor(product) } });
    const project = projectFromText(projectFileText(currentProject()));
    app().updateScenario(matrix.id, (s) => ({ ...s, seed: 555 }));
    const edited = app().scenarios;

    openProjectAsNew(project, 'copy.procygang.json');
    expect(app().scenarios.slice(0, 2)).toEqual(edited);
    const added = app().scenarios.slice(2);
    expect(added.map((v) => v.name)).toEqual(['Matrix', 'Product team']);
    expect(added.map((v) => v.id)).not.toContain(matrix.id);
    expect(added[1]!.basedOn).toBe(added[0]!.id);
    expect(added[0]!.seed).toBe(matrix.seed);
    expect(app().activeId).toBe(added[0]!.id);
    // The score moved to the new id.
    expect(useResultsStore.getState().entries[added[1]!.id]!.scenarioId).toBe(added[1]!.id);
    expect(saves().points).toEqual([]);
  });

  it('replaces the project that is here, after an automatic save point, and can go back', () => {
    const [matrix, product] = app().scenarios as [Scenario, Scenario];
    const project = projectFromText(projectFileText(currentProject()));
    app().updateScenario(matrix.id, (s) => ({ ...s, seed: 555 }));
    app().addVariant(matrix.id, 'Only here');
    const edited = app().scenarios;

    replaceWithProject(project, 'old.procygang.json');
    expect(app().scenarios).toEqual([matrix, product]);
    const auto = saves().points[0]!;
    expect(auto.name).toBe('Before replacing with old.procygang.json');
    expect(auto.kind).toBe('auto');
    expect(auto.variants).toEqual(edited);
    expect(useFileStore.getState().statuses[matrix.id]).toMatchObject({ fileName: 'old.procygang.json', kind: 'opened' });
    const notice = useProjectUi.getState().notice!;
    expect(notice.action?.label).toBe('Undo replace');
    notice.action!.run();
    expect(app().scenarios).toEqual(edited);
  });
});

describe('rankings in files', () => {
  it('survives being written and read', () => {
    const scenario = active();
    const entry = rankingFor(scenario);
    const back = reviveRanking(JSON.parse(JSON.stringify(slimRanking(entry))), scenario.id)!;
    expect(back.result).toEqual(JSON.parse(JSON.stringify(entry.result)));
    expect([...back.ranks]).toEqual([...entry.ranks]);
    expect(back.simulation).toBe(entry.simulation);
    expect('ranks' in slimRanking(entry)).toBe(false);
  });
  it('refuses what is not a ranking', () => {
    const scenario = active();
    const good = JSON.parse(JSON.stringify(slimRanking(rankingFor(scenario)))) as Record<string, unknown>;
    expect(reviveRanking(null, 'x')).toBeNull();
    expect(reviveRanking({ ...good, simulation: 5 }, 'x')).toBeNull();
    expect(reviveRanking({ ...good, result: { ...(good['result'] as object), inputs: [{ def: {} }] } }, 'x')).toBeNull();
    expect(reviveRanking({ ...good, result: { ...(good['result'] as object), baseScore: 'high' } }, 'x')).toBeNull();
    expect(reviveRanking(good, 'other')!.scenarioId).toBe('other');
  });
});

describe('file state store', () => {
  it('reads what it stored and drops anything else', () => {
    expect(parseFileStore(null)).toEqual({ statuses: {}, includeResults: true });
    expect(parseFileStore('{')).toEqual({ statuses: {}, includeResults: true });
    const good = { fileName: 'a.json', at: 5, kind: 'opened', signature: 's' };
    expect(
      parseFileStore(JSON.stringify({ includeResults: false, statuses: { p: good, q: { fileName: 1 }, r: { ...good, kind: 'x' } } })),
    ).toEqual({ includeResults: false, statuses: { p: good, r: { ...good, kind: 'saved' } } });
  });
  it('remembers and forgets a project', () => {
    const status = { fileName: 'a.json', at: 5, kind: 'saved' as const, signature: 's' };
    useFileStore.getState().setStatus('p', status);
    expect(useFileStore.getState().statuses['p']).toEqual(status);
    useFileStore.getState().forget('p');
    expect(useFileStore.getState().statuses).toEqual({});
  });
});
