import { useState } from 'react';
import { Spin } from 'antd';
import {
  addDays,
  api,
  minutesLabel,
  monthDay,
  parseDate,
  toDateStr,
  weekdayLabel,
  type CalendarDay,
} from '../api';
import { useResource } from '../lib/useResource';
import { PillTabs } from './PillTabs';
import { StatusChip } from './widgets';
import styles from './CalendarPanel.module.css';

type ViewValue = 'week' | 'month' | 'range';

const VIEWS = [
  { label: '周', value: 'week' },
  { label: '月', value: 'month' },
  { label: '区间', value: 'range' },
];

/** 接口上限:一次最多 62 天。 */
const MAX_SPAN = 62;
const WEEK_HEAD = ['一', '二', '三', '四', '五', '六', '日'];

function startOfMonth(date: string): string {
  const d = parseDate(date);
  return toDateStr(new Date(d.getFullYear(), d.getMonth(), 1));
}

function endOfMonth(date: string): string {
  const d = parseDate(date);
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

function shiftMonth(date: string, delta: number): string {
  const d = parseDate(date);
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + delta, 1));
}

function spanDays(from: string, to: string): number {
  return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86400000) + 1;
}

function mondayIndex(date: string): number {
  return (parseDate(date).getDay() + 6) % 7;
}

function loadPercent(day: CalendarDay): number {
  if (day.available_minutes <= 0) return day.workspace_planned_remaining_minutes > 0 ? 100 : 0;
  return Math.min(100, Math.round((day.workspace_planned_remaining_minutes / day.available_minutes) * 100));
}

function DayDetail({ day }: { day: CalendarDay }) {
  return (
    <div className={styles.detail}>
      <div className={styles.detailHead}>
        <h3 className={styles.detailTitle}>
          {monthDay(day.date)} · {weekdayLabel(day.date)}
        </h3>
        <span className={styles.detailBudget}>
          可用 <span className="num">{day.available_minutes}</span> 分钟
          {day.workspace_planned_remaining_minutes > 0
            ? ` · 已排 ${day.workspace_planned_remaining_minutes} 分钟`
            : ''}
        </span>
      </div>

      {day.has_capacity_conflict && (
        <p className={styles.conflictNote}>这一天安排的任务超出了可用时间,建议调整。</p>
      )}

      {day.tasks.length === 0 ? (
        <p className={styles.noTask}>这一天没有安排任务。</p>
      ) : (
        <ul className={styles.taskList}>
          {day.tasks.map((t) => (
            <li key={t.id} className={styles.taskItem}>
              <StatusChip status={t.execution_status} />
              <span className={styles.taskTitle}>{t.title}</span>
              <span className={styles.taskMinutes}>{minutesLabel(t.remaining_minutes)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 日历面板:周 / 月 / 日期区间三种视图,目标列表页与目标详情页共用。 */
export function CalendarPanel({ goalId, today }: { goalId: string; today: string }) {
  const [view, setView] = useState<ViewValue>('week');
  const [weekStart, setWeekStart] = useState(today);
  const [monthAnchor, setMonthAnchor] = useState(startOfMonth(today));
  const [rangeFrom, setRangeFrom] = useState(today);
  const [rangeTo, setRangeTo] = useState(addDays(today, 13));
  const [selected, setSelected] = useState(today);

  const from = view === 'week' ? weekStart : view === 'month' ? monthAnchor : rangeFrom;
  const rawTo = view === 'week' ? addDays(weekStart, 6) : view === 'month' ? endOfMonth(monthAnchor) : rangeTo;

  // 区间视图允许用户乱填:统一夹到合法范围,再请求。
  const swapped = from > rawTo;
  const safeFrom = swapped ? rawTo : from;
  const safeTo = swapped ? from : rawTo;
  const clamped = spanDays(safeFrom, safeTo) > MAX_SPAN;
  const to = clamped ? addDays(safeFrom, MAX_SPAN - 1) : safeTo;

  const { data: cal, loading, error } = useResource(
    () => api.getCalendar(goalId, safeFrom, to),
    [goalId, safeFrom, to],
  );

  const days = cal?.days ?? [];
  const selectedDay = days.find((d) => d.date === selected);
  const monthLabel = `${parseDate(monthAnchor).getFullYear()} 年 ${parseDate(monthAnchor).getMonth() + 1} 月`;
  const firstWeekday = days.length > 0 ? mondayIndex(days[0].date) : 0;
  const blanks = view === 'month' ? firstWeekday : 0;

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <PillTabs options={VIEWS} value={view} onChange={(v) => setView(v as ViewValue)} aria-label="日历视图" />
      </div>

      {view === 'week' && (
        <div className={styles.navRow}>
          <button className={styles.navBtn} onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="上一周">
            ‹
          </button>
          <span className={styles.navLabel}>
            {monthDay(weekStart)} – {monthDay(addDays(weekStart, 6))}
          </span>
          <button className={styles.navBtn} onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="下一周">
            ›
          </button>
          <button className={styles.navLink} onClick={() => setWeekStart(today)}>
            本周
          </button>
        </div>
      )}

      {view === 'month' && (
        <div className={styles.navRow}>
          <button className={styles.navBtn} onClick={() => setMonthAnchor(shiftMonth(monthAnchor, -1))} aria-label="上个月">
            ‹
          </button>
          <span className={styles.navLabel}>{monthLabel}</span>
          <button className={styles.navBtn} onClick={() => setMonthAnchor(shiftMonth(monthAnchor, 1))} aria-label="下个月">
            ›
          </button>
          <button className={styles.navLink} onClick={() => setMonthAnchor(startOfMonth(today))}>
            本月
          </button>
        </div>
      )}

      {view === 'range' && (
        <div className={styles.rangeRow}>
          <label className={styles.rangeField}>
            <span className={styles.rangeLabel}>开始</span>
            <input
              className="input"
              type="date"
              value={rangeFrom}
              onChange={(e) => setRangeFrom(e.target.value)}
            />
          </label>
          <label className={styles.rangeField}>
            <span className={styles.rangeLabel}>结束</span>
            <input
              className="input"
              type="date"
              value={rangeTo}
              onChange={(e) => setRangeTo(e.target.value)}
            />
          </label>
        </div>
      )}

      {loading ? (
        <div className="center-spin">
          <Spin />
        </div>
      ) : error || !cal ? (
        <div className="empty-box">{error ?? '日历加载失败。'}</div>
      ) : (
        <>
          {view === 'range' && (swapped || clamped) && (
            <p className={styles.hint}>
              {swapped ? '开始日期晚于结束日期,已自动对调。' : ''}
              {clamped ? `一次最多看 ${MAX_SPAN} 天,已截到 ${monthDay(to)}。` : ''}
            </p>
          )}

          {view === 'week' && (
            <div className={styles.strip} role="list" aria-label="周日历">
              {days.map((d) => {
                const isToday = d.date === today;
                const isSelected = d.date === selected;
                return (
                  <button
                    key={d.date}
                    role="listitem"
                    className={`${styles.cell} ${isSelected ? styles.selected : ''} ${
                      d.has_capacity_conflict ? styles.conflict : ''
                    }`}
                    onClick={() => setSelected(d.date)}
                    aria-pressed={isSelected}
                  >
                    <span className={styles.week}>{isToday ? '今天' : weekdayLabel(d.date)}</span>
                    <span className={`num ${styles.dayNum}`}>{parseDate(d.date).getDate()}</span>
                    <span className={styles.dots}>
                      {d.tasks.length > 0 ? (
                        Array.from({ length: Math.min(d.tasks.length, 3) }).map((_, i) => (
                          <span key={i} className={styles.dot} />
                        ))
                      ) : (
                        <span className={styles.dotEmpty} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {view === 'month' && (
            <>
              <div className={styles.monthHead} aria-hidden>
                {WEEK_HEAD.map((w) => (
                  <span key={w} className={styles.monthHeadCell}>
                    {w}
                  </span>
                ))}
              </div>
              <div className={styles.monthGrid} role="grid" aria-label={monthLabel}>
                {Array.from({ length: blanks }).map((_, i) => (
                  <span key={`blank-${i}`} className={styles.blank} />
                ))}
                {days.map((d) => {
                  const isToday = d.date === today;
                  const isSelected = d.date === selected;
                  return (
                    <button
                      key={d.date}
                      role="gridcell"
                      className={`${styles.monthCell} ${isSelected ? styles.selected : ''} ${
                        isToday ? styles.today : ''
                      } ${d.has_capacity_conflict ? styles.conflict : ''}`}
                      onClick={() => setSelected(d.date)}
                      aria-pressed={isSelected}
                      aria-label={`${monthDay(d.date)} ${weekdayLabel(d.date)}`}
                    >
                      <span className={styles.monthNum}>{parseDate(d.date).getDate()}</span>
                      <span className={styles.monthBar}>
                        <i
                          className={d.has_capacity_conflict ? styles.barRisky : styles.barOk}
                          style={{ width: `${loadPercent(d)}%` }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {view === 'range' && (
            <ul className={styles.rangeList}>
              {days.map((d) => {
                const isSelected = d.date === selected;
                return (
                  <li key={d.date}>
                    <button
                      className={`${styles.rangeItem} ${isSelected ? styles.rangeItemOn : ''}`}
                      onClick={() => setSelected(d.date)}
                      aria-pressed={isSelected}
                    >
                      <span className={styles.rangeDate}>
                        {monthDay(d.date)}
                        <em className={styles.rangeWeek}>{weekdayLabel(d.date)}</em>
                      </span>
                      <span className={styles.rangeMeta}>
                        {d.available_minutes > 0 ? (
                          <>
                            可用 <span className="num">{d.available_minutes}</span> 分钟 · 已排{' '}
                            <span className="num">{d.workspace_planned_remaining_minutes}</span> 分钟 ·{' '}
                            {d.tasks.length} 项任务
                          </>
                        ) : (
                          <>
                            未设可用时间 · {d.tasks.length} 项任务
                          </>
                        )}
                      </span>
                      {d.has_capacity_conflict && <StatusChip status="blocked" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {selectedDay ? <DayDetail day={selectedDay} /> : null}

          {cal.unscheduled_tasks.length > 0 && (
            <div className={styles.unscheduled}>
              <span className={styles.unscheduledTitle}>未排期</span>
              {cal.unscheduled_tasks.map((t) => (
                <span key={t.id} className={styles.unscheduledItem}>
                  {t.title}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
