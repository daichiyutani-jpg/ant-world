/**
 * 気候・天気・昼夜・四季。月平均気温・降水日の割合は各気候帯の代表的な観測値（気象庁・各国気象機関の平年値）を
 * 丸めた値をもとにしたゲーム上の設定。温帯=東京、亜熱帯=那覇、熱帯=マナウス、乾燥地=フェニックス付近を参考にした。
 */
import type { Climate } from '../data/types';
import type { Rng } from '../rng';
import { calendar, MIN_PER_DAY } from '../time';

const T_MEAN: Record<Climate, number[]> = {
  temperate: [5.4, 6.1, 9.4, 14.3, 18.8, 21.9, 25.7, 26.9, 23.3, 18.0, 12.5, 7.7],
  subtropical: [17.3, 17.5, 19.1, 21.5, 24.2, 27.2, 29.1, 29.0, 27.9, 25.5, 22.5, 19.0],
  tropical: [26.5, 26.4, 26.5, 26.5, 26.6, 26.5, 26.7, 27.5, 28.0, 28.0, 27.5, 27.0],
  desert: [13.0, 15.0, 18.0, 22.0, 27.0, 32.0, 35.0, 34.0, 31.0, 24.0, 17.0, 12.0],
};
const T_RANGE: Record<Climate, number> = { temperate: 8, subtropical: 5, tropical: 8, desert: 15 };
const RAIN_P: Record<Climate, number[]> = {
  temperate: [0.2, 0.22, 0.3, 0.32, 0.35, 0.42, 0.38, 0.3, 0.4, 0.33, 0.25, 0.18],
  subtropical: [0.35, 0.35, 0.35, 0.35, 0.42, 0.45, 0.3, 0.4, 0.35, 0.25, 0.25, 0.3],
  tropical: [0.6, 0.6, 0.62, 0.6, 0.5, 0.35, 0.3, 0.25, 0.3, 0.4, 0.5, 0.55],
  desert: [0.08, 0.08, 0.06, 0.03, 0.02, 0.02, 0.12, 0.15, 0.07, 0.04, 0.05, 0.08],
};
const HUM: Record<Climate, number[]> = {
  temperate: [50, 52, 58, 62, 68, 75, 78, 74, 74, 68, 62, 54],
  subtropical: [68, 70, 72, 76, 80, 83, 78, 78, 76, 70, 68, 66],
  tropical: [86, 87, 88, 88, 86, 82, 78, 76, 76, 79, 82, 85],
  desert: [36, 32, 27, 20, 16, 15, 28, 32, 30, 28, 32, 38],
};
const DAYLEN: Record<Climate, [number, number]> = { temperate: [9.8, 14.6], subtropical: [10.6, 13.7], tropical: [11.9, 12.2], desert: [10, 14.3] };

export type Weather = 'sunny' | 'cloudy' | 'rain' | 'heavy' | 'storm' | 'snow' | 'fog' | 'dust';
export const WEATHER_LABEL: Record<Weather, string> = { sunny: '晴れ', cloudy: 'くもり', rain: '雨', heavy: '大雨', storm: '暴風雨（台風）', snow: '雪', fog: '霧', dust: '砂嵐' };

export type DisasterKind = 'flood' | 'drought' | 'heatwave' | 'coldsnap' | 'typhoon' | 'duststorm' | 'mowing' | 'pesticide' | 'trampling' | 'construction';
export const DISASTER_LABEL: Record<DisasterKind, string> = {
  flood: '浸水・洪水', drought: '干ばつ', heatwave: '猛暑', coldsnap: '寒波', typhoon: '台風', duststorm: '砂嵐',
  mowing: '草刈り（人間活動）', pesticide: '農薬散布（人間活動）', trampling: '踏みつけ（人間活動）', construction: '工事（人間活動）',
};

export interface ClimateState {
  day: number;           // 計算済みの日（ゲーム開始からの日数）
  weather: Weather;
  anomaly: number;       // 今日の平年差（℃）
  rainMm: number;        // 今日の雨量
  dryDays: number;       // 連続で雨のない日
  wetness: number;       // 地表の湿り 0..1
  snowCm: number;
  events: { kind: DisasterKind; startDay: number; endDay: number; x?: number; y?: number; r?: number }[];
}

export function newClimateState(): ClimateState {
  return { day: -1, weather: 'sunny', anomaly: 0, rainMm: 0, dryDays: 0, wetness: 0.4, snowCm: 0, events: [] };
}

/** 1日ごとの天気を決める（日付が変わった時に1回） */
export function rollDay(cs: ClimateState, climate: Climate, day: number, startDoy: number, rng: Rng, humanLevel: number, sizeM: number): DisasterKind[] {
  const cal = calendar(day * MIN_PER_DAY, startDoy);
  const m = cal.month - 1;
  const prevRain = cs.weather === 'rain' || cs.weather === 'heavy' || cs.weather === 'storm';
  const p = Math.min(0.9, RAIN_P[climate][m] * (prevRain ? 1.5 : 0.85));
  cs.anomaly = cs.anomaly * 0.7 + rng.normal(0, climate === 'tropical' ? 0.6 : 1.6);
  const started: DisasterKind[] = [];
  const active = (k: DisasterKind) => cs.events.some((e) => e.kind === k && e.endDay >= day);
  // 台風（亜熱帯・温帯の8〜10月）
  if ((climate === 'subtropical' || climate === 'temperate') && m >= 7 && m <= 9 && !active('typhoon') && rng.chance(climate === 'subtropical' ? 0.025 : 0.012)) {
    cs.events.push({ kind: 'typhoon', startDay: day, endDay: day + 1 }); started.push('typhoon');
  }
  const meanT = T_MEAN[climate][m] + cs.anomaly;
  let w: Weather;
  if (active('typhoon')) { w = 'storm'; cs.rainMm = rng.range(80, 250); }
  else if (rng.chance(p)) {
    const heavy = rng.chance(climate === 'tropical' ? 0.3 : climate === 'desert' ? 0.25 : 0.15);
    w = meanT < 1.5 ? 'snow' : heavy ? 'heavy' : 'rain';
    cs.rainMm = w === 'heavy' ? rng.range(40, 120) : rng.range(2, 25);
  } else {
    cs.rainMm = 0;
    w = climate === 'desert' && rng.chance(0.03) ? 'dust' : rng.chance(0.08) && climate !== 'desert' ? 'fog' : rng.chance(climate === 'desert' ? 0.1 : 0.35) ? 'cloudy' : 'sunny';
  }
  cs.weather = w;
  if (w === 'snow') cs.snowCm += rng.range(1, 10);
  else if (meanT > 3) cs.snowCm = Math.max(0, cs.snowCm - meanT * 0.8);
  cs.dryDays = cs.rainMm > 1 ? 0 : cs.dryDays + 1;
  cs.wetness = Math.max(0, Math.min(1, cs.wetness * (climate === 'desert' ? 0.75 : 0.88) + cs.rainMm / 60));
  // 洪水（大雨・台風）
  if ((w === 'heavy' && cs.rainMm > 80) || w === 'storm') { if (!active('flood')) { cs.events.push({ kind: 'flood', startDay: day, endDay: day + 2 }); started.push('flood'); } }
  // 干ばつ（暖かい季節に雨のない日が続く）
  if (cs.dryDays >= (climate === 'desert' ? 60 : 21) && meanT > 15 && !active('drought')) { cs.events.push({ kind: 'drought', startDay: day, endDay: day + 10 }); started.push('drought'); }
  if (cs.anomaly > 4 && meanT > 26 && !active('heatwave')) { cs.events.push({ kind: 'heatwave', startDay: day, endDay: day + 3 }); started.push('heatwave'); }
  if (cs.anomaly < -4 && !active('coldsnap')) { cs.events.push({ kind: 'coldsnap', startDay: day, endDay: day + 3 }); started.push('coldsnap'); }
  if (w === 'dust') { cs.events.push({ kind: 'duststorm', startDay: day, endDay: day }); started.push('duststorm'); }
  // 人間活動（場所つき）
  if (humanLevel > 0.2 && cs.weather !== 'rain' && cs.weather !== 'heavy') {
    const warm = meanT > 12;
    const tryEv = (k: DisasterKind, prob: number, r: number) => {
      if (rng.chance(prob)) { cs.events.push({ kind: k, startDay: day, endDay: day, x: rng.range(0, sizeM), y: rng.range(0, sizeM), r }); started.push(k); }
    };
    if (warm) tryEv('mowing', 0.03 * humanLevel, rng.range(2, 6));
    if (warm) tryEv('pesticide', 0.008 * humanLevel, rng.range(1.5, 4));
    tryEv('trampling', 0.15 * humanLevel, rng.range(0.5, 1.5));
    tryEv('construction', 0.001 * humanLevel, rng.range(2, 4));
  }
  cs.events = cs.events.filter((e) => e.endDay >= day - 1);
  cs.day = day;
  return started;
}

export interface Env { tempC: number; humidity: number; light: number; isDay: boolean; sunAngle: number; season: string; month: number; hour: number }

/** その時刻の気温・湿度・明るさ（地表）。毎回計算でき、状態を持たない */
export function envAt(cs: ClimateState, climate: Climate, minute: number, startDoy: number): Env {
  const cal = calendar(minute, startDoy);
  const m = cal.month - 1;
  const hourF = cal.hour + cal.minute / 60;
  const meanT = T_MEAN[climate][m] + cs.anomaly;
  const range = T_RANGE[climate] * (cs.weather === 'sunny' ? 1.15 : cs.weather === 'cloudy' || cs.weather === 'fog' ? 0.6 : 0.45);
  let tempC = meanT + (range / 2) * Math.cos(((hourF - 14) / 24) * 2 * Math.PI);
  if (cs.events.some((e) => e.kind === 'heatwave' && e.endDay >= cs.day)) tempC += 3;
  if (cs.events.some((e) => e.kind === 'coldsnap' && e.endDay >= cs.day)) tempC -= 3;
  const wetBoost = cs.rainMm > 0 ? 18 : cs.weather === 'fog' ? 20 : 0;
  const humidity = Math.max(5, Math.min(100, HUM[climate][m] + wetBoost - (tempC - meanT) * 2.2));
  const [dmin, dmax] = DAYLEN[climate];
  const dayLen = dmin + (dmax - dmin) * (0.5 - 0.5 * Math.cos(((cal.dayOfYear - 10) / 365) * 2 * Math.PI));
  const sunrise = 12 - dayLen / 2, sunset = 12 + dayLen / 2;
  const isDay = hourF >= sunrise && hourF <= sunset;
  const sunAngle = isDay ? Math.sin(((hourF - sunrise) / dayLen) * Math.PI) : -Math.sin(((hourF < sunrise ? hourF + 24 - sunset : hourF - sunset) / (24 - dayLen)) * Math.PI);
  const cloud = cs.weather === 'sunny' ? 1 : cs.weather === 'cloudy' ? 0.6 : cs.weather === 'fog' ? 0.5 : 0.35;
  const light = Math.max(0, sunAngle) * cloud;
  return { tempC, humidity, light, isDay, sunAngle, season: cal.season, month: cal.month, hour: hourF };
}

/** 地中の温度。深さ(cm)が深いほど日較差・年較差が小さい */
export function soilTemp(climate: Climate, airC: number, minute: number, startDoy: number, depthCm: number): number {
  const cal = calendar(minute, startDoy);
  const monthMean = T_MEAN[climate][cal.month - 1];
  const annual = T_MEAN[climate].reduce((a, b) => a + b, 0) / 12;
  return annual + (monthMean - annual) * Math.exp(-depthCm / 150) + (airC - monthMean) * Math.exp(-depthCm / 12);
}

export function monthMeanTemp(climate: Climate, month: number): number { return T_MEAN[climate][month - 1]; }
