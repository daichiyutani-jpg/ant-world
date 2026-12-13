/** ゲーム内時間。単位は「分」。1日=1440分、1年=365日（うるう年なし）。 */
export const MIN_PER_HOUR = 60;
export const MIN_PER_DAY = 1440;
export const DAYS_PER_YEAR = 365;
export const MIN_PER_YEAR = MIN_PER_DAY * DAYS_PER_YEAR;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_START = MONTH_DAYS.reduce<number[]>((a, d, i) => { a.push(i === 0 ? 0 : a[i - 1] + MONTH_DAYS[i - 1]); return a; }, []);

/** 速度の段階。値は「現実1秒あたりのゲーム分」。通常=現実10分でゲーム1日（指示書の初期案）。 */
export const SPEEDS = [
  { key: 'pause', label: '一時停止', gmPerSec: 0 },
  { key: 'slow', label: 'スロー（実時間の1/4）', gmPerSec: 1 / 240 },
  { key: 'real', label: '実時間（観察）', gmPerSec: 1 / 60 },
  { key: 'x1', label: '通常', gmPerSec: 2.4 },
  { key: 'x2', label: '2倍速', gmPerSec: 4.8 },
  { key: 'x5', label: '5倍速', gmPerSec: 12 },
  { key: 'x10', label: '10倍速', gmPerSec: 24 },
  { key: 'x50', label: '50倍速', gmPerSec: 120 },
  { key: 'x100', label: '100倍速', gmPerSec: 240 },
] as const;
export type SpeedKey = (typeof SPEEDS)[number]['key'];
export const speedOf = (k: SpeedKey) => SPEEDS.find((s) => s.key === k)!.gmPerSec;

export interface Calendar { year: number; dayOfYear: number; month: number; day: number; hour: number; minute: number; season: Season }
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASON_LABEL: Record<Season, string> = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };

/** startDoy: ゲーム開始時の通日（0=1月1日） */
export function calendar(minute: number, startDoy: number): Calendar {
  const totalDays = Math.floor(minute / MIN_PER_DAY) + startDoy;
  const year = Math.floor(totalDays / DAYS_PER_YEAR) + 1;
  const dayOfYear = totalDays % DAYS_PER_YEAR;
  let month = 0; while (month < 11 && MONTH_START[month + 1] <= dayOfYear) month++;
  const day = dayOfYear - MONTH_START[month] + 1;
  const minOfDay = ((minute % MIN_PER_DAY) + MIN_PER_DAY) % MIN_PER_DAY;
  return { year, dayOfYear, month: month + 1, day, hour: Math.floor(minOfDay / 60), minute: Math.floor(minOfDay % 60), season: seasonOf(month + 1) };
}
export function seasonOf(month: number): Season {
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'autumn';
  return 'winter';
}
export function monthStartDoy(month: number): number { return MONTH_START[month - 1]; }
export function formatCal(c: Calendar): string {
  return `${c.year}年目 ${c.month}月${c.day}日 ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}
export function formatDuration(min: number): string {
  if (min < 60) return `${Math.round(min)}分`;
  if (min < MIN_PER_DAY) return `${Math.floor(min / 60)}時間${Math.round(min % 60)}分`;
  const d = Math.floor(min / MIN_PER_DAY);
  if (d < 365) return `${d}日${Math.floor((min % MIN_PER_DAY) / 60)}時間`;
  return `${Math.floor(d / 365)}年${d % 365}日`;
}
