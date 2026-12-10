import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Scenario } from '../../engine';
import {
  formatInt,
  formatMetric,
  formatMetricShort,
  formatPercent,
  formatTarget,
  formatTargetShort,
  metricUnit,
} from './format';
import type { PanelMetricKey } from './format';
import {
  METRIC_GROUPS,
  buildChart,
  metricLabel,
  metricOptions,
  onTargetShare,
  runValue,
  targetFor,
  unreachedFromStats,
} from './logic';
import type { BatchEntry } from './resultsStore';

interface DistributionProps {
  scenario: Scenario;
  entry: BatchEntry;
  metric: PanelMetricKey;
  onMetricChange: (metric: PanelMetricKey) => void;
}

function pct(x: number): string {
  return `${(x * 100).toFixed(3)}%`;
}

export function Distribution({ scenario, entry, metric, onMetricChange }: DistributionProps) {
  const options = useMemo(() => metricOptions(scenario), [scenario]);
  const label = metricLabel(scenario, metric);
  const target = targetFor(scenario, metric);
  const stats = entry.stats[metric];
  const summaries = entry.result.summaries;

  const chart = useMemo(() => {
    if (!stats) return null;
    return buildChart(
      metric,
      stats,
      target ? target.value : null,
      // Empty for a batch restored without its runs; the chart then uses the stored histogram.
      summaries.map((s) => runValue(s, metric)),
    );
  }, [metric, stats, target?.value, summaries]);

  const onTarget = target ? onTargetShare(entry.result, metric, target) : null;
  const unreached = unreachedFromStats(entry.result.n, stats);
  const scorable = options.find((o) => o.key === metric)?.group !== 'Flow';
  const isDay = metricUnit(metric) === 'days';

  const [hover, setHover] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const barRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const bars = chart?.bars ?? [];
  const cursorIndex = Math.min(cursor, Math.max(0, bars.length - 1));
  const hovered = hover !== null ? bars[hover] : undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next = cursorIndex;
    if (event.key === 'ArrowRight') next = Math.min(bars.length - 1, cursorIndex + 1);
    else if (event.key === 'ArrowLeft') next = Math.max(0, cursorIndex - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = bars.length - 1;
    else return;
    event.preventDefault();
    setCursor(next);
    barRefs.current[next]?.focus();
  };

  const groups = METRIC_GROUPS;
  const markers = chart?.markers ?? [];
  // Tick labels that would collide drop to a lower row.
  const TICK_CLEARANCE = 0.085;
  const tickRows: number[] = [];
  markers.forEach((m, i) => {
    let row = 0;
    while (markers.some((other, j) => j < i && tickRows[j] === row && Math.abs(other.x - m.x) < TICK_CLEARANCE)) row++;
    tickRows.push(row);
  });
  const tickRowCount = Math.max(0, ...tickRows.map((r) => r + 1));
  const barLabels = chart?.discrete === true && bars.length <= 16;

  return (
    <section className="res-section" aria-labelledby="res-dist-title">
      <h2 className="section-title" id="res-dist-title">
        Distribution
      </h2>
      <label className="res-picker">
        <span className="field-label">Metric</span>
        <select
          className="select"
          value={metric}
          onChange={(e) => {
            setHover(null);
            setCursor(0);
            onMetricChange(e.target.value as PanelMetricKey);
          }}
        >
          {groups.map((group) => {
            const inGroup = options.filter((o) => o.group === group);
            if (inGroup.length === 0) return null;
            return (
              <optgroup key={group} label={group}>
                {inGroup.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </label>

      {onTarget !== null && target ? (
        <p className="res-lead">
          On target in <b>{formatPercent(onTarget)}</b> of {formatInt(entry.result.n)} runs
          <span className="res-muted"> · target {formatTarget(metric, target.value)}</span>
        </p>
      ) : (
        <p className="res-lead res-muted">
          {scorable
            ? 'No target is set for this metric. Add it to the scorecard in Setup to score it.'
            : 'This measure explains the result; it has no target and is not scored.'}
        </p>
      )}
      {unreached > 0 ? (
        <p className="res-note res-alert-text">
          Not reached in {formatInt(unreached)} of {formatInt(entry.result.n)} runs; those runs are not in the chart.
        </p>
      ) : null}

      {chart && bars.length > 0 && stats ? (
        <div className="res-chart-wrap">
          <div className="res-target-row" aria-hidden="true">
            {chart.targetX !== null && target ? (
              <span
                className="res-target-label"
                style={{
                  left: pct(chart.targetX),
                  transform: `translateX(${chart.targetX < 0.2 ? '0' : chart.targetX > 0.8 ? '-100%' : '-50%'})`,
                }}
              >
                {chart.targetOff === 'below' ? '◂ ' : ''}
                target {formatTargetShort(metric, target.value)}
                {chart.targetOff === 'above' ? ' ▸' : ''}
              </span>
            ) : null}
          </div>
          <div
            className="res-chart"
            role="group"
            aria-label={`Histogram of ${label}, from ${formatMetric(metric, chart.axisFrom)} to ${formatMetric(
              metric,
              chart.axisTo,
            )}. Use the arrow keys to move between bars.`}
            onKeyDown={onKeyDown}
            onMouseLeave={() => setHover(null)}
          >
            {bars.map((bar, i) => (
              <button
                key={i}
                type="button"
                ref={(el) => {
                  barRefs.current[i] = el;
                }}
                className="res-bar-slot"
                style={{ left: pct(bar.x0), width: pct(bar.x1 - bar.x0) }}
                tabIndex={i === cursorIndex ? 0 : -1}
                aria-label={`${bar.rangeLabel}: ${formatInt(bar.count)} ${bar.count === 1 ? 'run' : 'runs'}${
                  bar.onTarget === null ? '' : bar.onTarget ? ', on target' : ', over target'
                }`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => {
                  setHover(i);
                  setCursor(i);
                }}
                onBlur={() => setHover(null)}
              >
                <span
                  className={`res-bar-fill ${bar.onTarget === false ? 'is-over' : 'is-on'}`}
                  style={{ height: bar.count === 0 ? 0 : `max(2px, ${(bar.height * 100).toFixed(2)}%)` }}
                />
              </button>
            ))}
            {chart.targetX !== null && chart.targetOff === null ? (
              <span className="res-target-line" style={{ left: pct(chart.targetX) }} aria-hidden="true" />
            ) : null}
          </div>
          <div className="res-ticks" style={{ height: 8 + tickRowCount * 13 }} aria-hidden="true">
            {markers.map((m, i) => (
              <span key={m.label} className="res-tick" style={{ left: pct(m.x) }}>
                <span
                  className="res-tick-label"
                  style={{
                    top: 7 + (tickRows[i] ?? 0) * 13,
                    transform: `translateX(${m.x < 0.04 ? '0' : m.x > 0.96 ? '-100%' : '-50%'})`,
                  }}
                >
                  {m.label}
                </span>
              </span>
            ))}
          </div>
          {barLabels ? (
            <div className="res-bar-labels" aria-hidden="true">
              {bars.map((bar, i) => (
                <span key={i} style={{ left: pct((bar.x0 + bar.x1) / 2) }}>
                  {formatMetricShort(metric, bar.from)}
                </span>
              ))}
            </div>
          ) : (
            <div className="res-axis">
              <span>{formatMetricShort(metric, chart.axisFrom)}</span>
              <span>{formatMetricShort(metric, chart.axisTo)}</span>
            </div>
          )}
          <dl className="res-percentiles">
            {markers.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>
                  <b>{formatMetricShort(metric, m.value)}</b>
                  {isDay && Number.isFinite(m.value) ? <span>day {Math.round(m.value)}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
          <p className="res-readout" aria-live="off">
            {hovered ? (
              <>
                <b>{hovered.rangeLabel}</b>: {formatInt(hovered.count)} {hovered.count === 1 ? 'run' : 'runs'} (
                {formatPercent(hovered.count / Math.max(1, entry.result.n))})
              </>
            ) : (
              'Point at a bar, or use the arrow keys in the chart, to read it.'
            )}
          </p>
          {target ? (
            <p className="res-legend">
              <span className="res-swatch is-on" aria-hidden="true" /> on target
              <span className="res-swatch is-over" aria-hidden="true" /> over target
              <span className="res-swatch-line" aria-hidden="true" /> target
            </p>
          ) : null}
        </div>
      ) : (
        <p className="res-note">No run reached this milestone, so there is nothing to chart.</p>
      )}
    </section>
  );
}
