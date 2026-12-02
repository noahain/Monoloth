export type UsageRange = 'week' | 'month' | 'quarter' | 'year' | 'lifetime';

export interface HistorySessionLike {
  command?: string;
  start_time?: string;
  end_time?: string | null;
}

export interface UsageSegment {
  tool: string;
  minutes: number;
}

export interface UsageBucket {
  key: string;
  label: string;
  minutes: number;
  segments: UsageSegment[];
}

export interface UsageReport {
  buckets: UsageBucket[];
  tools: Array<{ tool: string; minutes: number }>;
  minutes: number;
  period: string;
}

const OTHER = 'Other';
const TOP_TOOLS = 5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Bucket {
  start: number;
  end: number;
  key: string;
  label: string;
}

function toolName(command: string | undefined): string {
  const name = command?.trim();
  return name || 'shell';
}

function startOfDay(value: number): Date {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function shiftMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(date: Date): string {
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function dailyBuckets(now: number, count: number): Bucket[] {
  const today = startOfDay(now);
  const end = shiftDays(today, 1).getTime();
  const starts: Date[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    starts.push(shiftDays(today, -index));
  }

  return starts.map((start, index) => {
    const next = starts[index + 1] ?? new Date(end);
    return {
      start: start.getTime(),
      end: next.getTime(),
      key: dayKey(start),
      label: dayLabel(start)
    };
  });
}

function weeklyBuckets(now: number, count: number): Bucket[] {
  const today = startOfDay(now);
  const end = shiftDays(today, 1).getTime();
  const first = shiftDays(today, -(count * 7 - 1));
  const buckets: Bucket[] = [];

  for (let index = 0; index < count; index += 1) {
    const start = shiftDays(first, index * 7);
    const next = shiftDays(start, 7);
    buckets.push({
      start: start.getTime(),
      end: Math.min(next.getTime(), end),
      key: `w${dayKey(start)}`,
      label: dayLabel(start)
    });
  }
  return buckets;
}

function monthBuckets(start: Date, end: number, limit?: number): Bucket[] {
  const buckets: Bucket[] = [];
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  while (cursor.getTime() < end) {
    if (limit != null && buckets.length >= limit) break;
    const next = shiftMonths(cursor, 1);
    buckets.push({
      start: cursor.getTime(),
      end: Math.min(next.getTime(), end),
      key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`,
      label: `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
    });
    cursor = next;
  }
  return buckets;
}

function yearBuckets(first: Date, end: number): Bucket[] {
  const buckets: Bucket[] = [];
  let year = first.getFullYear();
  const last = new Date(end);
  while (year <= last.getFullYear()) {
    const start = new Date(year, 0, 1);
    const next = new Date(year + 1, 0, 1);
    buckets.push({
      start: start.getTime(),
      end: Math.min(next.getTime(), end),
      key: String(year),
      label: String(year)
    });
    year += 1;
  }
  return buckets;
}

function bucketsFor(
  range: UsageRange,
  sessions: HistorySessionLike[],
  now: number
): { buckets: Bucket[]; period: string } {
  const today = startOfDay(now);
  const end = shiftDays(today, 1).getTime();

  if (range === 'week') return { buckets: dailyBuckets(now, 7), period: 'last 7 days' };
  if (range === 'month') return { buckets: dailyBuckets(now, 30), period: 'last 30 days' };
  if (range === 'quarter') return { buckets: weeklyBuckets(now, 13), period: 'last 13 weeks' };
  if (range === 'year') {
    const start = shiftMonths(new Date(today.getFullYear(), today.getMonth(), 1), -11);
    return { buckets: monthBuckets(start, end, 12), period: 'last 12 months' };
  }

  let earliest = now;
  for (const session of sessions) {
    if (!session?.start_time) continue;
    const start = Date.parse(session.start_time);
    if (Number.isFinite(start) && start < earliest) earliest = start;
  }

  const first = startOfDay(earliest);
  const months = (today.getFullYear() - first.getFullYear()) * 12 + today.getMonth() - first.getMonth() + 1;
  if (months <= 24) {
    const buckets = monthBuckets(new Date(first.getFullYear(), first.getMonth(), 1), end);
    return {
      buckets,
      period: buckets[0] ? `since ${buckets[0].label}` : 'lifetime'
    };
  }

  const buckets = yearBuckets(new Date(first.getFullYear(), 0, 1), end);
  return { buckets, period: `since ${buckets[0]?.label ?? 'lifetime'}` };
}

export function usageReport(
  sessions: HistorySessionLike[],
  range: UsageRange = 'month',
  now = Date.now()
): UsageReport {
  const { buckets, period } = bucketsFor(range, sessions, now);
  const perBucket = buckets.map(() => new Map<string, number>());

  for (const session of sessions) {
    if (!session?.start_time) continue;
    const start = Date.parse(session.start_time);
    const end = session.end_time ? Date.parse(session.end_time) : now;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const tool = toolName(session.command);
    for (let index = 0; index < buckets.length; index += 1) {
      const bucket = buckets[index];
      if (!bucket) continue;
      const overlap = Math.min(end, bucket.end) - Math.max(start, bucket.start);
      if (overlap <= 0) continue;

      const values = perBucket[index];
      if (values) values.set(tool, (values.get(tool) ?? 0) + overlap / 60000);
    }
  }

  const totals = new Map<string, number>();
  for (const values of perBucket) {
    for (const [tool, minutes] of values) {
      totals.set(tool, (totals.get(tool) ?? 0) + minutes);
    }
  }

  const ranked = [...totals.entries()].sort((first, second) => second[1] - first[1]);
  const top = ranked.slice(0, TOP_TOOLS).map(([tool]) => tool);
  const hasOther = ranked.length > TOP_TOOLS;
  const order = hasOther ? [...top, OTHER] : top;

  let minutes = 0;
  const reportBuckets = perBucket.map((values, index) => {
    const segments: UsageSegment[] = [];
    let other = 0;

    for (const [tool, value] of values) {
      if (top.includes(tool)) segments.push({ tool, minutes: value });
      else other += value;
    }

    segments.sort((first, second) => order.indexOf(first.tool) - order.indexOf(second.tool));
    if (other > 0) segments.push({ tool: OTHER, minutes: other });

    const bucketTotal = segments.reduce((sum, segment) => sum + segment.minutes, 0);
    minutes += bucketTotal;

    const bucket = buckets[index];
    return {
      key: bucket?.key ?? '',
      label: bucket?.label ?? '',
      minutes: bucketTotal,
      segments
    };
  });

  const tools = order.length === 0
    ? []
    : order.map((tool) => ({
        tool,
        minutes: tool === OTHER
          ? ranked.slice(TOP_TOOLS).reduce((sum, [, value]) => sum + value, 0)
          : totals.get(tool) ?? 0
      }));

  return { buckets: reportBuckets, tools, minutes, period };
}

export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}
