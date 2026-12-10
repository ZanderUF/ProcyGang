import { useState } from 'react';
import type { RunResult } from '../../engine';
import { DAYS_PER_WEEK, baseDaysPerSecond } from './runData';
import { SPEEDS, useRunStore } from './runStore';
import type { Overlay, Speed } from './runStore';

const OVERLAYS: { value: Overlay; label: string; hint: string }[] = [
  { value: 'queues', label: 'Queues', hint: 'Where items are and what state they are in' },
  { value: 'utilization', label: 'Utilization', hint: 'Who is working on what, and how loaded each person is' },
  { value: 'wait', label: 'Wait time', hint: 'Days items have waited at each stage, from day 0 to the playhead' },
  { value: 'defects', label: 'Defect origin', hint: 'Chance of a defect at each work stage, where defects were caught and which stage the work was sent back to, up to the playhead' },
  { value: 'timeline', label: 'Timeline', hint: 'One row per deliverable over time' },
];

function Icon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function OverlaySwitch() {
  const overlay = useRunStore((s) => s.overlay);
  const setOverlay = useRunStore((s) => s.setOverlay);
  return (
    <div className="rv-overlays" role="group" aria-label="Overlay">
      <span className="rv-overlays-label" aria-hidden="true">Overlay</span>
      {OVERLAYS.map((o) => (
        <button
          key={o.value}
          type="button"
          className="rv-pill"
          aria-pressed={overlay === o.value}
          title={o.hint}
          onClick={() => setOverlay(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A seed is a whole number the engine can use; anything else is not applied. */
export function parseSeed(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Seed box. Typing only edits the text; the seed is applied (and the run
 * simulated) on Enter or when the box loses the focus, so typing 42 does not
 * first run seed 4. Escape puts the current seed back.
 */
function SeedInput({ seed, onCommit }: { seed: number; onCommit: (seed: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const value = parseSeed(draft);
    setDraft(null);
    if (value !== null && value !== seed) onCommit(value);
  };
  return (
    <input
      className="rv-seed-input mono"
      type="number"
      inputMode="numeric"
      step={1}
      title="Press Enter to run this seed"
      value={draft ?? String(seed)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation();
          setDraft(null);
        }
      }}
      onBlur={commit}
    />
  );
}

/** Seed of the run on screen, with the ways to change it. Shown in the scrubber head. */
export function SeedControls({ seed, scenarioSeed }: { seed: number; scenarioSeed: number }) {
  const seedOverride = useRunStore((s) => s.seed);
  const setSeed = useRunStore((s) => s.setSeed);
  return (
    <span className="rv-seed-group" role="group" aria-label="Random seed">
      <label className="rv-seed">
        <span>Seed</span>
        <SeedInput seed={seed} onCommit={setSeed} />
      </label>
      <button type="button" className="rv-tbtn rv-tbtn-text rv-tbtn-small" title="Run again with the next seed" onClick={() => setSeed(seed + 1)}>
        New seed
      </button>
      {seedOverride !== null && seedOverride !== scenarioSeed ? (
        <button
          type="button"
          className="rv-tbtn rv-tbtn-text rv-tbtn-small"
          title={`Back to the scenario's own seed, ${scenarioSeed}`}
          onClick={() => setSeed(null)}
        >
          Reset
        </button>
      ) : null}
    </span>
  );
}

interface TransportProps {
  run: RunResult | null;
  onTogglePlay: () => void;
}

export function Transport({ run, onTogglePlay }: TransportProps) {
  const playing = useRunStore((s) => s.playing);
  const speed = useRunStore((s) => s.speed);
  const setSpeed = useRunStore((s) => s.setSpeed);
  const setT = useRunStore((s) => s.setT);
  const setPlaying = useRunStore((s) => s.setPlaying);
  const disabled = run === null;

  const step = (direction: 1 | -1) => {
    const t = useRunStore.getState().t;
    const week = t / DAYS_PER_WEEK;
    const next = direction === 1 ? Math.floor(week + 1e-9) + 1 : Math.ceil(week - 1e-9) - 1;
    setPlaying(false);
    setT(Math.min(run?.finishDay ?? 0, Math.max(0, next * DAYS_PER_WEEK)));
  };

  const weeksPerSecond = run ? (baseDaysPerSecond(run) * speed) / DAYS_PER_WEEK : speed;

  return (
    <div className="rv-transport">
      <div className="rv-transport-group" role="group" aria-label="Playback">
        <button
          type="button"
          className="rv-tbtn"
          aria-label="Restart from day 0"
          title="Restart from day 0"
          disabled={disabled}
          onClick={() => {
            setPlaying(false);
            setT(0);
          }}
        >
          <Icon d="M4 4v10M14 4l-7 5 7 5z" />
        </button>
        <button type="button" className="rv-tbtn" aria-label="Step one week back" title="Step one week back" disabled={disabled} onClick={() => step(-1)}>
          <Icon d="M13 4l-6 5 6 5zM4 4v10" />
        </button>
        <button
          type="button"
          className="rv-tbtn rv-tbtn-play"
          aria-label={playing ? 'Pause run' : 'Play run'}
          title={playing ? 'Pause (space)' : 'Play (space)'}
          disabled={disabled}
          onClick={onTogglePlay}
        >
          {playing ? <Icon d="M6 4v10M12 4v10" /> : <Icon d="M6 4l8 5-8 5z" />}
        </button>
        <button type="button" className="rv-tbtn" aria-label="Step one week forward" title="Step one week forward" disabled={disabled} onClick={() => step(1)}>
          <Icon d="M5 4l6 5-6 5zM14 4v10" />
        </button>
        <label className="rv-speed" title={`${weeksPerSecond.toFixed(1).replace(/\.0$/, '')} simulated weeks per second`}>
          <span className="sr-only">Simulation speed</span>
          <select
            className="rv-speed-select mono"
            value={speed}
            onChange={(e) => {
              const value = Number(e.target.value);
              const match = SPEEDS.find((s) => s === value);
              if (match !== undefined) setSpeed(match satisfies Speed);
            }}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
