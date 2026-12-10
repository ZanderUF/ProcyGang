import { useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { RunResult, Scenario } from '../../engine';
import { SeedControls } from './Transport';
import { staggerLabels, useWidth } from './hooks';
import { DAYS_PER_WEEK, formatDays, runMarkers, weekOf } from './runData';

interface ScrubberProps {
  scenario: Scenario;
  run: RunResult;
  /** Playhead, 0..run.finishDay. */
  t: number;
  /** Right-hand end of the track, in days (see runEnd). */
  tEnd: number;
  seed: number;
  onSeek: (t: number) => void;
}

const THUMB = 16;

export function Scrubber({ scenario, run, t, tEnd, seed, onSeek }: ScrubberProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const width = useWidth(trackRef);
  const markers = useMemo(() => runMarkers(scenario, run, tEnd), [scenario, run, tEnd]);
  const placed = useMemo(
    () => staggerLabels(markers, width, (m) => (m.at / tEnd) * width, (m) => m.text, 4),
    [markers, width, tEnd],
  );
  const rows = placed.reduce((n, p) => Math.max(n, p.row + 1), 1);
  // Weeks are counted to the finish of the run, where the playhead stops.
  const finish = run.finishDay;
  const totalWeeks = weekOf(Math.max(0, finish - 1e-6));
  const week = Math.min(totalWeeks, weekOf(t));
  const late = finish > scenario.project.targetDay;
  const pct = tEnd > 0 ? (t / tEnd) * 100 : 0;

  const seek = (value: number) => onSeek(Math.min(finish, Math.max(0, value)));

  return (
    <div className="rv-scrub">
      <div className="rv-scrub-head">
        <span>
          <b>Week {week}</b> of {totalWeeks}
          <span className="mono rv-scrub-day"> · day {Math.floor(t)}</span>
        </span>
        <span className="rv-scrub-run">
          <span>
            This run finishes in week {weekOf(finish)}
            {late ? (
              <span className="rv-late"> · {formatDays(finish - scenario.project.targetDay)} d after target</span>
            ) : (
              <span> · on target</span>
            )}
          </span>
          <SeedControls seed={seed} scenarioSeed={scenario.seed} />
        </span>
      </div>
      <div className="rv-scrub-track" style={{ height: 18 + rows * 14 }}>
        <input
          className="rv-range"
          type="range"
          aria-label="Playhead"
          min={0}
          max={tEnd}
          step="any"
          value={Math.min(t, tEnd)}
          aria-valuetext={`Week ${week} of ${totalWeeks}, day ${Math.floor(t)}`}
          style={{ '--rv-pct': `${pct}%` } as CSSProperties}
          onChange={(e) => seek(Number(e.target.value))}
          onKeyDown={(e) => {
            // step="any" gives a smooth thumb while playing; give the keyboard whole days and weeks.
            let next: number | null = null;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.floor(t + 1e-9) + 1;
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.ceil(t - 1e-9) - 1;
            else if (e.key === 'PageUp') next = t + DAYS_PER_WEEK;
            else if (e.key === 'PageDown') next = t - DAYS_PER_WEEK;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = finish;
            if (next !== null) {
              e.preventDefault();
              seek(next);
            }
          }}
        />
        <div className="rv-scrub-marks" ref={trackRef} aria-hidden="true" style={{ left: THUMB / 2, right: THUMB / 2 }}>
          {placed.map(({ item, x, left, row }) => (
            <span key={item.key}>
              <span className={`rv-mark rv-mark-${item.tone}`} style={{ left: x - 1, height: 16 + row * 14 }} />
              <span className={`rv-mark-label mono rv-mark-label-${item.tone}`} style={{ left: left + (left < x ? -4 : 4), top: 17 + row * 14 }}>
                {item.text}
              </span>
            </span>
          ))}
        </div>
      </div>
      <ul className="sr-only">
        {markers.map((m) => (
          <li key={m.key}>
            {m.tone === 'target' ? m.detail : `${m.detail} (day ${formatDays(m.day)})`}
          </li>
        ))}
      </ul>
    </div>
  );
}
