import { aggregateGroupByPeriod, aggregateRecord, ExerciseType, getGrantedPermissions, getSdkStatus, initialize, readRecords, requestPermission, SdkAvailabilityStatus } from 'react-native-health-connect';
import { addDays, DAYS, dayKey, daySample, sleepByNight, startOfDay, two, type Activity, type Sample } from './health-core';

export const sourceName = 'Health Connect';
export const available = async () => (await getSdkStatus()) === SdkAvailabilityStatus.SDK_AVAILABLE && initialize();

const TYPES = ['Steps', 'ActiveCaloriesBurned', 'RestingHeartRate', 'Weight', 'Distance', 'SleepSession', 'HeartRate', 'ExerciseSession'] as const;
const granted = async () => new Set((await getGrantedPermissions()).flatMap(p => ('accessType' in p && p.accessType === 'read' ? [p.recordType as string] : [])));
/** Android does say what was refused: true if anything at all was allowed. */
export async function authorize() {
  if (!(await available())) return false;
  const have = await granted();
  if (!TYPES.every(t => have.has(t))) await requestPermission(TYPES.map(recordType => ({ accessType: 'read' as const, recordType })));
  return (await granted()).size > 0;
}

const T = ExerciseType;
const NAMES: Record<number, string> = {
  [T.RUNNING]: 'Running', [T.RUNNING_TREADMILL]: 'Running', [T.WALKING]: 'Walking', [T.HIKING]: 'Hiking', [T.BIKING]: 'Cycling', [T.BIKING_STATIONARY]: 'Cycling',
  [T.SWIMMING_POOL]: 'Swimming', [T.SWIMMING_OPEN_WATER]: 'Swimming', [T.ROWING]: 'Rowing', [T.ROWING_MACHINE]: 'Rowing', [T.ELLIPTICAL]: 'Elliptical',
  [T.STAIR_CLIMBING]: 'Stairs', [T.STAIR_CLIMBING_MACHINE]: 'Stairs', [T.STRENGTH_TRAINING]: 'Strength training', [T.WEIGHTLIFTING]: 'Strength training',
  [T.CALISTHENICS]: 'Functional strength', [T.HIGH_INTENSITY_INTERVAL_TRAINING]: 'HIIT', [T.BOOT_CAMP]: 'Cross training', [T.EXERCISE_CLASS]: 'Mixed cardio',
  [T.YOGA]: 'Yoga', [T.PILATES]: 'Pilates', [T.STRETCHING]: 'Flexibility', [T.BOXING]: 'Boxing', [T.MARTIAL_ARTS]: 'Martial arts', [T.DANCING]: 'Dance',
  [T.SOCCER]: 'Football', [T.RUGBY]: 'Rugby', [T.TENNIS]: 'Tennis', [T.GOLF]: 'Golf', [T.BASKETBALL]: 'Basketball', [T.ROCK_CLIMBING]: 'Climbing',
};
const between = (a: Date, b: Date) => ({ operator: 'between' as const, startTime: a.toISOString(), endTime: b.toISOString() });

export async function read(): Promise<{ samples: Sample[]; activities: Activity[] }> {
  if (!(await available())) return { samples: [], activities: [] };
  const have = await granted();
  const end = new Date(), start = addDays(startOfDay(end), -(DAYS - 1));
  const byDay = { timeRangeFilter: between(start, end), timeRangeSlicer: { period: 'DAYS' as const, length: 1 } };
  const samples: Sample[] = [];
  // Zero means "nothing recorded" here, not "zero steps": leave the day out.
  const add = (kind: string, rows: { startTime: string; value: number | undefined }[]) => { for (const r of rows) if (r.value) samples.push(daySample(kind, new Date(r.startTime), r.value)); };
  if (have.has('Steps')) add('steps', (await aggregateGroupByPeriod({ recordType: 'Steps', ...byDay })).map(r => ({ startTime: r.startTime, value: r.result.COUNT_TOTAL })));
  if (have.has('ActiveCaloriesBurned')) add('activeKcal', (await aggregateGroupByPeriod({ recordType: 'ActiveCaloriesBurned', ...byDay })).map(r => ({ startTime: r.startTime, value: r.result.ACTIVE_CALORIES_TOTAL?.inKilocalories })));
  if (have.has('Distance')) add('distance', (await aggregateGroupByPeriod({ recordType: 'Distance', ...byDay })).map(r => ({ startTime: r.startTime, value: r.result.DISTANCE?.inKilometers })));
  if (have.has('RestingHeartRate')) add('restingHr', (await aggregateGroupByPeriod({ recordType: 'RestingHeartRate', ...byDay })).map(r => ({ startTime: r.startTime, value: r.result.BPM_AVG })));
  if (have.has('Weight')) {
    // The day's last weigh-in, not an average.
    const last = new Map<string, { at: Date; kg: number }>();
    for (const r of await all('Weight', start, end)) { const at = new Date(r.time); const k = dayKey(at); if (!last.has(k) || last.get(k)!.at < at) last.set(k, { at, kg: r.weight.inKilograms }); }
    for (const { at, kg } of last.values()) samples.push(daySample('weight', at, kg));
  }
  if (have.has('SleepSession')) {
    const spans = (await all('SleepSession', addDays(start, -1), end)).flatMap(s => {
      // Stages: 2 sleeping, 4 light, 5 deep, 6 REM. A night written without stages counts whole.
      const stages = s.stages ?? [];
      return (stages.length ? stages.filter(x => [2, 4, 5, 6].includes(x.stage)) : [s]).map(x => ({ start: new Date(x.startTime), end: new Date(x.endTime) }));
    });
    samples.push(...sleepByNight(spans, start));
  }

  const activities: Activity[] = [];
  if (have.has('ExerciseSession')) {
    for (const w of (await readRecords('ExerciseSession', { timeRangeFilter: between(start, end), ascendingOrder: false, pageSize: 300 })).records) {
      const from = new Date(w.startTime), to = new Date(w.endTime), minutes = (+to - +from) / 60_000, origin = w.metadata?.dataOrigin;
      if (minutes < 1 || !w.metadata?.id) continue;
      const range = between(from, to), own = { timeRangeFilter: range, dataOriginFilter: origin ? [origin] : [] };
      // Energy and distance from the app that recorded it; heart rate from whatever measured it.
      const kcal = have.has('ActiveCaloriesBurned') ? (await aggregateRecord({ recordType: 'ActiveCaloriesBurned', ...own })).ACTIVE_CALORIES_TOTAL?.inKilocalories : undefined;
      const km = have.has('Distance') ? (await aggregateRecord({ recordType: 'Distance', ...own })).DISTANCE?.inKilometers : undefined;
      const hr = have.has('HeartRate') ? (await aggregateRecord({ recordType: 'HeartRate', timeRangeFilter: range })).BPM_AVG : undefined;
      activities.push({
        id: w.metadata.id, type: NAMES[w.exerciseType] ?? 'Workout', start: from.toISOString(), end: to.toISOString(), minutes: Math.round(minutes * 10) / 10,
        ...(kcal ? { kcal: two(kcal) } : {}), ...(km ? { distanceKm: two(km) } : {}), ...(hr ? { avgHr: two(hr) } : {}), source: origin?.slice(0, 60),
      });
    }
  }
  return { samples, activities };
}

async function all<T extends 'Weight' | 'SleepSession'>(type: T, from: Date, to: Date) {
  const out = [];
  let pageToken: string | undefined;
  do {
    const page = await readRecords(type, { timeRangeFilter: between(from, to), pageSize: 1000, ...(pageToken ? { pageToken } : {}) });
    out.push(...page.records);
    pageToken = page.pageToken || undefined;
  } while (pageToken);
  return out;
}
