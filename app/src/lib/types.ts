/** The parts of docs/API.md this app reads. Anything a server might leave out is optional. */
export type Role = 'client' | 'coach';
/** `price`, `endsOn`, `creditsPer` and `paidAhead` came with the coach's own prices: an answer saved before then has none of them. */
export type Membership = {
  plan: string; planName: string; since?: string | null; creditsLeft: number; creditsTotal: number; creditsPer?: string; creditsResetOn?: string | null;
  /** What this person agreed to pay, in the server's words. */
  price?: { every: string; pence: number | null; per: string; text: string; terms?: string | null; /** Paid to JK, not by card here. */ direct?: boolean } | null;
  renewsOn?: string | null; endsOn?: string | null;
  subscription?: { status: string; interval: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  /** Paid by the session: the days, what one costs, and what the 1st brings. */
  sessionPlan?: { days?: string[]; sessionPence?: number; nextMonth?: { month: string; sessions: number; pence: number }; pending?: { days: string[]; from: string } | null } | null;
  switch?: { plan: string; planName: string; from: string; priceText?: string | null } | null; paidAhead?: { plan: string; planName: string; startsOn: string; endsOn: string } | null;
};
export type Me = {
  id: string; name: string; email: string | null; role: Role; isDemo?: boolean;
  /** A trainer's own name. `name` is the one clients see, which for a full admin is the main trainer's. */
  personName?: string;
  membership: Membership | null;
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
  today?: { title?: string; progress?: number; restDay?: boolean; /** Has JK given them one? An answer saved before this was sent doesn't say. */ programme?: boolean; coachLine?: string | { text?: string } | null; habits?: WeekHabit[];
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
  planning?: { bookingId?: string; title?: string; when?: string; whenShort?: string; start?: string } | null;
  prep?: Prep | null;
};
export type Prep = { feeling?: number | null; feelingWord?: string | null; easier?: string | null; inTheWay?: string | null; sharedAt?: string | null };
export type Outcome = 'kept' | 'mostly' | 'missed' | null;
export type Review = {
  locked?: boolean; week?: string; label?: string; booking?: { title?: string; when?: string; start?: string } | null;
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
  id: string; kind: 'inperson' | 'video' | 'group'; typeId?: string; typeName?: string; start: string; end: string; location?: string | null; title: string; /** What the client knows it as: `title`, or what it is for. */ called?: string; purpose?: string | null;
  client?: PersonRef | null; joined?: boolean; cancellable?: boolean; refundable?: boolean; usesCredit?: boolean; meetingUrl?: string | null; attendeeCount?: number; capacity?: number | null;
};
/** The kinds of session JK runs, in JK's words (GET /api/session-types). */
export type SessionType = { id: string; name: string; kind: 'inperson' | 'video' | 'group'; minutes: number; place?: string | null; description?: string; kindLabel?: string; pricePence?: number | null; priceText?: string | null; active?: boolean };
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
/** GET /api/site: "About JK", the public page's words. An empty part isn't there; `onPhones` false is a price a phone may not show. */
export type About = {
  name: string; avatarUrl: string | null; headline: string; intro: string; about: string; where: string; instagram: string; qualifications: string[];
  services: { id: string; title: string; text: string; cost: { pence: number | null; per: string; text: string; onPhones: boolean } | null }[];
  quotes: { text: string; name: string }[]; photos: { url: string; alt: string }[]; questions: { q: string; a: string }[];
};
