export type CalendarView = "week" | "month";

export function getDateKey(date: Date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return "";
  }
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function isValidDateKey(dateKey: string) {
  if (typeof dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return false;
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(0);
  parsed.setFullYear(year, month - 1, day);
  parsed.setHours(12, 0, 0, 0);
  return (
    parsed.getFullYear() === year
    && parsed.getMonth() === month - 1
    && parsed.getDate() === day
  );
}

export function parseDateKey(dateKey: string) {
  if (typeof dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return new Date(Number.NaN);
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const parsed = new Date(0);
  parsed.setFullYear(year, month - 1, day);
  parsed.setHours(12, 0, 0, 0);
  if (
    parsed.getFullYear() !== year
    || parsed.getMonth() !== month - 1
    || parsed.getDate() !== day
  ) {
    return new Date(Number.NaN);
  }
  return parsed;
}

export function getWeekStart(date: Date) {
  const result = new Date(date);
  result.setHours(12, 0, 0, 0);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}

export function getCalendarDates(anchor: Date, view: CalendarView) {
  if (view === "week") {
    const monday = getWeekStart(anchor);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      return date;
    });
  }

  const firstDay = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12);
  const lastDay = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 12);
  const start = getWeekStart(firstDay);
  const end = new Date(lastDay);
  end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));
  const dayCount = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;

  return Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

export function shiftCalendarDate(
  anchor: Date,
  view: CalendarView,
  direction: -1 | 1,
) {
  if (view === "week") {
    const shifted = new Date(anchor);
    shifted.setHours(12, 0, 0, 0);
    shifted.setDate(shifted.getDate() + direction * 7);
    return shifted;
  }

  const targetMonth = new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1, 12);
  const lastDay = new Date(
    targetMonth.getFullYear(),
    targetMonth.getMonth() + 1,
    0,
    12,
  ).getDate();
  targetMonth.setDate(Math.min(anchor.getDate(), lastDay));
  return targetMonth;
}
