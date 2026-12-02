import { describe, expect, it } from 'vitest';
import { formatDuration, usageReport } from './history';

function iso(year: number, month: number, day: number, hour: number, minute: number): string {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

const now = new Date(2026, 10, 26, 12, 0).getTime();

describe('usageReport', () => {
  it('splits a session across local midnight', () => {
    const report = usageReport([
      {
        command: 'claude',
        start_time: iso(2026, 11, 25, 23, 30),
        end_time: iso(2026, 11, 26, 0, 30)
      }
    ], 'month', now);

    expect(report.buckets.find((bucket) => bucket.key === '2026-11-25')?.minutes).toBeCloseTo(30);
    expect(report.buckets.find((bucket) => bucket.key === '2026-11-26')?.minutes).toBeCloseTo(30);
    expect(report.minutes).toBeCloseTo(60);
  });

  it('counts an open session up to now', () => {
    const report = usageReport([
      { command: 'opencode', start_time: iso(2026, 11, 26, 11, 0), end_time: null }
    ], 'month', now);

    expect(report.buckets.find((bucket) => bucket.key === '2026-11-26')?.minutes).toBeCloseTo(60);
  });

  it('keeps the five largest tools and groups the rest', () => {
    const commands = ['a', 'b', 'c', 'd', 'e', 'f'];
    const sessions = commands.map((command, index) => ({
      command,
      start_time: iso(2026, 11, 26, 9, index * 2),
      end_time: iso(2026, 11, 26, 9, index * 2 + 2)
    }));

    const report = usageReport(sessions, 'month', now);
    expect(report.tools).toHaveLength(6);
    expect(report.tools[5]).toEqual({ tool: 'Other', minutes: 2 });
  });

  it('uses the requested bucket size for every range', () => {
    expect(usageReport([], 'week', now).buckets).toHaveLength(7);
    expect(usageReport([], 'month', now).buckets).toHaveLength(30);
    expect(usageReport([], 'quarter', now).buckets).toHaveLength(13);
    expect(usageReport([], 'year', now).buckets).toHaveLength(12);
  });

  it('splits a multi-day session across weekly buckets', () => {
    const report = usageReport([
      {
        command: 'claude',
        start_time: iso(2026, 11, 18, 12, 0),
        end_time: iso(2026, 11, 26, 12, 0)
      }
    ], 'quarter', now);

    expect(report.buckets.filter((bucket) => bucket.minutes > 0)).toHaveLength(2);
    expect(report.minutes).toBeCloseTo(8 * 24 * 60);
  });

  it('uses monthly buckets for a short lifetime and yearly past two years', () => {
    const recent = usageReport([
      {
        command: 'claude',
        start_time: iso(2026, 9, 10, 9, 0),
        end_time: iso(2026, 9, 10, 10, 0)
      }
    ], 'lifetime', now);
    expect(recent.buckets).toHaveLength(3);
    expect(recent.minutes).toBeCloseTo(60);

    const old = usageReport([
      {
        command: 'claude',
        start_time: iso(2023, 11, 10, 9, 0),
        end_time: iso(2023, 11, 10, 10, 0)
      }
    ], 'lifetime', now);
    expect(old.buckets).toHaveLength(4);
    expect(old.minutes).toBeCloseTo(60);
  });

  it('leaves days outside the window empty', () => {
    const report = usageReport([
      { command: 'claude', start_time: iso(2026, 10, 1, 10, 0), end_time: iso(2026, 10, 1, 11, 0) }
    ], 'month', now);

    expect(report.buckets).toHaveLength(30);
    expect(report.minutes).toBe(0);
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(59)).toBe('59m');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(125)).toBe('2h 5m');
  });
});
