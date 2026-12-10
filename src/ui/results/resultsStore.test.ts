import { beforeEach, describe, expect, it } from 'vitest';
import { aggregateBatch, runBatch } from '../../engine';
import type { Scenario } from '../../engine';
import { useAppStore } from '../store';
import { allMetricStats, causeProfile, scoringFingerprint, shareOnScheduleAndBudget, simulationFingerprint } from './logic';
import { decodeEntries, encodeEntries } from './persist';
import { dropDeletedScenarios, isStale, rescoreEntries, useResultsStore } from './resultsStore';
import type { BatchEntry } from './resultsStore';

function entryFor(scenario: Scenario, n = 40): BatchEntry {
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
    durationMs: 12,
    usedWorker: true,
  };
}

function active(): Scenario {
  const state = useAppStore.getState();
  const scenario = state.scenarios.find((s) => s.id === state.activeId);
  if (!scenario) throw new Error('no active scenario');
  return scenario;
}

function waitUntil(test: () => boolean, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (test()) resolve();
      else if (Date.now() - started > timeoutMs) reject(new Error('timed out'));
      else setTimeout(tick, 5);
    };
    tick();
  });
}

beforeEach(() => {
  useResultsStore.getState().cancel();
  useAppStore.getState().resetToSample();
  useResultsStore.setState({ entries: {}, status: 'idle', runningId: null, error: null, errorId: null });
});

describe('re-scoring when only the scoring changes (K3)', () => {
  it('re-scores from the stored runs and is not out of date', () => {
    const before = active();
    const entry = entryFor(before);
    useResultsStore.setState({ entries: { [before.id]: entry } });

    useAppStore.getState().updateScenario(before.id, (s) => ({
      ...s,
      project: { ...s.project, targetDay: 1, budget: 1 },
      scorecard: {
        percentile: 50,
        objectives: s.scorecard.objectives.map((o) => (o.metric === 'finishDay' ? { ...o, target: 1, worst: 2 } : o)),
      },
    }));
    const edited = active();
    expect(edited).not.toBe(before);
    // Not stale even before the (debounced) re-score has happened.
    expect(isStale(entry, edited)).toBe(false);

    rescoreEntries();
    const rescored = useResultsStore.getState().entries[before.id];
    if (!rescored) throw new Error('entry lost');
    expect(rescored).not.toBe(entry);
    expect(isStale(rescored, edited)).toBe(false);
    expect(rescored.scoreFingerprint).toBe(scoringFingerprint(edited));
    // The runs are the same objects: nothing was simulated again.
    expect(rescored.result.summaries).toBe(entry.result.summaries);
    // And the numbers are what a fresh aggregation of the edited scenario gives.
    const expected = aggregateBatch(edited, entry.result.summaries, entry.result.baseSeed);
    expect(rescored.result.score).toEqual(expected.score);
    expect(rescored.result.probOnSchedule).toBe(0);
    expect(rescored.result.probOnBudget).toBe(0);
    expect(rescored.both).toBe(0);
    expect(rescored.result.score.total).not.toBe(entry.result.score.total);
    const finish = rescored.result.score.objectives.find((o) => o.metric === 'finishDay');
    expect(finish?.score).toBe(0);
    expect(finish?.value).toBe(rescored.stats['finishDay']?.p50);

    // Nothing more to do the second time.
    rescoreEntries();
    expect(useResultsStore.getState().entries[before.id]).toBe(rescored);
  });

  it('re-scores by itself shortly after the edit', async () => {
    const before = active();
    const entry = entryFor(before);
    useResultsStore.setState({ entries: { [before.id]: entry } });
    useAppStore.getState().updateScenario(before.id, (s) => ({ ...s, project: { ...s.project, budget: 1 } }));
    await waitUntil(() => useResultsStore.getState().entries[before.id] !== entry);
    expect(useResultsStore.getState().entries[before.id]?.result.probOnBudget).toBe(0);
  });

  it('still goes out of date when the runs would change', () => {
    const before = active();
    const entry = entryFor(before);
    useResultsStore.setState({ entries: { [before.id]: entry } });
    useAppStore.getState().updateScenario(before.id, (s) => ({ ...s, seed: s.seed + 1 }));
    rescoreEntries();
    expect(useResultsStore.getState().entries[before.id]).toBe(entry);
    expect(isStale(entry, active())).toBe(true);
  });
});

describe('results kept across a reload (REQ-18)', () => {
  it('stores the aggregate without the runs and reads it back unchanged', () => {
    const scenario = active();
    const entry = entryFor(scenario);
    // A milestone nobody reaches has Infinity statistics; they must survive JSON.
    entry.stats['milestone:never'] = allMetricStats(
      { ...scenario, project: { ...scenario.project, milestones: [{ id: 'never', name: 'Never', conditions: [] }] } },
      { ...entry.result, stats: {}, summaries: entry.result.summaries.map((s) => ({ ...s, milestoneDays: {} })) },
    )['milestone:never'] as BatchEntry['stats'][string];
    expect(entry.stats['milestone:never']?.p50).toBe(Infinity);

    const text = encodeEntries({ [scenario.id]: entry });
    expect(text.length).toBeLessThan(60_000);
    expect(text).not.toContain('"seed"');
    const restored = decodeEntries(text)[scenario.id];
    if (!restored) throw new Error('not restored');

    expect(restored.restored).toBe(true);
    expect(restored.result.summaries).toEqual([]);
    expect(restored.result.n).toBe(40);
    expect(restored.result.score).toEqual(entry.result.score);
    expect(restored.stats).toEqual(entry.stats);
    expect(restored.stats['milestone:never']?.p50).toBe(Infinity);
    expect(restored.profile).toEqual(entry.profile);
    expect(restored.both).toBe(entry.both);
    expect(restored.result.meanStageDays).toEqual(entry.result.meanStageDays);
    expect(restored.result.bottleneck).toBe(entry.result.bottleneck);

    // Fresh for the same scenario; out of date after any edit it cannot be re-scored for.
    expect(isStale(restored, scenario)).toBe(false);
    expect(isStale(restored, { ...scenario, project: { ...scenario.project, budget: 1 } })).toBe(true);
    expect(isStale(restored, { ...scenario, seed: scenario.seed + 1 })).toBe(true);
  });

  it('ignores text that is not saved results', () => {
    expect(decodeEntries(null)).toEqual({});
    expect(decodeEntries('')).toEqual({});
    expect(decodeEntries('not json')).toEqual({});
    expect(decodeEntries('{"version":2,"entries":{}}')).toEqual({});
    expect(decodeEntries('{"version":1,"entries":{"a":{"scenarioId":"a"},"b":null,"c":7}}')).toEqual({});
    const scenario = active();
    const good = JSON.parse(encodeEntries({ [scenario.id]: entryFor(scenario, 5) })) as {
      entries: Record<string, unknown>;
    };
    good.entries['other'] = good.entries[scenario.id]; // filed under the wrong id
    expect(Object.keys(decodeEntries(JSON.stringify(good)))).toEqual([scenario.id]);
  });

  it('leaves a restored entry alone when the scoring changes', () => {
    const scenario = active();
    const restored = decodeEntries(encodeEntries({ [scenario.id]: entryFor(scenario, 5) }))[scenario.id];
    if (!restored) throw new Error('not restored');
    useResultsStore.setState({ entries: { [scenario.id]: restored } });
    useAppStore.getState().updateScenario(scenario.id, (s) => ({ ...s, project: { ...s.project, budget: 1 } }));
    rescoreEntries();
    expect(useResultsStore.getState().entries[scenario.id]).toBe(restored);
  });
});

describe('deleting a variant (UI-13)', () => {
  it('cancels the batch that is simulating it and frees the Run button', async () => {
    const app = useAppStore.getState();
    const keep = active();
    const doomedId = app.addVariant(keep.id, 'Doomed');
    useResultsStore.getState().runBatch(doomedId, 200_000);
    expect(useResultsStore.getState().status).toBe('running');
    expect(useResultsStore.getState().runningId).toBe(doomedId);

    useAppStore.getState().deleteScenario(doomedId);
    expect(useAppStore.getState().scenarios.some((s) => s.id === doomedId)).toBe(false);
    expect(useResultsStore.getState().status).toBe('idle');
    expect(useResultsStore.getState().runningId).toBeNull();

    // Another batch can start at once and finishes; the cancelled one never reports.
    useResultsStore.getState().runBatch(keep.id, 20);
    expect(useResultsStore.getState().runningId).toBe(keep.id);
    await waitUntil(() => useResultsStore.getState().status !== 'running');
    const entries = useResultsStore.getState().entries;
    expect(Object.keys(entries)).toEqual([keep.id]);
    expect(entries[keep.id]?.result.n).toBe(20);
    expect(entries[keep.id]?.restored).toBe(false);
  });

  it('goes on with the rest of a "run all" queue', async () => {
    const app = useAppStore.getState();
    const ids = app.scenarios.map((s) => s.id);
    const first = ids[0];
    if (first === undefined || ids.length < 2) throw new Error('the sample store has fewer than two scenarios');
    useResultsStore.getState().runAll(30);
    expect(useResultsStore.getState().runningId).toBe(first);
    const nextActive = ids[1] as string;
    useAppStore.getState().setActive(nextActive);
    useAppStore.getState().deleteScenario(first);
    await waitUntil(() => useResultsStore.getState().status !== 'running');
    const entries = useResultsStore.getState().entries;
    expect(Object.keys(entries).sort()).toEqual(ids.slice(1).sort());
  });

  it('"run all" covers the variants of the active scenario only, not other projects', async () => {
    const sampleIds = useAppStore.getState().scenarios.map((s) => s.id);
    const fresh = useAppStore.getState().newScenario();
    // The new scenario is active and is a family of one.
    useResultsStore.getState().runAll(10);
    expect(useResultsStore.getState().queue.total).toBe(1);
    await waitUntil(() => useResultsStore.getState().status !== 'running');
    expect(Object.keys(useResultsStore.getState().entries)).toEqual([fresh]);

    // Back on the sample: its two variants run, the new scenario does not run again.
    const before = useResultsStore.getState().entries[fresh];
    useAppStore.getState().setActive(sampleIds[0] as string);
    useResultsStore.getState().runAll(10);
    expect(useResultsStore.getState().queue.total).toBe(sampleIds.length);
    await waitUntil(() => useResultsStore.getState().status !== 'running');
    const entries = useResultsStore.getState().entries;
    expect(Object.keys(entries).sort()).toEqual([...sampleIds, fresh].sort());
    expect(entries[fresh]).toBe(before);
  });

  it('drops the results and error of a scenario that no longer exists', () => {
    const keep = active();
    const entry = entryFor(keep, 5);
    useResultsStore.setState({
      entries: { [keep.id]: entry, gone: { ...entry, scenarioId: 'gone' } },
      status: 'error',
      error: 'failed',
      errorId: 'gone',
    });
    dropDeletedScenarios(useAppStore.getState().scenarios);
    const state = useResultsStore.getState();
    expect(Object.keys(state.entries)).toEqual([keep.id]);
    expect(state.entries[keep.id]).toBe(entry);
    expect([state.status, state.error, state.errorId]).toEqual(['idle', null, null]);
  });
});
