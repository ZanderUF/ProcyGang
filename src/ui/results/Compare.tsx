import { useMemo } from 'react';
import { metricValue } from '../../engine/score';
import type { MetricKey, Scenario } from '../../engine/types';
import { useAppStore } from '../store';
import { formatCost, formatMetricShort } from './format';
import { buildOverlay, metricLabel, primaryMetric, scenarioFingerprint, stepPath } from './logic';
import { useResultsStore } from './resultsStore';
import type { BatchEntry } from './resultsStore';

const PRESET_LABEL: Record<string, string> = {
  product: 'Product teams',
  functional: 'Functional',
  matrix: 'Matrix',
  hybrid: 'Hybrid',
  custom: 'Custom',
};

/** Line styles that stay distinguishable without colour. */
const LINE_STYLES = [
  { color: 'var(--ink)', dash: undefined, name: 'solid' },
  { color: 'var(--hw)', dash: '7 4', name: 'dashed' },
  { color: 'var(--sw)', dash: '2 3', name: 'dotted' },
  { color: 'var(--select)', dash: '9 3 2 3', name: 'dash-dot' },
] as const;

const CHART_W = 352;
const CHART_H = 84;

interface Row {
  scenario: Scenario;
  entry: BatchEntry;
  stale: boolean;
  active: boolean;
}

export function CompareSection({ active, metric }: { active: Scenario; metric: MetricKey }) {
  const scenarios = useAppStore((s) => s.scenarios);
  const setActive = useAppStore((s) => s.setActive);
  const entries = useResultsStore((s) => s.entries);

  const rows = useMemo(() => {
    const list: Row[] = [];
    for (const scenario of scenarios) {
      const entry = entries[scenario.id];
      if (!entry) continue;
      list.push({
        scenario,
        entry,
        stale: entry.fingerprint !== scenarioFingerprint(scenario),
        active: scenario.id === active.id,
      });
    }
    return list.sort((a, b) => b.entry.result.score.total - a.entry.result.score.total);
  }, [scenarios, entries, active.id]);

  const primary = primaryMetric(active);
  const primaryLabel = metricLabel(active, primary);

  // The active scenario first, then the best scoring others, as many as there are line styles.
  const overlayRows = useMemo(() => {
    const first = rows.filter((r) => r.active);
    const rest = rows.filter((r) => !r.active);
    return [...first, ...rest].slice(0, LINE_STYLES.length);
  }, [rows]);

  const overlay = useMemo(() => {
    if (overlayRows.length < 2) return null;
    return buildOverlay(
      metric,
      overlayRows.map((r) => ({
        id: r.scenario.id,
        values: r.entry.result.summaries.map((s) => metricValue(s, metric)),
      })),
    );
  }, [overlayRows, metric]);

  if (rows.length === 0) return null;

  return (
    <section className="res-section" aria-labelledby="res-compare-title">
      <h2 className="section-title" id="res-compare-title">
        Compare variants
      </h2>
      <table className="res-table">
        <caption className="sr-only">
          Variants with batch results, best score first. Dates are for {primaryLabel}.
        </caption>
        <thead>
          <tr>
            <th scope="col">Variant</th>
            <th scope="col" className="is-num">
              Score
            </th>
            <th scope="col" className="is-num">
              P50
            </th>
            <th scope="col" className="is-num">
              P80
            </th>
            <th scope="col" className="is-num">
              Cost P80
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const stats = row.entry.stats[primary];
            const cost = row.entry.stats['cost'];
            return (
              <tr
                key={row.scenario.id}
                className={row.active ? 'is-active' : ''}
                onClick={() => setActive(row.scenario.id)}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="res-variant"
                    aria-current={row.active ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActive(row.scenario.id);
                    }}
                  >
                    {row.scenario.name}
                  </button>
                  <span className="res-sub res-variant-meta">
                    {PRESET_LABEL[row.scenario.org.preset] ?? row.scenario.org.preset}
                    {row.active ? ' · active' : ''}
                    {row.stale ? (
                      <>
                        {' · '}
                        <span className="res-alert-text">out of date</span>
                      </>
                    ) : null}
                  </span>
                </th>
                <td className="is-num">{Math.round(row.entry.result.score.total)}</td>
                <td className="is-num">{stats ? formatMetricShort(primary, stats.p50) : '–'}</td>
                <td className="is-num">{stats ? formatMetricShort(primary, stats.p80) : '–'}</td>
                <td className="is-num">{cost ? formatCost(cost.p80) : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="res-note">
        P50 and P80 are for <b>{primaryLabel}</b>. Select a variant to make it the active scenario.
      </p>

      {rows.length < 2 ? (
        <p className="res-note">Run a batch for another variant (or “Run all variants”) to overlay their distributions.</p>
      ) : overlay && overlay.maxShare > 0 ? (
        <div className="res-overlay">
          <h3 className="res-subtitle">{metricLabel(active, metric)}: distributions overlaid</h3>
          <svg
            className="res-overlay-svg"
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Distributions of ${metricLabel(active, metric)} for ${overlayRows
              .map((r) => r.scenario.name)
              .join(', ')}, from ${formatMetricShort(metric, overlay.from)} to ${formatMetricShort(metric, overlay.to)}`}
          >
            {overlay.series.map((series, i) => {
              const style = LINE_STYLES[i];
              if (!style) return null;
              return (
                <path
                  key={series.id}
                  d={stepPath(series.shares, overlay.maxShare, CHART_W, CHART_H - 2)}
                  transform="translate(0 1)"
                  fill={style.color}
                  fillOpacity={0.06}
                  stroke={style.color}
                  strokeWidth={i === 0 ? 2 : 1.75}
                  strokeDasharray={style.dash}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
          <div className="res-axis">
            <span>{formatMetricShort(metric, overlay.from)}</span>
            <span>{formatMetricShort(metric, overlay.to)}</span>
          </div>
          <ul className="res-list res-overlay-legend">
            {overlayRows.map((row, i) => {
              const style = LINE_STYLES[i];
              const stats = row.entry.stats[metric];
              if (!style) return null;
              return (
                <li key={row.scenario.id}>
                  <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
                    <line
                      x1="1"
                      y1="5"
                      x2="27"
                      y2="5"
                      stroke={style.color}
                      strokeWidth={i === 0 ? 2 : 1.75}
                      strokeDasharray={style.dash}
                    />
                  </svg>
                  <span className="res-legend-name">
                    {row.scenario.name} <span className="res-sub">({style.name})</span>
                  </span>
                  <span className="res-num">
                    {stats && Number.isFinite(stats.p50)
                      ? `P50 ${formatMetricShort(metric, stats.p50)} · P80 ${formatMetricShort(metric, stats.p80)}`
                      : 'no data'}
                  </span>
                </li>
              );
            })}
          </ul>
          {rows.length > overlayRows.length ? (
            <p className="res-note">
              Showing {overlayRows.length} of {rows.length} variants: the active one and the best scoring others.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="res-note">No variant has data for this metric.</p>
      )}
    </section>
  );
}
