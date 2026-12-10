/**
 * The run view: one seeded run of the active scenario, replayed on the flow
 * map. The run is simulated once per (scenario, seed); every frame only
 * derives a snapshot of it at the playhead.
 *
 * PLAYBACK SPEED: at 1x one simulated week takes one second, except that runs
 * longer than 30 weeks are scaled to take 30 seconds (see baseDaysPerSecond).
 * 2x to 16x multiply that. Playback stops at the day the run finishes, and
 * the playhead cannot be moved past it.
 *
 * A scenario with validation errors is not simulated: the view shows the
 * same "cannot run until it is fixed" message as the batch runner.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { simulate, snapshotAt } from '../../engine';
import type { RunResult, Scenario } from '../../engine';
import { isStale, useResultsStore } from '../results/resultsStore';
import { useActiveScenario, useAppStore } from '../store';
import { DetailStrip } from './DetailStrip';
import { FlowMap } from './FlowMap';
import { Legend } from './Legend';
import { Metrics } from './Metrics';
import { Roster } from './Roster';
import { Scrubber } from './Scrubber';
import { Timeline } from './Timeline';
import { OverlaySwitch, Transport } from './Transport';
import { useContentSize } from './hooks';
import { computeLayout } from './layout';
import { baseDaysPerSecond, bottleneckKey, milestoneForecast, runEnd, runProblems } from './runData';
import { useRunStore } from './runStore';
import './run.css';

interface Outcome {
  run: RunResult | null;
  /** Message of an error the engine threw, or null. */
  error: string | null;
  /** Validation errors that stopped the scenario from being simulated. */
  problems: string[];
}

/** How many validation errors the "cannot be run" panel spells out. */
const PROBLEMS_SHOWN = 3;

// The last run, kept outside React so that leaving the flow view and coming
// back neither re-simulates nor loses the playhead.
let last: { scenario: Scenario; seed: number; outcome: Outcome } | null = null;

function runOnce(scenario: Scenario, seed: number): Outcome {
  if (last && last.scenario === scenario && last.seed === seed) return last.outcome;
  let outcome: Outcome;
  const problems = runProblems(scenario);
  if (problems.length > 0) {
    outcome = { run: null, error: null, problems };
  } else {
    try {
      outcome = { run: simulate(scenario, seed), error: null, problems };
    } catch (err) {
      outcome = { run: null, error: err instanceof Error ? err.message : String(err), problems };
    }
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
  const openProblem = useAppStore((s) => s.openProblem);
  const seedOverride = useRunStore((s) => s.seed);
  const seed = seedOverride ?? scenario.seed;
  const overlay = useRunStore((s) => s.overlay);
  const rosterOpen = useRunStore((s) => s.rosterOpen);
  const setRosterOpen = useRunStore((s) => s.setRosterOpen);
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
    const error = outcome.error ?? outcome.problems[0] ?? null;
    if (state.run !== outcome.run || state.runError !== error || state.runScenarioId !== scenario.id) {
      state.setRun(outcome.run, error, scenario.id, true);
    }
  }, [outcome, scenario.id]);

  const tEnd = run ? runEnd(scenario, run) : 1;
  const finishDay = run ? run.finishDay : 0;
  const t = Math.min(storeT, finishDay);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const { width: paneWidth, height: paneHeight } = useContentSize(bodyRef);
  const runBottleneck = useMemo(() => (run ? bottleneckKey(run) : null), [run]);
  // The lanes are squeezed to fit the height of the pane; below their minimum the pane scrolls.
  const layout = useMemo(
    () => computeLayout(scenario, paneWidth > 0 ? paneWidth : undefined, paneHeight > 0 ? paneHeight : undefined),
    [scenario, paneWidth, paneHeight],
  );
  const snapshot = useMemo(() => (run ? snapshotAt(scenario, run, t) : null), [scenario, run, t]);

  // Milestone flags also carry the latest batch figure, when there is a batch that still matches the scenario.
  const batchEntry = useResultsStore((s) => s.entries[scenario.id]);
  const forecast = useMemo(
    () => milestoneForecast(scenario, batchEntry && !isStale(batchEntry, scenario) ? batchEntry.stats : null),
    [scenario, batchEntry],
  );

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
      setT(Math.min(finishDay, Math.max(0, value)));
    },
    [setT, finishDay],
  );

  // The detail strip floats over the legend and figures under the map, so
  // selecting an item moves nothing. Where it is taller than they are it
  // reaches up over the bottom of the map: `cover` is by how much. The pane
  // gets that much extra to scroll, and the selected item is scrolled clear.
  const infoRef = useRef<HTMLDivElement | null>(null);
  const floatRef = useRef<HTMLDivElement | null>(null);
  const [cover, setCover] = useState(0);
  useLayoutEffect(() => {
    const info = infoRef.current;
    const float = floatRef.current;
    const body = bodyRef.current;
    if (selected === null || !info || !float || !body) {
      setCover(0);
      return;
    }
    const measure = () => {
      const over = Math.max(0, Math.ceil(body.getBoundingClientRect().bottom - float.getBoundingClientRect().top));
      setCover((prev) => (prev === over ? prev : over));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(float);
    observer.observe(info);
    return () => observer.disconnect();
  }, [selected, overlay]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (selected === null || cover <= 0 || !body) return;
    const el = body.querySelector<HTMLElement>(`[data-item="${CSS.escape(selected)}"]`);
    if (!el) return;
    const hiddenBy = el.getBoundingClientRect().bottom + 10 - (body.getBoundingClientRect().bottom - cover);
    if (hiddenBy > 0) body.scrollTop += hiddenBy;
  }, [selected, cover]);

  // The open roster floats over the top of the pane in the same way.
  // `topCover` is how much of the pane it covers: the pane gets that much to
  // scroll above the map and starts scrolled past it, so the map stays where
  // it was and what is under the roster can still be scrolled into view.
  // Where the pane has room to spare, the map simply ends up below the roster.
  const cardsRef = useRef<HTMLUListElement | null>(null);
  const [topCover, setTopCover] = useState(0);
  useLayoutEffect(() => {
    const cards = cardsRef.current;
    if (!rosterOpen || !cards) {
      setTopCover(0);
      return;
    }
    const measure = () => {
      const height = Math.ceil(cards.getBoundingClientRect().height) + 4;
      setTopCover((prev) => (prev === height ? prev : height));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(cards);
    return () => observer.disconnect();
  }, [rosterOpen, run, overlay]);
  const shownTopCover = useRef(0);
  // Where the pane was last scrolled to. Read here rather than from the element,
  // which has already been clamped to the shorter content when the roster closes.
  const lastScroll = useRef(0);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body) {
      body.scrollTop = Math.max(0, lastScroll.current + topCover - shownTopCover.current);
      lastScroll.current = body.scrollTop;
    }
    shownTopCover.current = topCover;
  }, [topCover]);

  const hasItems = layout.lanes.length > 0;
  const moreProblems = outcome.problems.length - PROBLEMS_SHOWN;

  return (
    <div className="rv">
      <div className="rv-toolbar">
        <OverlaySwitch />
        <Transport run={run} onTogglePlay={togglePlay} />
      </div>

      {run && snapshot && hasItems ? (
        <Roster
          scenario={scenario}
          run={run}
          snapshot={snapshot}
          open={rosterOpen}
          onToggle={setRosterOpen}
          selectedId={selected}
          onSelect={select}
          cardsRef={cardsRef}
        />
      ) : null}

      <div
        className="rv-body"
        ref={bodyRef}
        onScroll={(e) => {
          lastScroll.current = e.currentTarget.scrollTop;
        }}
      >
        {topCover > 0 ? <div aria-hidden="true" style={{ height: topCover }} /> : null}
        {run && snapshot ? (
          !hasItems ? (
            <p className="rv-empty">This scenario has no deliverables yet. Add some in Setup.</p>
          ) : overlay === 'timeline' ? (
            <Timeline scenario={scenario} run={run} t={t} tEnd={tEnd} selectedId={selected} onSelect={select} onSeek={seek} />
          ) : (
            <FlowMap
              scenario={scenario}
              run={run}
              layout={layout}
              snapshot={snapshot}
              overlay={overlay}
              runBottleneck={runBottleneck}
              forecast={forecast}
              selectedId={selected}
              onSelect={select}
            />
          )
        ) : (
          <div className="rv-error" role="alert">
            <h2>This scenario cannot be run yet</h2>
            {outcome.problems.length > 0 ? (
              <>
                <p>
                  “{scenario.name}” has {outcome.problems.length === 1 ? 'an error' : `${outcome.problems.length} errors`} that must be
                  fixed first. A batch refuses it for the same reason.
                </p>
                <ul>
                  {outcome.problems.slice(0, PROBLEMS_SHOWN).map((message, i) => (
                    <li key={i}>{message}</li>
                  ))}
                  {moreProblems > 0 ? <li>and {moreProblems} more</li> : null}
                </ul>
              </>
            ) : (
              <p>{outcome.error ?? 'The simulation did not return a result.'}</p>
            )}
            <p>Fix it in Setup, where every problem is listed next to the field that causes it.</p>
            <button type="button" className="btn btn-primary" onClick={() => openProblem()}>
              Open Setup
            </button>
          </div>
        )}
        {cover > 0 ? <div aria-hidden="true" style={{ height: cover }} /> : null}
      </div>

      {run && snapshot ? (
        <div className="rv-foot">
          <div className="rv-foot-info" ref={infoRef}>
            <Legend overlay={overlay} />
            <Metrics scenario={scenario} run={run} t={t} />
            {selected !== null ? (
              <div className="rv-detail-float" ref={floatRef}>
                <DetailStrip
                  scenario={scenario}
                  run={run}
                  snapshot={snapshot}
                  itemId={selected}
                  showStages={overlay === 'timeline'}
                  onSelect={select}
                />
              </div>
            ) : null}
          </div>
          <Scrubber scenario={scenario} run={run} t={t} tEnd={tEnd} seed={seed} onSeek={seek} />
        </div>
      ) : null}
    </div>
  );
}
export { runOnce };
