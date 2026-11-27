// 日期与时间的展示工具。mock 服务端 "今天" 固定为 2026-11-17,
// 由 mock 的 serverToday 统一提供,避免客户端时钟漂移。

export const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function parseDate(dateStr: string): Date {
  // 按本地时区解析,避免 new Date('YYYY-MM-DD') 被当 UTC 造成的跨日偏移
  const [y, m, d] = dateStr.split('-').map((n) => Number(n));
  return new Date(y, m - 1, d);
}

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr: string, n: number): string {
  return toDateStr(new Date(parseDate(dateStr).getTime() + n * DAY_MS));
}

export function diffDays(from: string, to: string): number {
  return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / DAY_MS);
}

export function weekdayLabel(dateStr: string): string {
  return WEEKDAY[parseDate(dateStr).getDay()];
}

/** 例如 2026-11-17 -> "11月17日" */
export function monthDay(dateStr: string): string {
  const d = parseDate(dateStr);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 例如 2026-11-17 -> "11/17" */
export function shortDate(dateStr: string): string {
  const d = parseDate(dateStr);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function isSameDay(a: string, b: string): boolean {
  return a === b;
}

/** 分钟 -> "2小时" / "45分钟" / "1小时15分" */
export function minutesLabel(minutes: number | null): string {
  if (minutes === null) return '待确认';
  if (minutes <= 0) return '0分钟';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}分钟`;
  if (m === 0) return `${h}小时`;
  return `${h}小时${m}分`;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function nowIso(): string {
  return new Date().toISOString();
}
