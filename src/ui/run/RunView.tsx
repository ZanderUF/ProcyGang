/**
 * The run view: one seeded run of the active scenario, replayed on the flow
 * map. The run is simulated once per (scenario, seed); every frame only
 * derives a snapshot of it at the playhead.
 *
 * PLAYBACK SPEED: at 1x one simulated week takes one second, except that runs
 * longer than 30 weeks are scaled to take 30 seconds (see baseDaysPerSecond).
 * 2x to 16x multiply that. Playback stops at the day the run finishes.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { simulate, snapshotAt } from '../../engine';
import type { RunResult, Scenario } from '../../engine';
import { useActiveScenario, useAppStore } from '../store';
import { DetailStrip } from './DetailStrip';
import { FlowMap } from './FlowMap';
import { Legend } from './Legend';
import { Roster } from './Roster';
import { Scrubber } from './Scrubber';
import { Timeline } from './Timeline';
import { OverlaySwitch, Transport } from './Transport';
import { computeLayout } from './layout';
import { baseDaysPerSecond, bottleneckKey, runEnd } from './runData';
import { useRunStore } from './runStore';
import './run.css';

interface Outcome {
  run: RunResult | null;
  error: string | null;
}

// The last run, kept outside React so that leaving the flow view and coming
// back neither re-simulates nor loses the playhead.
let last: { scenario: Scenario; seed: number; outcome: Outcome } | null = null;

function runOnce(scenario: Scenario, seed: number): Outcome {
  if (last && last.scenario === scenario && last.seed === seed) return last.outcome;
  let outcome: Outcome;
  try {
    outcome = { run: simulate(scenario, seed), error: null };
  } catch (err) {
    outcome = { run: null, error: err instanceof Error ? err.message : String(err) };
  }
  last = { scenario, seed, outcome };
  return outcome;
}

function isFormTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.closest('input, textarea, select, button, a[href], summary, [role="slider"], [role="textbox"]') !== null;
}

export function RunView() {
  const scenario = useActiveScenario();
  const setView = useAppStore((s) => s.setView);
  const seedOverride = useRunStore((s) => s.seed);
  const seed = seedOverride ?? scenario.seed;
  const overlay = useRunStore((s) => s.overlay);
  const selectedId = useRunStore((s) => s.selectedId);
  const select = useRunStore((s) => s.select);
  const playing = useRunStore((s) => s.playing);
  const storeT = useRunStore((s) => s.t);
  const setT = useRunStore((s) => s.setT);

  const outcome = useMemo(() => runOnce(scenario, seed), [scenario, seed]);
  const run = outcome.run;

  // Publish the run for other panels; a new run starts from day 0, paused.
  useEffect(() => {
    const state = useRunStore.getState();
    if (state.run !== outcome.run || state.runError !== outcome.error || state.runScenarioId !== scenario.id) {
      state.setRun(outcome.run, outcome.error, scenario.id, true);
    }
  }, [outcome, scenario.id]);

  const tEnd = run ? runEnd(scenario, run) : 1;
  const t = Math.min(storeT, tEnd);

  const bottleneck = useMemo(() => (run ? bottleneckKey(run) : null), [run]);
  const layout = useMemo(() => computeLayout(scenario, bottleneck), [scenario, bottleneck]);
  const snapshot = useMemo(() => (run ? snapshotAt(scenario, run, t) : null), [scenario, run, t]);

  const selected =
    selectedId !== null && scenario.project.deliverables.some((d) => d.id === selectedId) ? selectedId : null;

  const togglePlay = useCallback(() => {
    const state = useRunStore.getState();
    if (!run) return;
    if (state.playing) {
      state.setPlaying(false);
      return;
    }
    if (state.t >= run.finishDay - 1e-9) state.setT(0);
    state.setPlaying(true);
  }, [run]);

  // Playback clock.
  useEffect(() => {
    if (!playing || !run) return;
    const base = baseDaysPerSecond(run);
    let frame = 0;
    let before: number | null = null;
    const tick = (now: number) => {
      const state = useRunStore.getState();
      // Long gaps (a background tab) do not make the playhead leap.
      const dt = before === null ? 0 : Math.min(0.1, (now - before) / 1000);
      before = now;
      const next = state.t + dt * base * state.speed;
      if (next >= run.finishDay) {
        state.setT(run.finishDay);
        state.setPlaying(false);
        return;
      }
      state.setT(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, run]);

  // Stop the clock when the view goes away.
  useEffect(() => () => useRunStore.getState().setPlaying(false), []);

  // Space toggles play, Escape clears the selection, unless a control has the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === ' ' || e.code === 'Space') {
        if (isFormTarget(e.target)) return;
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Escape' && useRunStore.getState().selectedId !== null) {
        const target = e.target;
        if (target instanceof HTMLElement && target.closest('input, textarea, select')) return;
        useRunStore.getState().select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay]);

  const seek = useCallback(
    (value: number) => {
      useRunStore.getState().setPlaying(false);
      setT(value);
    },
    [setT],
  );

  return (
    <div className="rv">
      <div className="rv-toolbar">
        <OverlaySwitch />
        <Transport run={run} tEnd={tEnd} seed={seed} scenarioSeed={scenario.seed} onTogglePlay={togglePlay} />
      </div>

      {run && snapshot ? (
        <>
          <div className="rv-body">
            {layout.lanes.length === 0 ? (
              <p className="rv-empty">This scenario has no deliverables yet. Add some in Setup.</p>
            ) : overlay === 'timeline' ? (
              <Timeline scenario={scenario} run={run} t={t} tEnd={tEnd} selectedId={selected} onSelect={select} onSeek={seek} />
            ) : (
              <>
                {overlay === 'utilization' ? (
                  <Roster scenario={scenario} run={run} snapshot={snapshot} selectedId={selected} onSelect={select} />
                ) : null}
                <FlowMap
                  scenario={scenario}
                  run={run}
                  layout={layout}
                  snapshot={snapshot}
                  overlay={overlay}
                  bottleneck={bottleneck}
                  selectedId={selected}
                  onSelect={select}
                />
              </>
            )}
          </div>
          <div className="rv-foot">
            {selected !== null ? (
              <DetailStrip scenario={scenario} run={run} snapshot={snapshot} itemId={selected} onSelect={select} />
            ) : null}
            <Legend overlay={overlay} />
            <Scrubber scenario={scenario} run={run} t={t} tEnd={tEnd} seed={seed} onSeek={seek} />
          </div>
        </>
      ) : (
        <div className="rv-body">
          <div className="rv-error" role="alert">
            <h2>This scenario cannot be run yet</h2>
            <p>{outcome.error ?? 'The simulation did not return a result.'}</p>
            <p>Fix it in Setup, where every problem is listed next to the field that causes it.</p>
            <button type="button" className="btn btn-primary" onClick={() => setView('setup')}>
              Open Setup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
