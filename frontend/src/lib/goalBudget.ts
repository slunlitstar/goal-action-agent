import { addDays, diffDays } from '../api/format';
import type { DayBudget } from '../api/types';

export type Duration = { hours: string; minutes: string };

export type BudgetRule = {
  id: string;
  date: string;
  duration: Duration;
  repeatWeekly: boolean;
};

export function durationInMinutes(duration: Duration): number {
  const hours = Number(duration.hours);
  const minutes = Number(duration.minutes);
  const total = hours * 60 + minutes;
  if (
    (!duration.hours && !duration.minutes) ||
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    minutes < 0 ||
    minutes > 59 ||
    total > 1440
  ) return NaN;
  return total;
}

export function expandGoalBudget(
  today: string,
  deadline: string,
  defaultMinutes: number,
  rules: BudgetRule[],
): DayBudget[] {
  const oneOff = new Map(rules.filter((rule) => !rule.repeatWeekly)
    .map((rule) => [rule.date, durationInMinutes(rule.duration)]));
  const weekly = rules.filter((rule) => rule.repeatWeekly)
    .sort((a, b) => b.date.localeCompare(a.date));

  return Array.from({ length: diffDays(today, deadline) + 1 }, (_, index) => {
    const date = addDays(today, index);
    const repeatedRule = weekly.find((rule) => rule.date <= date && diffDays(rule.date, date) % 7 === 0);
    return {
      date,
      available_minutes: oneOff.get(date) ??
        (repeatedRule ? durationInMinutes(repeatedRule.duration) : defaultMinutes),
    };
  });
}
