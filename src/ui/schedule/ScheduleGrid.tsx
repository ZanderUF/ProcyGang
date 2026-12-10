/**
 * The grid of the Schedule view: a sticky resource column, a sticky two-row
 * time header with the markers, one row of bars per resource and the now
 * line. Everything scrolls inside `scrollRef`; the page does not.
 *
 * The bars do not depend on the playhead and are memoized. What moves with
 * it (the now line and the thin progress line inside each bar) is positioned
 * from one CSS variable, --sv-now, set on the content element.
 */
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Marker } from '../run/runData';
import { staggerLabels } from '../run/hooks';
import { DAYS_PER_WEEK, formatDays, weekOf } from '../run/runData';
import {
  RESOURCE_WIDTH,
  barDetail,
  barTop,
  dayRange,
  headerTiers,
  moveBar,
  nowKeyTarget,
  nowLabel,
} from './scheduleData';
import type { Bar, BarMove, RowMode, ScheduleRow, TimeScale, VisibleRow } from './scheduleData';

interface GridProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  rows: VisibleRow[];
  rowMode: RowMode;
  scale: TimeScale;
  markers: Marker[];
  /** Playhead in days. */
  t: number;
  finishDay: number;
  selectedId: string | null;
  /** Shown in place of the rows when there are none. */
  emptyText: string | null;
  onSelect: (id: string | null) => void;
  onSeek: (day: number) => void;
  onToggleGroup: (id: string) => void;
  onScroll: () => void;
}

const BLOCK_ROW = 22;
const WEEK_ROW = 22;
const MARK_ROW = 14;
/** Bars narrower than this carry no text. */
const LABEL_MIN_WIDTH = 34;
const TIP_WIDTH = 280;

interface Tip {
  bar: Bar;
  rowName: string;
  left: number;
  top: number;
  above: boolean;
}

interface RowsProps {
  rows: VisibleRow[];
  scale: TimeScale;
  selectedId: string | null;
  /** Key of the one bar that is in the tab order. */
  tabKey: string | null;
  onSelect: (id: string | null) => void;
  onToggleGroup: (id: string) => void;
  onBarFocus: (bar: Bar, rowName: string, el: HTMLElement) => void;
  onBarEnter: (bar: Bar, rowName: string, el: HTMLElement, clientX: number) => void;
  onBarLeave: () => void;
  onBarKey: (e: KeyboardEvent<HTMLButtonElement>, bar: Bar) => void;
}

function Dot({ row }: { row: ScheduleRow }) {
  return <span aria-hidden="true" className={`sv-dot sv-dot-${row.tone}`} title={row.toneHint} />;
}

const Rows = memo(function Rows({ rows, scale, selectedId, tabKey, onSelect, onToggleGroup, onBarFocus, onBarEnter, onBarLeave, onBarKey }: RowsProps) {
  const px = scale.pxPerDay;
  return (
    <>
      {rows.map((entry) => {
        if (entry.type === 'group') {
          const { group, collapsed } = entry;
          return (
            <div key={group.id} className="sv-row sv-row-group" style={{ height: entry.height }}>
              <div className="sv-res sv-res-group">
                <button type="button" className="sv-group-btn" aria-expanded={!collapsed} onClick={() => onToggleGroup(group.id)}>
                  <svg aria-hidden="true" className="sv-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={collapsed ? 'M4 2l4 4-4 4' : 'M2 4l4 4 4-4'} />
                  </svg>
                  <span className="sv-group-name">{group.name}</span>
                  {group.sub !== '' ? <span className="sv-group-sub">{group.sub}</span> : null}
                </button>
              </div>
              <div className="sv-track sv-track-group" />
            </div>
          );
        }
        const { row } = entry;
        const rowSelected = row.itemId !== undefined && row.itemId === selectedId;
        return (
          <div key={row.id} className={`sv-row${rowSelected ? ' sv-row-selected' : ''}`} style={{ height: entry.height }}>
            <div className="sv-res">
              <Dot row={row} />
              <div className="sv-res-text">
                {row.itemId !== undefined ? (
                  <button
                    type="button"
                    className="sv-res-name sv-res-btn"
                    aria-pressed={rowSelected}
                    title={rowSelected ? 'Clear the selection' : `Select ${row.name}`}
                    onClick={() => onSelect(rowSelected ? null : (row.itemId ?? null))}
                  >
                    {row.name}
                  </button>
                ) : (
                  <span className="sv-res-name">{row.name}</span>
                )}
                <span className="sv-res-sub">{row.sub}</span>
              </div>
            </div>
            <div className="sv-track">
              {row.bars.map((bar) => {
                // One pixel short, so that bars that follow each other stay apart.
                const width = Math.max(3, (bar.to - bar.from) * px - 1);
                const selected = bar.itemId === selectedId;
                const cls = [
                  'sv-bar',
                  `sv-bar-${bar.tone}`,
                  `sv-bar-${bar.state}`,
                  bar.rework ? 'sv-bar-rework' : '',
                  selected ? 'sv-bar-selected' : '',
                  selectedId !== null && !selected ? 'sv-bar-dim' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                const style = { left: bar.from * px, width, top: barTop(bar.lane, row.lanes), '--sv-x': `${bar.from * px}px`, '--sv-w': `${width}px` } as CSSProperties;
                return (
                  <button
                    key={bar.key}
                    type="button"
                    className={cls}
                    style={style}
                    data-bar={bar.key}
                    tabIndex={bar.key === tabKey ? 0 : -1}
                    aria-pressed={selected}
                    aria-label={`${row.kind === 'person' ? `${row.name}: ` : ''}${barDetail(bar)}`}
                    onClick={() => onSelect(selected ? null : bar.itemId)}
                    onFocus={(e) => onBarFocus(bar, row.name, e.currentTarget)}
                    onBlur={onBarLeave}
                    onMouseEnter={(e) => onBarEnter(bar, row.name, e.currentTarget, e.clientX)}
                    onMouseLeave={onBarLeave}
                    onKeyDown={(e) => onBarKey(e, bar)}
                  >
                    {width >= LABEL_MIN_WIDTH ? <span className="sv-bar-label">{bar.label}</span> : null}
                    <span className="sv-bar-progress" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
});

const KEY_MOVES: Record<string, BarMove> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Home: 'first',
  End: 'last',
};

export function ScheduleGrid({ scrollRef, rows, rowMode, scale, markers, t, finishDay, selectedId, emptyText, onSelect, onSeek, onToggleGroup, onScroll }: GridProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const px = scale.pxPerDay;
  const tiers = useMemo(() => headerTiers(scale), [scale]);
  const placed = useMemo(
    () => staggerLabels(markers, scale.width, (m) => m.at * px, (m) => m.text, 3, 'below', 6.2),
    [markers, scale.width, px],
  );
  const markRows = placed.reduce((n, p) => Math.max(n, p.row + 1), 1);
  const headHeight = BLOCK_ROW + WEEK_ROW + markRows * MARK_ROW + 4;

  const dataRows = useMemo(() => rows.flatMap((entry) => (entry.type === 'row' ? [entry.row] : [])), [rows]);
  // One bar is in the tab order: the one last focused, or the first.
  const tabKey = useMemo(() => {
    if (focusKey !== null && dataRows.some((row) => row.bars.some((bar) => bar.key === focusKey))) return focusKey;
    for (const row of dataRows) {
      const first = [...row.bars].sort((a, b) => a.from - b.from)[0];
      if (first) return first.key;
    }
    return null;
  }, [dataRows, focusKey]);

  const showTip = useCallback((bar: Bar, rowName: string, el: HTMLElement, clientX?: number) => {
    const root = rootRef.current;
    const scroller = scrollRef.current;
    if (!root || !scroller) return;
    const rootRect = root.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    // The visible part of the bar starts right of the resource column.
    const visibleLeft = Math.max(rect.left, scroller.getBoundingClientRect().left + RESOURCE_WIDTH);
    const anchor = clientX ?? visibleLeft + 12;
    const left = Math.min(Math.max(8, anchor - rootRect.left - 16), Math.max(8, rootRect.width - TIP_WIDTH - 8));
    const above = rect.bottom - rootRect.top + 110 > rootRect.height;
    setTip({ bar, rowName, left, top: above ? rect.top - rootRect.top - 6 : rect.bottom - rootRect.top + 6, above });
  }, [scrollRef]);

  const onBarFocus = useCallback(
    (bar: Bar, rowName: string, el: HTMLElement) => {
      setFocusKey(bar.key);
      if (el.matches(':focus-visible')) showTip(bar, rowName, el);
    },
    [showTip],
  );
  const onBarEnter = useCallback((bar: Bar, rowName: string, el: HTMLElement, clientX: number) => showTip(bar, rowName, el, clientX), [showTip]);
  const onBarLeave = useCallback(() => setTip(null), []);

  const rowsRef = useRef(dataRows);
  rowsRef.current = dataRows;
  const onBarKey = useCallback((e: KeyboardEvent<HTMLButtonElement>, bar: Bar) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const move = KEY_MOVES[e.key];
    if (!move) return;
    e.preventDefault();
    const next = moveBar(rowsRef.current, bar.key, move);
    if (next === bar.key) return;
    contentRef.current?.querySelector<HTMLElement>(`[data-bar="${CSS.escape(next)}"]`)?.focus();
  }, []);

  // Dragging the now line, and clicking the header, move the playhead.
  const dayAt = (clientX: number): number => {
    const content = contentRef.current;
    if (!content) return 0;
    return (clientX - content.getBoundingClientRect().left - RESOURCE_WIDTH) / px;
  };
  const dragging = useRef(false);
  const dragStart = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.currentTarget.focus();
  };
  const dragMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (dragging.current) onSeek(dayAt(e.clientX));
  };
  const dragEnd = (e: ReactPointerEvent<HTMLElement>) => {
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onNowKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const next = nowKeyTarget(e.key, t, finishDay);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onSeek(next);
    // Keep the line in sight while it is moved from the keyboard.
    const scroller = scrollRef.current;
    if (scroller) {
      const view = scroller.clientWidth - RESOURCE_WIDTH;
      const x = next * px - scroller.scrollLeft;
      if (x < 24) scroller.scrollLeft = Math.max(0, next * px - 24);
      else if (x > view - 24) scroller.scrollLeft = next * px - view + 24;
    }
  };

  const nowX = t * px;
  // The pill hangs to the right of the line, and to its left near the end of the track.
  const pillLeft = nowX > scale.width - 130;
  const totalWeeks = weekOf(Math.max(0, finishDay - 1e-6));
  const contentStyle = { width: RESOURCE_WIDTH + scale.width, '--sv-res': `${RESOURCE_WIDTH}px`, '--sv-now': `${nowX}px`, '--sv-week': `${px * DAYS_PER_WEEK}px`, '--sv-day': `${px}px` } as CSSProperties;
  const days = px >= 24;

  return (
    <div className="sv-grid-wrap" ref={rootRef}>
      <div
        className="sv-scroll"
        ref={scrollRef}
        role="group"
        aria-label={rowMode === 'people' ? 'Schedule: people over time' : 'Schedule: deliverables over time'}
        onScroll={(e) => {
          // Bar labels stay in view while their bar runs off to the left (see .sv-bar-label).
          contentRef.current?.style.setProperty('--sv-scroll', `${e.currentTarget.scrollLeft}px`);
          if (tip) setTip(null);
          onScroll();
        }}
      >
        <div className={`sv-content${days ? ' sv-content-days' : ''}`} ref={contentRef} style={contentStyle}>
          <div className="sv-head" style={{ height: headHeight }}>
            <div className="sv-corner">{rowMode === 'people' ? 'People' : 'Deliverables'}</div>
            <div
              className="sv-axis"
              style={{ width: scale.width }}
              title="Click to move the now line here"
              onClick={(e) => {
                if (e.target instanceof HTMLElement && e.target.closest('.sv-now-pill')) return;
                onSeek(dayAt(e.clientX));
              }}
            >
              {tiers.blocks.map((block) => (
                <div key={block.key} className="sv-block" style={{ left: block.from * px, width: (block.to - block.from) * px, height: BLOCK_ROW }}>
                  <span className="sv-block-label">{block.label}</span>
                </div>
              ))}
              {tiers.weeks.map((week) => (
                <div
                  key={week.week}
                  className={`sv-week mono${week.label.length <= 3 ? ' sv-week-narrow' : ''}`}
                  style={{ left: week.from * px, width: px * DAYS_PER_WEEK, top: BLOCK_ROW, height: WEEK_ROW }}
                >
                  {week.label}
                </div>
              ))}
              {placed.map(({ item, left, x, row }) => (
                <span key={item.key}>
                  <span className={`sv-mark sv-mark-${item.tone}`} style={{ left: x, top: BLOCK_ROW + WEEK_ROW + row * MARK_ROW + 2 }} />
                  <span
                    className={`sv-mark-label mono sv-mark-label-${item.tone}`}
                    title={item.detail}
                    style={{ left: left + (left < x ? -4 : 5), top: BLOCK_ROW + WEEK_ROW + row * MARK_ROW + 2 }}
                  >
                    {item.text}
                  </span>
                </span>
              ))}
              <span className="sv-now sv-now-head" aria-hidden="true" />
              <span
                className={`sv-now-pill mono${pillLeft ? ' sv-now-pill-left' : ''}`}
                style={{ top: BLOCK_ROW + 2 }}
                role="slider"
                tabIndex={0}
                aria-label="Now line"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={Math.round(finishDay * 10) / 10}
                aria-valuenow={Math.round(t * 10) / 10}
                aria-valuetext={`Week ${weekOf(t)} of ${totalWeeks}, day ${Math.floor(t)}`}
                title="Drag, or use the arrow keys: one day per press, Page up and Page down one week"
                onPointerDown={dragStart}
                onPointerMove={dragMove}
                onPointerUp={dragEnd}
                onPointerCancel={dragEnd}
                onKeyDown={onNowKey}
              >
                {nowLabel(t)}
              </span>
            </div>
          </div>

          <Rows
            rows={rows}
            scale={scale}
            selectedId={selectedId}
            tabKey={tabKey}
            onSelect={onSelect}
            onToggleGroup={onToggleGroup}
            onBarFocus={onBarFocus}
            onBarEnter={onBarEnter}
            onBarLeave={onBarLeave}
            onBarKey={onBarKey}
          />
          {emptyText !== null ? <p className="sv-empty">{emptyText}</p> : null}
          <div className="sv-row sv-row-fill" aria-hidden="true">
            <div className="sv-res" />
            <div className="sv-track" />
          </div>

          {/* Vertical lines over the tracks: markers and the now line. */}
          <div className="sv-lines" style={{ top: headHeight, width: scale.width }}>
            {placed.map(({ item, x }) => (
              <span key={item.key} aria-hidden="true" className={`sv-mark sv-mark-${item.tone}`} style={{ left: x }} />
            ))}
            <span className="sv-now" aria-hidden="true" />
            <span className="sv-now-grip" aria-hidden="true" onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd} />
          </div>
        </div>
      </div>

      {tip ? (
        <div className={`sv-tip${tip.above ? ' sv-tip-above' : ''}`} aria-hidden="true" style={{ left: tip.left, top: tip.top, width: TIP_WIDTH }}>
          <b>{tip.bar.itemName}</b>
          <span>
            {tip.bar.stageName}: {tip.bar.stateText}
            {tip.bar.rework ? `, rework pass ${tip.bar.pass}` : ''}
          </span>
          {tip.bar.personName ? <span>{tip.bar.state === 'handoff' ? `On its way to ${tip.bar.personName}` : tip.bar.personName}</span> : null}
          <span className="mono sv-tip-days">
            {dayRange(tip.bar.from, tip.bar.to)} · wk {weekOf(tip.bar.from)}
            {weekOf(Math.max(tip.bar.from, tip.bar.to - 1e-6)) !== weekOf(tip.bar.from) ? `–${weekOf(Math.max(tip.bar.from, tip.bar.to - 1e-6))}` : ''}
          </span>
        </div>
      ) : null}

      <TextAlternative rows={rows} rowMode={rowMode} markers={markers} />
    </div>
  );
}

/** The same schedule as a table, for people who do not see the chart. */
const TextAlternative = memo(function TextAlternative({ rows, rowMode, markers }: { rows: VisibleRow[]; rowMode: RowMode; markers: Marker[] }) {
  return (
    <table className="sr-only">
      <caption>
        Schedule as a table: one row per {rowMode === 'people' ? 'person' : 'deliverable'}.{' '}
        {markers.map((m) => (m.tone === 'target' ? m.detail : `${m.detail} (day ${formatDays(m.day)})`)).join('. ')}.
      </caption>
      <thead>
        <tr>
          <th scope="col">{rowMode === 'people' ? 'Person' : 'Deliverable'}</th>
          <th scope="col">Summary</th>
          <th scope="col">Bars, in time order</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((entry) =>
          entry.type === 'group' ? (
            <tr key={entry.group.id}>
              <th scope="colgroup" colSpan={3}>
                {entry.group.name}
                {entry.group.sub !== '' ? `: ${entry.group.sub}` : ''}
                {entry.collapsed ? ' (rows hidden)' : ''}
              </th>
            </tr>
          ) : (
            <tr key={entry.row.id}>
              <th scope="row">{entry.row.name}</th>
              <td>{entry.row.sub}</td>
              <td>
                {entry.row.bars.length === 0 ? (
                  'Nothing in this run'
                ) : (
                  <ol>
                    {entry.row.bars.map((bar) => (
                      <li key={bar.key}>{barDetail(bar)}</li>
                    ))}
                  </ol>
                )}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
});
