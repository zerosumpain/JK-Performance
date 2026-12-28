/** The parts of docs/API.md this app reads. Anything a server might leave out is optional. */
export type Role = 'client' | 'coach';
export type Me = {
  id: string; name: string; email: string | null; role: Role; isDemo?: boolean;
  membership: { plan: string; planName: string; creditsLeft: number; creditsTotal: number; renewsOn?: string | null;
    subscription?: { status: string; interval: 'month' | 'year'; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
    sessionPlan?: object | null; switch?: { plan: string; planName: string; from: string } | null } | null;
  coach: { id: string; name: string; avatarUrl?: string | null; replyLine?: string } | null;
  features?: Record<string, boolean | number | string>;
  preferences?: { notificationsOn: boolean; eveningReminderTime: string | null };
  healthSharing?: boolean | null; onboarded?: boolean;
};
export type PersonRef = { id: string; name: string; initials?: string };

export type WeekHabit = { id: string; name: string; kind?: 'check' | 'count'; doneToday?: boolean; progress?: number; target?: number; value?: number | null; unit?: string; week?: (boolean | null)[] };
export type Session = { bookingId?: string; title?: string; when?: string; start?: string } | null;
export type Week = {
  date: string; dateLabel?: string; dayName?: string; greeting?: string; firstName?: string; unread?: number;
  days?: { date: string; letter: string; today?: boolean; mark?: string | null; done?: boolean }[];
  today?: { title?: string; progress?: number; restDay?: boolean; coachLine?: string | { text?: string } | null; habits?: WeekHabit[];
    workout?: { id: string; title?: string; minutes?: number; completed?: boolean; blocks?: { itemId: string; label: string; done?: boolean }[] } | null };
  plan?: Session; review?: Session;
};

export type LoggedSet = { number: number; load: string; reps: number; rpe: number | null; at: string | null };
export type WorkoutItem = {
  id: string; order: number; exercise: { id: string; name: string; equipment?: string; videoUrl?: string | null };
  sets: number; reps: string; load: string; rpe: number | null; note: string | null; tempo?: string | null; logged: LoggedSet[]; previous: string | null;
};
export type Workout = {
  id: string; clientId: string; date: string; title: string; startsAt?: string | null; location?: string | null; notes?: string; published: boolean;
  completedAt: string | null; completionNote?: string | null; feel?: number | null; feelWord?: string | null; items: WorkoutItem[];
};
export type WorkoutSummary = Omit<Workout, 'items'> & { itemCount: number; doneCount: number };

export type Direction = {
  locked?: boolean; aim?: string | null; plannedLabel?: string | null;
  season?: { progress?: number; phaseWord?: string; labels?: { start?: string; next?: string; end?: string } } | null;
  priorities?: { id: string; title: string; status?: string; statusWord?: string; progress?: number }[];
  planning?: { bookingId?: string; when?: string; whenShort?: string } | null;
  prep?: Prep | null;
};
export type Prep = { feeling?: number | null; feelingWord?: string | null; easier?: string | null; inTheWay?: string | null; sharedAt?: string | null };
export type Outcome = 'kept' | 'mostly' | 'missed' | null;
export type Review = {
  locked?: boolean; week?: string; label?: string; booking?: { when?: string } | null;
  reflection?: { feeling?: number | null; feelingWord?: string | null; noticed?: string | null; sharedAt?: string | null } | null;
  commitments?: { id: string; text: string; outcome?: Outcome }[];
  session?: { pending?: boolean; with?: string; notes?: string | null; letterId?: string | null; agreed?: { id: string; text: string }[]; agreedWeek?: string; acceptedAt?: string | null;
    shape?: { weeks?: { week: string; feeling: number | null; word?: string | null }[]; trend?: string } | null } | null;
};

export type Message = {
  id: string; clientId: string; fromId: string; fromRole: Role; text: string; at: string; readAt: string | null; kind?: string;
  mediaUrl?: string | null; mediaKind?: string | null; reportId?: string | null;
  voice?: { url: string | null; durationSec: number | null; transcript?: string | null } | null;
};
export type Booking = {
  id: string; kind: 'inperson' | 'video' | 'group'; start: string; end: string; location?: string | null; title: string; purpose?: string | null;
  client?: PersonRef | null; joined?: boolean; cancellable?: boolean; refundable?: boolean; meetingUrl?: string | null; attendeeCount?: number; capacity?: number | null;
};
export type Slot = { start: string; end: string; kind: string; location?: string | null; open: boolean };
export type FormRequest = {
  id: string; name: string; intro?: string; submittedAt: string | null; answers: Record<string, unknown> | null;
  questions: { id: string; kind: 'text' | 'long' | 'scale' | 'yesno' | 'choice'; label: string; required?: boolean; options?: string[] }[];
};
export type Progress = {
  weight?: { latest: number | null; delta: number | null; series: { date: string; value: number }[] } | null;
  stats?: { kind: string; latest: number; delta: number | null }[];
  records?: { exercise: string; kg: number; gain: number; date: string; isNewThisWeek?: boolean }[];
};
export type Invoice = { id: string; number: string | null; status: string; displayStatus?: string; totalPence: number; outstandingPence: number; dueOn: string | null; issueOn: string | null; client?: PersonRef; payByCard?: boolean; daysOverdue?: number | null };
export type HealthDevices = { sharing: boolean; lastSampleAt: string | null; activityCount?: number };
