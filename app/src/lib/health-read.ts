import type { Activity, Sample } from './health-core';
/** Browser preview: there is no health data. Phones use health-read.ios.ts and health-read.android.ts. */
export const sourceName = 'Apple Health';
export const available = async () => false;
export const authorize = async () => false;
export const read = async (): Promise<{ samples: Sample[]; activities: Activity[] }> => ({ samples: [], activities: [] });
