/**
 * The Schedule view: the run the flow map replays, drawn as a resource
 * timeline. Rows are people (or deliverables), time runs left to right, and
 * the now line is the flow map's playhead.
 *
 * The run, its seed, the playhead and the selection are the run store's
 * (../run/runStore), and the run itself comes from the run view's one-run
 * cache (`runOnce`), so going between Flow map and Schedule neither simulates
 * again nor moves the playhead. Playback speed is the flow map's: see RunView.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useActiveScenario, useAppStore } from '../store';
import { runOnce } from '../run/RunView';
import { Scrubber } from '../run/Scrubber';
import { Transport } from '../run/Transport';
import { useContentSize } from '../run/hooks';
import { baseDaysPerSecond, runEnd, runMarkers } from '../run/runData';
import { useRunStore } from '../run/runStore';
import { ScheduleGrid } from './ScheduleGrid';
import { RESOURCE_WIDTH, ZOOMS, buildSchedule, followScroll, scrollFor, timeScale, visibleRows } from './scheduleData';
import type { RowMode } from './scheduleData';
import { useScheduleStore } from './scheduleStore';
import '../run/run.css';
import './schedule.css';

const PROBLEMS_SHOWN = 3;

const ROW_MODES: { value: RowMode; label: string }[] = [
  { value: 'people', label: 'People' },
  { value: 'deliverables', label: 'Deliverables' },
];

const LEGEND: { cls: string; label: string }[] = [
  { cls: 'sv-bar-active', label: 'Being worked on' },
  { cls: 'sv-bar-active sv-bar-rework', label: 'Rework' },
  { cls: 'sv-bar-handoff', label: 'Hand-off' },
  { cls: 'sv-bar-waiting', label: 'Approval or lead time' },
  { cls: 'sv-bar-queued', label: 'In queue' },
  { cls: 'sv-bar-blocked', label: 'Blocked' },
];

function isFormTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.closest('input, textarea, select, button, a[href], summary, [role="slider"], [role="textbox"]') !== null;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ScheduleView() {
  const scenario = useActiveScenario();
  const setView = useAppStore((s) => s.setView);
  const seedOverride = useRunStore((s) => s.seed);
  const seed = seedOverride ?? scenario.seed;
  const selectedId = useRunStore((s) => s.selectedId);
  const select = useRunStore((s) => s.select);
  const playing = useRunStore((s) => s.playing);
  const storeT = useRunStore((s) => s.t);
  const setT = useRunStore((s) => s.setT);

  const zoom = useScheduleStore((s) => s.zoom);
  const setZoom = useScheduleStore((s) => s.setZoom);
  const rowMode = useScheduleStore((s) => s.rowMode);
  const setRowMode = useScheduleStore((s) => s.setRowMode);
  const grouped = useScheduleStore((s) => s.grouped);
  const setGrouped = useScheduleStore((s) => s.setGrouped);
  const collapsed = useScheduleStore((s) => s.collapsed);
  const toggleCollapsed = useScheduleStore((s) => s.toggleCollapsed);

  const outcome = useMemo(() => runOnce(scenario, seed), [scenario, seed]);
  const run = outcome.run;

  // Publish the run exactly as the run view does; a new run starts from day 0, paused.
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

  // Playback clock, the same as on the flow map.
  useEffect(() => {
    if (!playing || !run) return;
    const base = baseDaysPerSecond(run);
    let frame = 0;
    let before: number | null = null;
    const tick = (now: number) => {
      const state = useRunStore.getState();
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

  // Rows and time scale.
  const groups = useMemo(() => (run ? buildSchedule(scenario, run, rowMode) : []), [scenario, run, rowMode]);
  const rows = useMemo(() => visibleRows(groups, grouped, collapsed), [groups, grouped, collapsed]);
  const markers = useMemo(() => (run ? runMarkers(scenario, run, tEnd) : []), [scenario, run, tEnd]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { width: paneWidth } = useContentSize(scrollRef);
  const viewWidth = Math.max(0, paneWidth - RESOURCE_WIDTH);
  const scale = useMemo(() => timeScale(zoom, tEnd, viewWidth), [zoom, tEnd, viewWidth]);

  // What the grid shows now, remembered so that a change of zoom can keep it in place.
  const shown = useRef<{ pxPerDay: number; scrollLeft: number; viewWidth: number } | null>(null);
  const remember = useCallback(() => {
    const el = scrollRef.current;
    if (el) shown.current = { pxPerDay: scale.pxPerDay, scrollLeft: el.scrollLeft, viewWidth };
  }, [scale.pxPerDay, viewWidth]);

  const tRef = useRef(t);
  tRef.current = t;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || viewWidth <= 0) return;
    const before = shown.current;
    const now = tRef.current;
    if (!before || before.viewWidth <= 0) {
      // First layout: start with the now line in view.
      el.scrollLeft = scrollFor(now, scale, viewWidth, 0.25);
    } else if (before.pxPerDay !== scale.pxPerDay) {
      // A new zoom keeps the now line where it was if it was in view, otherwise the middle of the view.
      const nowX = now * before.pxPerDay - before.scrollLeft;
      if (nowX >= 0 && nowX <= before.viewWidth) {
        el.scrollLeft = scrollFor(now, scale, viewWidth, nowX / before.viewWidth);
      } else {
        const middle = (before.scrollLeft + before.viewWidth / 2) / before.pxPerDay;
        el.scrollLeft = scrollFor(middle, scale, viewWidth, 0.5);
      }
    }
    shown.current = { pxPerDay: scale.pxPerDay, scrollLeft: el.scrollLeft, viewWidth };
  }, [scale, viewWidth]);

  // While playing, the grid follows the now line.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!playing || !el || viewWidth <= 0) return;
    const next = followScroll(t, scale, viewWidth, el.scrollLeft);
    if (next !== el.scrollLeft) el.scrollLeft = next;
  }, [playing, t, scale, viewWidth]);

  const scrollTo = (left: number) => {
    scrollRef.current?.scrollTo({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };
  const page = (direction: 1 | -1) => {
    const el = scrollRef.current;
    if (el) scrollTo(el.scrollLeft + direction * viewWidth * 0.8);
  };
  const canScroll = scale.width > viewWidth + 1;

  const selected = selectedId !== null && scenario.project.deliverables.some((d) => d.id === selectedId) ? selectedId : null;
  const moreProblems = outcome.problems.length - PROBLEMS_SHOWN;
  const hasRows = groups.some((g) => g.rows.length > 0);

  return (
    <div className="sv">
      <div className="sv-bar-top">
        <div className="sv-title">
          <h2>Schedule</h2>
          <span className="sv-title-sub">One simulated run of {scenario.project.name}</span>
        </div>
        <div className="sv-seg" role="group" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <button key={z.value} type="button" className="sv-seg-btn" aria-pressed={zoom === z.value} title={z.hint} onClick={() => setZoom(z.value)}>
              {z.label}
            </button>
          ))}
        </div>
        <div className="sv-nav" role="group" aria-label="Move along the timeline">
          <button type="button" className="sv-btn sv-btn-icon" aria-label="Earlier" title="Earlier" disabled={!run || !canScroll} onClick={() => page(-1)}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 2L4 7l5 5" />
            </svg>
          </button>
          <button
            type="button"
            className="sv-btn"
            title="Scroll to the now line"
            disabled={!run || !canScroll}
            onClick={() => scrollTo(scrollFor(t, scale, viewWidth, 0.5))}
          >
            Go to now
          </button>
          <button type="button" className="sv-btn sv-btn-icon" aria-label="Later" title="Later" disabled={!run || !canScroll} onClick={() => page(1)}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 2l5 5-5 5" />
            </svg>
          </button>
        </div>
      </div>

      <div className="sv-options">
        <div className="sv-rowmode" role="group" aria-label="Rows">
          <span className="sv-options-label" aria-hidden="true">Rows</span>
          <div className="sv-seg sv-seg-small">
            {ROW_MODES.map((m) => (
              <button key={m.value} type="button" className="sv-seg-btn" aria-pressed={rowMode === m.value} onClick={() => setRowMode(m.value)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <label className="sv-check">
          <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
          <span>{rowMode === 'people' ? 'Group by team' : 'Group by process'}</span>
        </label>
        <ul className="sv-legend" aria-label="What the bars mean">
          {LEGEND.map((entry) => (
            <li key={entry.label}>
              <span aria-hidden="true" className={`sv-bar sv-bar-key sv-bar-hw ${entry.cls}`} />
              {entry.label}
            </li>
          ))}
          <li>
            <span aria-hidden="true" className="sv-bar sv-bar-key sv-bar-hw sv-bar-active" />
            <span aria-hidden="true" className="sv-bar sv-bar-key sv-bar-sw sv-bar-active" />
            Hardware, digital
          </li>
        </ul>
        <Transport run={run} onTogglePlay={togglePlay} />
      </div>

      {run ? (
        <ScheduleGrid
          scrollRef={scrollRef}
          rows={rows}
          rowMode={rowMode}
          scale={scale}
          markers={markers}
          t={t}
          finishDay={finishDay}
          selectedId={selected}
          emptyText={
            hasRows
              ? null
              : rowMode === 'people'
                ? 'This scenario has no people yet. Add some in Organization.'
                : 'This scenario has no deliverables yet. Add some in Setup.'
          }
          onSelect={select}
          onSeek={seek}
          onToggleGroup={toggleCollapsed}
          onScroll={remember}
        />
      ) : (
        <div className="sv-fill">
          <div className="rv-error" role="alert">
            <h2>This scenario cannot be run yet</h2>
            {outcome.problems.length > 0 ? (
              <>
                <p>
                  “{scenario.name}” has {outcome.problems.length === 1 ? 'an error' : `${outcome.problems.length} errors`} that must be fixed first.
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
            <button type="button" className="btn btn-primary" onClick={() => setView('setup')}>
              Open Setup
            </button>
          </div>
        </div>
      )}

      {run ? (
        <div className="sv-foot">
          <Scrubber scenario={scenario} run={run} t={t} tEnd={tEnd} seed={seed} onSeek={seek} />
        </div>
      ) : null}
    </div>
  );
}
