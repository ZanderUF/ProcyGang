import { useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { RunResult, Scenario } from '../../engine';
import { staggerLabels, useWidth } from './hooks';
import { DAYS_PER_WEEK, formatDays, weekOf } from './runData';

interface ScrubberProps {
  scenario: Scenario;
  run: RunResult;
  t: number;
  tEnd: number;
  seed: number;
  onSeek: (t: number) => void;
}

interface Marker {
  key: string;
  day: number;
  text: string;
  tone: 'target' | 'milestone' | 'finish';
}

const THUMB = 16;

export function runMarkers(scenario: Scenario, run: RunResult): Marker[] {
  const markers: Marker[] = [
    { key: '@target', day: scenario.project.targetDay, text: `target wk ${weekOf(scenario.project.targetDay)}`, tone: 'target' },
  ];
  const finishNames: string[] = [];
  for (const m of scenario.project.milestones) {
    const day = run.milestoneDays[m.id];
    if (day === undefined) continue;
    // A milestone reached at the very end shares the finish marker.
    if (Math.abs(day - run.finishDay) < 0.05) finishNames.push(m.name);
    else markers.push({ key: m.id, day, text: `${m.name} wk ${weekOf(day)}`, tone: 'milestone' });
  }
  markers.push({
    key: '@finish',
    day: run.finishDay,
    text: `${finishNames.length > 0 ? `${finishNames.join(', ')} · ` : ''}finish wk ${weekOf(run.finishDay)}`,
    tone: 'finish',
  });
  return markers;
}

export function Scrubber({ scenario, run, t, tEnd, seed, onSeek }: ScrubberProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const width = useWidth(trackRef);
  const markers = useMemo(() => runMarkers(scenario, run), [scenario, run]);
  const placed = useMemo(
    () => staggerLabels(markers, width, (m) => (m.day / tEnd) * width, (m) => m.text, 4),
    [markers, width, tEnd],
  );
  const rows = placed.reduce((n, p) => Math.max(n, p.row + 1), 1);
  const totalWeeks = Math.round(tEnd / DAYS_PER_WEEK);
  const late = run.finishDay > scenario.project.targetDay;
  const pct = tEnd > 0 ? (t / tEnd) * 100 : 0;

  const seek = (value: number) => onSeek(Math.min(tEnd, Math.max(0, value)));

  return (
    <div className="rv-scrub">
      <div className="rv-scrub-head">
        <span>
          <b>Week {weekOf(Math.min(t, tEnd - 1e-6))}</b> of {totalWeeks}
          <span className="mono rv-scrub-day"> · day {Math.floor(t)}</span>
        </span>
        <span>
          This run finishes in week {weekOf(run.finishDay)}
          {late ? (
            <span className="rv-late"> · {formatDays(run.finishDay - scenario.project.targetDay)} d after target</span>
          ) : (
            <span> · on target</span>
          )}
          <span className="mono"> · seed {seed}</span>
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
          aria-valuetext={`Week ${weekOf(Math.min(t, tEnd - 1e-6))} of ${totalWeeks}, day ${Math.floor(t)}`}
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
            else if (e.key === 'End') next = tEnd;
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
            {m.text} (day {formatDays(m.day)})
          </li>
        ))}
      </ul>
    </div>
  );
}
