import { useState } from 'react';
import { Spin } from 'antd';
import { addDays, api, minutesLabel, monthDay, parseDate, weekdayLabel, type CalendarDay } from '../api';
import { useResource } from '../lib/useResource';
import { StatusChip } from './widgets';
import styles from './WeekCalendar.module.css';

/** 7 天日历条 + 选中日明细,目标详情页与目标列表页共用。 */
export function WeekCalendar({ goalId, today }: { goalId: string; today: string }) {
  const from = today;
  const to = addDays(today, 6);
  const { data: cal, loading, error } = useResource(() => api.getCalendar(goalId, from, to), [goalId, from, to]);
  const [selected, setSelected] = useState<string>(today);

  if (loading) {
    return (
      <div className="center-spin">
        <Spin />
      </div>
    );
  }
  if (error || !cal) {
    return <div className="empty-box">{error ?? '日历加载失败。'}</div>;
  }

  const selectedDay: CalendarDay | undefined = cal.days.find((d) => d.date === selected);
  const todayDate = today;

  return (
    <div className={styles.wrap}>
      <div className={styles.strip} role="list" aria-label="本周日历">
        {cal.days.map((d) => {
          const isToday = d.date === todayDate;
          const isSelected = d.date === selected;
          const dayNum = parseDate(d.date).getDate();
          return (
            <button
              key={d.date}
              role="listitem"
              className={`${styles.cell} ${isSelected ? styles.selected : ''} ${d.has_capacity_conflict ? styles.conflict : ''}`}
              onClick={() => setSelected(d.date)}
              aria-pressed={isSelected}
            >
              <span className={styles.week}>{isToday ? '今天' : weekdayLabel(d.date)}</span>
              <span className={`num ${styles.dayNum}`}>{dayNum}</span>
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

      {selectedDay ? (
        <div className={styles.detail}>
          <div className={styles.detailHead}>
            <h3 className={styles.detailTitle}>
              {monthDay(selectedDay.date)} · {weekdayLabel(selectedDay.date)}
            </h3>
            <span className={styles.detailBudget}>
              可用 <span className="num">{selectedDay.available_minutes}</span> 分钟
              {selectedDay.workspace_planned_remaining_minutes > 0
                ? ` · 已排 ${selectedDay.workspace_planned_remaining_minutes} 分钟`
                : ''}
            </span>
          </div>

          {selectedDay.has_capacity_conflict && (
            <p className={styles.conflictNote}>这一天安排的任务超出了可用时间,建议调整。</p>
          )}

          {selectedDay.tasks.length === 0 ? (
            <p className={styles.noTask}>这一天没有安排任务。</p>
          ) : (
            <ul className={styles.taskList}>
              {selectedDay.tasks.map((t) => (
                <li key={t.id} className={styles.taskItem}>
                  <StatusChip status={t.execution_status} />
                  <span className={styles.taskTitle}>{t.title}</span>
                  <span className={styles.taskMinutes}>{minutesLabel(t.remaining_minutes)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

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
    </div>
  );
}
