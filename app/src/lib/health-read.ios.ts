import { CategoryValueSleepAnalysis, isHealthDataAvailableAsync, queryCategorySamples, queryStatisticsCollectionForQuantity, queryWorkoutSamples, requestAuthorization, WorkoutActivityType } from '@kingstinct/react-native-healthkit';
import { addDays, DAYS, daySample, sleepByNight, startOfDay, two, type Activity, type Sample } from './health-core';

export const sourceName = 'Apple Health';
export const available = () => isHealthDataAvailableAsync();

const TYPES = [
  'HKQuantityTypeIdentifierStepCount', 'HKQuantityTypeIdentifierActiveEnergyBurned', 'HKQuantityTypeIdentifierRestingHeartRate', 'HKQuantityTypeIdentifierBodyMass',
  'HKQuantityTypeIdentifierDistanceWalkingRunning', 'HKQuantityTypeIdentifierDistanceCycling', 'HKQuantityTypeIdentifierDistanceSwimming', 'HKQuantityTypeIdentifierHeartRate',
  'HKCategoryTypeIdentifierSleepAnalysis', 'HKWorkoutTypeIdentifier',
] as const;
/** Apple never says what was refused: "true" only means the sheet was shown or already answered. */
export const authorize = () => requestAuthorization({ toRead: TYPES });

const DAILY = [
  ['HKQuantityTypeIdentifierStepCount', 'steps', 'count', 'cumulativeSum'],
  ['HKQuantityTypeIdentifierActiveEnergyBurned', 'activeKcal', 'kcal', 'cumulativeSum'],
  ['HKQuantityTypeIdentifierDistanceWalkingRunning', 'distance', 'km', 'cumulativeSum'],
  ['HKQuantityTypeIdentifierRestingHeartRate', 'restingHr', 'count/min', 'discreteAverage'],
  ['HKQuantityTypeIdentifierBodyMass', 'weight', 'kg', 'mostRecent'],
] as const;
const ASLEEP: number[] = [CategoryValueSleepAnalysis.asleepUnspecified, CategoryValueSleepAnalysis.asleepCore, CategoryValueSleepAnalysis.asleepDeep, CategoryValueSleepAnalysis.asleepREM];
const NAMES: Record<string, string> = {
  traditionalStrengthTraining: 'Strength training', functionalStrengthTraining: 'Functional strength', highIntensityIntervalTraining: 'HIIT', stairClimbing: 'Stairs', stairs: 'Stairs',
  crossTraining: 'Cross training', mixedCardio: 'Mixed cardio', coreTraining: 'Core training', martialArts: 'Martial arts', cardioDance: 'Dance', socialDance: 'Dance', soccer: 'Football', jumpRope: 'Skipping', other: 'Workout',
};
const name = (t: WorkoutActivityType) => { const k = WorkoutActivityType[t] ?? 'other'; return NAMES[k] ?? k[0].toUpperCase() + k.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase(); };

export async function read(): Promise<{ samples: Sample[]; activities: Activity[] }> {
  const end = new Date(), start = addDays(startOfDay(end), -(DAYS - 1));
  const samples: Sample[] = [];
  for (const [id, kind, unit, stat] of DAILY) {
    const days = await queryStatisticsCollectionForQuantity(id, [stat], start, { day: 1 }, { filter: { date: { startDate: start, endDate: end } }, unit });
    for (const d of days) {
      const q = d.sumQuantity ?? d.mostRecentQuantity ?? d.averageQuantity;
      if (q && d.startDate) samples.push(daySample(kind, new Date(d.startDate), q.quantity));
    }
  }
  const sleep = await queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', { limit: 0, ascending: true, filter: { date: { startDate: addDays(start, -1), endDate: end } } });
  samples.push(...sleepByNight(sleep.filter(s => ASLEEP.includes(s.value)).map(s => ({ start: new Date(s.startDate), end: new Date(s.endDate) })), start));

  const activities: Activity[] = [];
  for (const w of await queryWorkoutSamples({ limit: 300, ascending: false, filter: { date: { startDate: start, endDate: end } } })) {
    const minutes = w.duration.quantity / 60; // HealthKit leaves out pauses
    if (minutes < 1) continue;
    const stat = async (id: Parameters<typeof w.getStatistic>[0], unit: string) => w.getStatistic(id, unit).catch(() => undefined);
    const kcal = (await stat('HKQuantityTypeIdentifierActiveEnergyBurned', 'kcal'))?.sumQuantity?.quantity;
    const hr = (await stat('HKQuantityTypeIdentifierHeartRate', 'count/min'))?.averageQuantity?.quantity;
    let km: number | undefined;
    for (const id of ['HKQuantityTypeIdentifierDistanceWalkingRunning', 'HKQuantityTypeIdentifierDistanceCycling', 'HKQuantityTypeIdentifierDistanceSwimming'] as const) km ??= (await stat(id, 'km'))?.sumQuantity?.quantity;
    activities.push({
      id: w.uuid, type: name(w.workoutActivityType), start: new Date(w.startDate).toISOString(), end: new Date(w.endDate).toISOString(), minutes: Math.round(minutes * 10) / 10,
      ...(kcal === undefined ? {} : { kcal: two(kcal) }), ...(km === undefined ? {} : { distanceKm: two(km) }), ...(hr === undefined ? {} : { avgHr: two(hr) }),
      source: w.sourceRevision?.source?.name?.slice(0, 60),
    });
  }
  return { samples, activities };
}
