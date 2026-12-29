import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const hash = value => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export const newId = prefix => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const nowIso = () => new Date().toISOString();

/**
 * One SQLite file holds everything. Every row that belongs to a person carries
 * `user_id` (or `client_id`), so DELETE /api/me and the export can find all of
 * it by one key. `ON DELETE CASCADE` does the erasing; photos on disk are
 * removed by the caller.
 */
export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, apple_sub TEXT UNIQUE, email TEXT, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('client','coach')),
      coach_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      plan TEXT NOT NULL DEFAULT 'none', plan_since TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS membership_events (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, equipment TEXT NOT NULL, pattern TEXT NOT NULL,
      category TEXT NOT NULL, video_url TEXT, created_by TEXT REFERENCES users(id) ON DELETE SET NULL);
    CREATE TABLE IF NOT EXISTS workouts (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL, title TEXT NOT NULL, starts_at TEXT, location TEXT, notes TEXT NOT NULL DEFAULT '',
      published INTEGER NOT NULL DEFAULT 0, published_at TEXT, edited_at TEXT NOT NULL, edited_by TEXT NOT NULL,
      completed_at TEXT, completion_note TEXT, created_by TEXT NOT NULL, program_id TEXT);
    CREATE INDEX IF NOT EXISTS workouts_client_date ON workouts(client_id, date);
    CREATE TABLE IF NOT EXISTS workout_items (
      id TEXT PRIMARY KEY, workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, exercise_id TEXT NOT NULL REFERENCES exercises(id),
      sets INTEGER NOT NULL, reps TEXT NOT NULL, load TEXT NOT NULL, rpe TEXT, note TEXT);
    CREATE TABLE IF NOT EXISTS set_logs (
      item_id TEXT NOT NULL REFERENCES workout_items(id) ON DELETE CASCADE,
      number INTEGER NOT NULL, load TEXT NOT NULL, reps INTEGER NOT NULL, rpe REAL, at TEXT NOT NULL,
      PRIMARY KEY (item_id, number));
    CREATE TABLE IF NOT EXISTS programs (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', days_per_week INTEGER NOT NULL DEFAULT 3,
      weeks INTEGER NOT NULL DEFAULT 4, body TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS habits (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('check','count')), target REAL NOT NULL,
      unit TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'checkmark', health_kind TEXT,
      position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS habit_days (
      habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE, date TEXT NOT NULL,
      value REAL, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (habit_id, date));
    CREATE TABLE IF NOT EXISTS nutrition_targets (
      client_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      kcal REAL NOT NULL, protein REAL NOT NULL, carbs REAL NOT NULL, fat REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS nutrition_entries (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL, name TEXT NOT NULL, kcal REAL NOT NULL, protein REAL NOT NULL,
      carbs REAL NOT NULL, fat REAL NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS checkins (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      week TEXT NOT NULL, energy INTEGER NOT NULL, sleep INTEGER NOT NULL, pain TEXT NOT NULL,
      note TEXT NOT NULL, submitted_at TEXT NOT NULL, reviewed_at TEXT, reply TEXT,
      UNIQUE (client_id, week));
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_id TEXT REFERENCES users(id) ON DELETE SET NULL, from_role TEXT NOT NULL,
      text TEXT NOT NULL, workout_id TEXT, at TEXT NOT NULL, read_at TEXT);
    CREATE INDEX IF NOT EXISTS messages_client_at ON messages(client_id, at);
    CREATE TABLE IF NOT EXISTS availability (
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
      PRIMARY KEY (coach_id));
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('inperson','video','group')),
      start TEXT NOT NULL, end TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', title TEXT NOT NULL,
      capacity INTEGER, uses_credit INTEGER NOT NULL DEFAULT 0, cancelled_at TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bookings_start ON bookings(start);
    CREATE TABLE IF NOT EXISTS class_attendees (
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (booking_id, user_id));
    CREATE TABLE IF NOT EXISTS measurements (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
      kind TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (user_id, date, kind));
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL, bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS health_samples (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
      kind TEXT NOT NULL, date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, value REAL NOT NULL,
      received_at TEXT NOT NULL, PRIMARY KEY (user_id, id));
    CREATE INDEX IF NOT EXISTS health_user_kind_date ON health_samples(user_id, kind, date);
    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', metric TEXT NOT NULL DEFAULT 'distance',
      target REAL NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS challenge_members (
      challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, joined_at TEXT NOT NULL,
      PRIMARY KEY (challenge_id, user_id));
    CREATE TABLE IF NOT EXISTS health_activities (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
      type TEXT NOT NULL, date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, minutes REAL NOT NULL,
      kcal REAL, distance_km REAL, avg_hr REAL, source TEXT, received_at TEXT NOT NULL,
      PRIMARY KEY (user_id, id));
    CREATE INDEX IF NOT EXISTS activities_user_start ON health_activities(user_id, start);
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coach_id TEXT REFERENCES users(id) ON DELETE SET NULL, week TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '', wins TEXT NOT NULL DEFAULT '', focus TEXT NOT NULL DEFAULT '',
      published_at TEXT, read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS link_codes (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_tokens (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      env TEXT NOT NULL CHECK (env IN ('production','sandbox')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens(user_id);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS forms (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, intro TEXT NOT NULL DEFAULT '', questions TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS form_requests (
      id TEXT PRIMARY KEY, form_id TEXT REFERENCES forms(id) ON DELETE SET NULL,
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, intro TEXT NOT NULL DEFAULT '', questions TEXT NOT NULL,
      sent_at TEXT NOT NULL, answers TEXT, submitted_at TEXT, reviewed_at TEXT, autoflow_id TEXT);
    CREATE INDEX IF NOT EXISTS form_requests_client ON form_requests(client_id, sent_at);
    CREATE TABLE IF NOT EXISTS autoflows (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, trigger TEXT NOT NULL CHECK (trigger IN ('join','manual')),
      active INTEGER NOT NULL DEFAULT 1, steps TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS autoflow_runs (
      id TEXT PRIMARY KEY, autoflow_id TEXT NOT NULL REFERENCES autoflows(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      start_day TEXT NOT NULL, done TEXT NOT NULL DEFAULT '{}', stopped_at TEXT, created_at TEXT NOT NULL,
      UNIQUE (autoflow_id, client_id));
  `);
  // Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS.
  addColumn(db, 'users', 'health_share', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'users', 'health_share_at', 'TEXT');
  addColumn(db, 'users', 'cal_feed_hash', 'TEXT');
  addColumn(db, 'sessions', 'kind', "TEXT NOT NULL DEFAULT 'app'");
  // A coach's second step at sign-in (second.mjs): when a session passed it, the authenticator, and half-finished sign-ins.
  addColumn(db, 'sessions', 'second_at', 'TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS second_factors (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret TEXT NOT NULL, last_step INTEGER NOT NULL DEFAULT 0, backup TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS second_tickets (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, secret TEXT, replacing INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coach_emails (
      email TEXT PRIMARY KEY, added_by TEXT REFERENCES users(id) ON DELETE SET NULL, added_at TEXT NOT NULL)`);
  // A full admin shares the main coach's work (auth.mjs worksAs); on an email, what they become when they sign in.
  addColumn(db, 'users', 'admin', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'coach_emails', 'admin', 'INTEGER NOT NULL DEFAULT 0');
  // Sign in with Apple refresh token, kept only so deleting the account can revoke it (Apple requires that).
  addColumn(db, 'users', 'apple_refresh', 'TEXT');
  // Android signs in with Google (or Apple on the web); see auth.mjs.
  addColumn(db, 'users', 'google_sub', 'TEXT');
  addColumn(db, 'users', 'apple_refresh_client', 'TEXT'); // the Services ID when Apple sign-in came from the web flow
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub)');
  // Which push service a device token belongs to.
  addColumn(db, 'push_tokens', 'platform', "TEXT NOT NULL DEFAULT 'ios'");
  db.exec(`CREATE TABLE IF NOT EXISTS auth_handoffs (
    hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL, created_at TEXT NOT NULL)`);
  // Plans a coach has repriced or changed, and every price change (business numbers use the price of the day).
  db.exec(`CREATE TABLE IF NOT EXISTS plan_settings (
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan TEXT NOT NULL,
      name TEXT NOT NULL, detail TEXT NOT NULL, pitch TEXT NOT NULL, monthly_pence INTEGER NOT NULL,
      annual_pence INTEGER NOT NULL, credits INTEGER NOT NULL, featured INTEGER NOT NULL DEFAULT 0,
      features TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (coach_id, plan));
    CREATE TABLE IF NOT EXISTS plan_price_events (
      id INTEGER PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan TEXT NOT NULL,
      monthly_pence INTEGER NOT NULL, annual_pence INTEGER NOT NULL, at TEXT NOT NULL)`);
  // A new client's answers from the app's first-run questions. Everyone who
  // was already here counts as onboarded, so only new sign-ups see the flow.
  if (addColumn(db, 'users', 'onboarded_at', 'TEXT')) db.exec('UPDATE users SET onboarded_at = created_at');
  addColumn(db, 'users', 'profile', 'TEXT');
  atelierSchema(db);
  parSchema(db);
  foundationSchema(db);
  stripeSchema(db);
  if (path !== ':memory:') { backupBeforeMigration(db, path); backupBeforeMigration(db, path, OWN_PLANS); }
  ownPlansSchema(db);
  migrateAtelier(db);
  return db;
}

/**
 * The Atelier redesign (docs/design/atelier-spec.md, "Server and data
 * changes"): goals, rest days, media, letters on reports, and the habit,
 * check-in, message, workout and booking columns. Everything is additive.
 */
function atelierSchema(db) {
  // Weekly reports used to be one per client and week; milestone letters can share a week, so
  // the table loses that constraint and a partial index keeps it for weekly letters only.
  const reportsSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='reports'").get()?.sql ?? '';
  if (/UNIQUE\s*\(client_id,\s*week\)/.test(reportsSql)) {
    tx(db, () => {
      db.exec(`CREATE TABLE reports_new (
        id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        coach_id TEXT REFERENCES users(id) ON DELETE SET NULL, week TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '', wins TEXT NOT NULL DEFAULT '', focus TEXT NOT NULL DEFAULT '',
        published_at TEXT, read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO reports_new (id, client_id, coach_id, week, summary, wins, focus, published_at, read_at, created_at, updated_at)
          SELECT id, client_id, coach_id, week, summary, wins, focus, published_at, read_at, created_at, updated_at FROM reports;
        DROP TABLE reports;
        ALTER TABLE reports_new RENAME TO reports;`);
    });
  }
  db.exec(`CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, metric TEXT NOT NULL CHECK (metric IN ('weight','waist','measurement','record','habit','custom')),
      exercise_id TEXT, measure_key TEXT, habit_id TEXT, unit TEXT NOT NULL DEFAULT '',
      baseline REAL, target REAL, current_value REAL, start_date TEXT, target_date TEXT, why TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','reached','paused')),
      chapter_name TEXT, suggestion TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS goals_client ON goals(client_id, status);
    CREATE TABLE IF NOT EXISTS rest_days (
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
      reason TEXT, granted_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (client_id, date));
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('audio','video','image')), mime TEXT NOT NULL, ext TEXT NOT NULL,
      bytes INTEGER NOT NULL, duration_sec REAL, purpose TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS media_owner ON media(owner_id);
    CREATE INDEX IF NOT EXISTS media_client ON media(client_id);`);
  // Per-client coaching settings, the client's own preferences, and (for a coach) their settings as JSON.
  addColumn(db, 'users', 'day_minimum', 'INTEGER');
  addColumn(db, 'users', 'letter_rhythm', 'TEXT');
  addColumn(db, 'users', 'coach_line', 'TEXT');
  addColumn(db, 'users', 'coach_line_at', 'TEXT');
  addColumn(db, 'users', 'notifications_on', 'INTEGER NOT NULL DEFAULT 1');
  addColumn(db, 'users', 'evening_reminder', 'TEXT');
  addColumn(db, 'users', 'coach_settings', 'TEXT');
  addColumn(db, 'habits', 'icon_key', 'TEXT');
  addColumn(db, 'habits', 'step', 'REAL');
  addColumn(db, 'habits', 'introduced_at', 'TEXT');
  for (const [col, ddl] of [['kind', "TEXT NOT NULL DEFAULT 'weekly'"], ['headline', 'TEXT'], ['keep', 'TEXT'], ['adjust', 'TEXT'], ['question', 'TEXT'],
    ['answer', 'TEXT'], ['answered_at', 'TEXT'], ['media_id', 'TEXT'], ['media_kind', 'TEXT'], ['duration_sec', 'REAL'], ['goal_id', 'TEXT'],
    ['deliver_at', 'TEXT'], ['delivered_at', 'TEXT'], ['focus_override', 'TEXT'], ['milestone_key', 'TEXT']]) addColumn(db, 'reports', col, ddl);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS reports_weekly ON reports(client_id, week) WHERE kind='weekly'");
  addColumn(db, 'checkins', 'stress', 'INTEGER');
  addColumn(db, 'checkins', 'win', 'TEXT');
  addColumn(db, 'checkins', 'struggle', 'TEXT');
  addColumn(db, 'checkins', 'photo_ids', 'TEXT');
  addColumn(db, 'messages', 'kind', "TEXT NOT NULL DEFAULT 'text'");
  addColumn(db, 'messages', 'report_id', 'TEXT');
  addColumn(db, 'messages', 'exercise_id', 'TEXT');
  addColumn(db, 'messages', 'media_id', 'TEXT');
  addColumn(db, 'workouts', 'feel', 'INTEGER');
  addColumn(db, 'bookings', 'meeting_url', 'TEXT');
}

/**
 * Plan. Act. Review. (docs/design/plan-act-review.md, "Data model"): booking
 * purpose, priorities, the season aim on goals, planning preps, reflections on
 * check-ins (and their unshared drafts), weekly commitments and item tempo.
 * Everything is additive and safe to run on every start.
 */
function parSchema(db) {
  addColumn(db, 'bookings', 'purpose', 'TEXT');
  // A group class anyone may join, free members included (server/features/news.mjs).
  addColumn(db, 'bookings', 'free', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'goals', 'aim', 'TEXT');
  addColumn(db, 'goals', 'planned_on', 'TEXT');
  addColumn(db, 'checkins', 'feeling', 'INTEGER');
  addColumn(db, 'checkins', 'noticed', 'TEXT');
  addColumn(db, 'workout_items', 'tempo', 'TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS priorities (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2), title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('notyet','settling','building','strong')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS priorities_client ON priorities(client_id, position);
    CREATE TABLE IF NOT EXISTS preps (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      feeling INTEGER CHECK (feeling IS NULL OR feeling BETWEEN 0 AND 100),
      easier TEXT NOT NULL DEFAULT '', in_the_way TEXT NOT NULL DEFAULT '',
      shared_at TEXT, seen_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS preps_client ON preps(client_id, created_at);
    CREATE TABLE IF NOT EXISTS commitments (
      id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      week TEXT NOT NULL, position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2), text TEXT NOT NULL,
      outcome TEXT CHECK (outcome IS NULL OR outcome IN ('kept','mostly','missed')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
      accepted_at TEXT, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS commitments_client_week ON commitments(client_id, week);
    CREATE TABLE IF NOT EXISTS reflection_drafts (
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, week TEXT NOT NULL,
      feeling INTEGER CHECK (feeling IS NULL OR feeling BETWEEN 1 AND 5), noticed TEXT,
      updated_at TEXT NOT NULL, PRIMARY KEY (client_id, week));`);
}

/**
 * Stripe (docs/design/stripe.md). A client's Stripe customer, their
 * subscriptions as Stripe last told us (the webhook is the writer), the Prices
 * made for each coach's plan at each amount, and the webhook events already
 * handled (a replay is ignored). users.plan stays the one source the rest of
 * the server reads.
 */
function stripeSchema(db) {
  addColumn(db, 'users', 'stripe_customer_id', 'TEXT');
  // The Per session plan (docs/design/stripe.md, "Per-session plan"): its price and weekly cap, the price history, and each
  // subscription's item and quantity (sessions billed for the coming month).
  addColumn(db, 'plan_settings', 'session_pence', 'INTEGER');
  addColumn(db, 'plan_settings', 'max_per_week', 'INTEGER');
  addColumn(db, 'plan_settings', 'listed', 'INTEGER NOT NULL DEFAULT 1');
  addColumn(db, 'plan_price_events', 'session_pence', 'INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS stripe_subscriptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coach_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      plan TEXT NOT NULL, interval TEXT NOT NULL CHECK (interval IN ('month','year')), price_id TEXT,
      status TEXT NOT NULL, current_period_end TEXT, cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS stripe_subscriptions_user ON stripe_subscriptions(user_id, updated_at);
    CREATE TABLE IF NOT EXISTS stripe_prices (
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan TEXT NOT NULL,
      interval TEXT NOT NULL CHECK (interval IN ('month','year')), amount_pence INTEGER NOT NULL,
      price_id TEXT NOT NULL UNIQUE, product_id TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (coach_id, plan, interval, amount_pence));
    CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS session_plans (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      days TEXT NOT NULL, started_on TEXT NOT NULL, session_pence INTEGER, subscription_id TEXT,
      pending_days TEXT, pending_from TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_switches (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      from_subscription TEXT NOT NULL, to_plan TEXT NOT NULL, interval TEXT NOT NULL, days TEXT,
      payment_method TEXT NOT NULL, starts_on TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS users_stripe_customer ON users(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;`);
  addColumn(db, 'stripe_subscriptions', 'item_id', 'TEXT');
  addColumn(db, 'stripe_subscriptions', 'quantity', 'INTEGER');
  addColumn(db, 'plan_switches', 'price_id', 'TEXT');           // the price they agreed to when they chose: what the 1st charges
  addColumn(db, 'plan_switches', 'pence', 'INTEGER');
  addColumn(db, 'users', 'stripe_checkout_id', 'TEXT');         // the payment page for a plan that is still open, so there is never a second
}

/**
 * Plans, prices and session types that belong to the coach (LOCK-IN stage): any
 * number of plans, any frequency, their own kinds of session. Columns are
 * added; the two Stripe tables whose CHECK allowed only month and year are
 * rebuilt without it (prices.mjs decides what a frequency is). Safe to run again.
 */
function ownPlansSchema(db) {
  addColumn(db, 'plan_settings', 'position', 'INTEGER');        // NULL: where the first list has it
  addColumn(db, 'plan_settings', 'prices', 'TEXT');             // JSON list (prices.mjs); NULL: monthly_pence and annual_pence
  addColumn(db, 'plan_settings', 'credits_per', 'TEXT');        // week, month (NULL) or plan
  addColumn(db, 'plan_settings', 'credit_types', 'TEXT');       // JSON list of session type ids; NULL: any 1:1
  addColumn(db, 'plan_settings', 'lines', 'TEXT');              // JSON list, the coach's own words
  addColumn(db, 'plan_settings', 'deleted_at', 'TEXT');         // a deleted plan keeps its row: its id is never used again, its name stays in history
  addColumn(db, 'plan_price_events', 'prices', 'TEXT');
  dropIntervalCheck(db, 'stripe_subscriptions');
  dropIntervalCheck(db, 'stripe_prices');
  addColumn(db, 'stripe_prices', 'product_name', 'TEXT');       // what Stripe calls the plan on its pages and receipts
  db.exec(`CREATE TABLE IF NOT EXISTS plan_terms (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL, every TEXT NOT NULL, pence INTEGER,
      starts_on TEXT NOT NULL, ends_on TEXT, lasts TEXT, ref TEXT, warned_at TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS plan_terms_user ON plan_terms(user_id, starts_on);
    CREATE INDEX IF NOT EXISTS plan_terms_ref ON plan_terms(ref) WHERE ref IS NOT NULL;
    CREATE TABLE IF NOT EXISTS session_types (
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
      name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('inperson','video','group')), minutes INTEGER NOT NULL,
      place TEXT NOT NULL DEFAULT '', price_pence INTEGER, description TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, deleted_at TEXT, updated_at TEXT NOT NULL,
      PRIMARY KEY (coach_id, id));`);
  addColumn(db, 'exercises', 'hidden_at', 'TEXT');              // taken out of the coach's library; what has it keeps it
  addColumn(db, 'bookings', 'type_id', 'TEXT');                 // NULL: from before types, the standard one of its kind
  addColumn(db, 'bookings', 'type_name', 'TEXT');               // what it was called when it was booked
  // A place in a group session that a plan's allowance paid for. It goes when they leave in time, or with the session.
  db.exec(`CREATE TABLE IF NOT EXISTS class_credits (
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (booking_id, user_id));
    CREATE INDEX IF NOT EXISTS class_credits_user ON class_credits(user_id);`);
  if (db.prepare('SELECT 1 FROM meta WHERE key=?').get(OWN_PLANS)) return;
  tx(db, () => {
    // What each card subscription pays, where our price row says it: the business numbers read it from here.
    db.prepare(`INSERT INTO plan_terms (user_id, plan, every, pence, starts_on, ref, created_at)
      SELECT s.user_id, s.plan, s.interval, p.amount_pence, substr(s.created_at,1,10), s.id, s.created_at
      FROM stripe_subscriptions s JOIN stripe_prices p ON p.price_id=s.price_id WHERE s.plan NOT IN ('none','session')`).run();
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(OWN_PLANS, nowIso());
  });
}
const OWN_PLANS = 'own_plans_v1';

/**
 * Rebuild `table` without its `CHECK (interval IN (…))` (SQLite cannot alter one), in one transaction: every column and row is
 * copied, the indexes are made again, and the count and foreign keys are checked before it commits. Does nothing the second time.
 */
export function dropIntervalCheck(db, table) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)?.sql, CHECK = /\s*CHECK\s*\(\s*interval\s+IN\s*\([^)]*\)\s*\)/i;
  if (!sql || !CHECK.test(sql)) return false;
  const others = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name<>? AND sql LIKE ?").all(table, `%REFERENCES ${table}(%`);
  if (others.length) throw new Error(`${others[0].name} points at ${table}: it can't be rebuilt in place`);
  const indexes = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").all(table).map(r => r.sql);
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name).join(', ');
  const count = name => db.prepare(`SELECT COUNT(*) n FROM ${name}`).get().n;
  tx(db, () => {
    const before = count(table);
    db.exec(sql.replace(CHECK, '').replace(new RegExp(`^CREATE TABLE\\s+"?${table}"?`, 'i'), `CREATE TABLE ${table}_new`));
    db.exec(`INSERT INTO ${table}_new (${cols}) SELECT ${cols} FROM ${table}`);
    if (count(`${table}_new`) !== before) throw new Error(`${table}: rows went missing in the copy`);
    db.exec(`DROP TABLE ${table}; ALTER TABLE ${table}_new RENAME TO ${table}`);
    for (const i of indexes) db.exec(i);
    if (db.prepare(`PRAGMA foreign_key_check(${table})`).all().length) throw new Error(`${table}: a row points at nothing after the copy`);
  });
  return true;
}

const MIGRATION = 'atelier_v1';

/** A copy of the database file before a one-time migration (its `meta` key) touches existing rows. */
function backupBeforeMigration(db, path, name = MIGRATION) {
  if (db.prepare('SELECT 1 FROM meta WHERE key=?').get(name)) return;
  if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) return;
  const file = `${path}.pre-${name}-${Date.now()}.bak`;
  db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
}

/** SF Symbol names the apps stored for habits before IconKey, mapped to the closed catalogue. */
export const SF_TO_ICON_KEY = {
  drop: 'water', 'drop.fill': 'water', 'waterbottle': 'water', 'waterbottle.fill': 'water',
  moon: 'sleep', 'moon.fill': 'sleep', 'bed.double': 'sleep', 'bed.double.fill': 'sleep', 'moon.zzz': 'sleep', 'moon.zzz.fill': 'sleep',
  'shoeprints.fill': 'steps', 'figure.walk': 'steps', 'figure.walk.circle': 'steps',
  'fork.knife': 'protein', 'fork.knife.circle': 'protein', 'takeoutbag.and.cup.and.straw': 'protein', 'carrot': 'protein', 'carrot.fill': 'protein',
  pills: 'supplement', 'pills.fill': 'supplement', 'pill': 'supplement', 'pill.fill': 'supplement', 'cross.vial': 'supplement',
  bolt: 'energy', 'bolt.fill': 'energy', 'bolt.heart': 'energy', 'flame': 'energy', 'flame.fill': 'energy',
  'figure.flexibility': 'mobility', 'figure.yoga': 'mobility', 'figure.cooldown': 'mobility',
  leaf: 'mindfulness', 'leaf.fill': 'mindfulness', 'brain.head.profile': 'mindfulness', 'wind': 'mindfulness',
  book: 'reading', 'book.fill': 'reading', 'book.closed': 'reading', 'text.book.closed': 'reading',
  sunrise: 'sunlight', 'sunrise.fill': 'sunlight', 'sun.max': 'sunlight', 'sun.max.fill': 'sunlight',
};
export const iconKeyFor = sf => SF_TO_ICON_KEY[sf] ?? 'custom';

const FIRST_SENTENCE = /^(.+?[.!?])(\s|$)/s;
export const firstSentence = text => {
  const t = (text ?? '').trim();
  if (!t) return '';
  const m = FIRST_SENTENCE.exec(t);
  return (m ? m[1] : t.split('\n')[0]).slice(0, 140);
};

/** Words for onboarding goal tags, used to title a draft goal. */
const GOAL_WORDS = { strength: 'Get stronger', muscle: 'Build muscle', fatloss: 'Fat loss', fitness: 'Get fitter', performance: 'Perform at your sport', mobility: 'Move better', health: 'Better health' };
const GOAL_METRIC = { fatloss: ['weight', 'kg'], muscle: ['weight', 'kg'] };

/**
 * One-time data changes for the redesign (runs when meta key atelier_v1 is
 * absent, after a backup of the file): habit IconKeys from the old SF names,
 * letter fields from old reports (headline = first sentence of summary,
 * keep = wins, adjust = focus; the old fields stay), and a draft goal for
 * every client without one, from their onboarding goals and intake answer.
 * The day rule needs no stored recompute: it is worked out on every read.
 */
export function migrateAtelier(db) {
  if (db.prepare('SELECT 1 FROM meta WHERE key=?').get(MIGRATION)) return false;
  tx(db, () => {
    for (const h of db.prepare('SELECT id, icon FROM habits WHERE icon_key IS NULL').all()) {
      db.prepare('UPDATE habits SET icon_key=? WHERE id=?').run(iconKeyFor(h.icon), h.id);
    }
    db.prepare('UPDATE habits SET introduced_at=created_at WHERE introduced_at IS NULL').run();
    for (const r of db.prepare('SELECT * FROM reports WHERE headline IS NULL').all()) {
      db.prepare('UPDATE reports SET headline=?, keep=?, adjust=?, deliver_at=COALESCE(deliver_at, published_at), delivered_at=COALESCE(delivered_at, published_at) WHERE id=?')
        .run(firstSentence(r.summary), r.wins, r.focus, r.id);
    }
    for (const c of db.prepare("SELECT * FROM users WHERE role='client' AND id NOT IN (SELECT client_id FROM goals)").all()) {
      createDraftGoal(db, c);
    }
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(MIGRATION, nowIso());
  });
  return true;
}

/**
 * A draft goal for JK to set, from the onboarding goal tags and the intake
 * form's free-text goal. Returns the new goal's id, or null when there is
 * nothing to suggest from.
 */
export function createDraftGoal(db, client) {
  let tags = [];
  try { tags = JSON.parse(client.profile ?? 'null')?.goals ?? []; } catch { /* no profile */ }
  let intake = null;
  for (const r of db.prepare("SELECT answers FROM form_requests WHERE client_id=? AND name='Intake' AND answers IS NOT NULL ORDER BY submitted_at DESC").all(client.id)) {
    try { intake = JSON.parse(r.answers).goal ?? null; } catch { /* ignore */ }
    if (intake) break;
  }
  if (!tags.length && !intake) return null;
  const suggestion = tags.length ? tags.map(t => GOAL_WORDS[t] ?? t).join(', ') : null;
  const title = (typeof intake === 'string' && intake.trim() ? intake.trim() : GOAL_WORDS[tags[0]] ?? 'Your goal').slice(0, 120);
  const [metric, unit] = GOAL_METRIC[tags[0]] ?? ['custom', ''];
  const latestWeight = metric === 'weight' ? db.prepare("SELECT value FROM measurements WHERE user_id=? AND kind='weight' ORDER BY date DESC LIMIT 1").get(client.id)?.value ?? null : null;
  const id = newId('g');
  const now = nowIso();
  db.prepare(`INSERT INTO goals (id, client_id, title, metric, unit, baseline, status, suggestion, why, created_at, updated_at)
    VALUES (?,?,?,?,?,?,'draft',?,?,?,?)`).run(id, client.id, title, metric, unit, latestWeight, suggestion ?? title, null, now, now);
  return id;
}

/** Add a column if it is missing (SQLite has no ADD COLUMN IF NOT EXISTS). Returns whether it added it. */
export function addColumn(db, table, column, ddl) {
  if (db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  return true;
}

/**
 * Run `fn` inside one transaction. node:sqlite has no helper for it. Nested
 * calls become savepoints, so a helper that needs atomicity can be used both
 * alone and inside a bigger write. Work queued with `afterCommit` runs once the
 * outermost transaction commits, and is dropped with a rolled-back level.
 */
let depth = 0;
const queues = []; // one list of after-commit functions per open level
export function tx(db, fn) {
  const name = `sp${depth}`;
  db.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
  queues[depth] = [];
  depth++;
  try {
    const out = fn();
    depth--;
    db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
    const done = queues[depth];
    queues[depth] = null;
    if (depth > 0) queues[depth - 1].push(...done);
    else for (const f of done) runSafely(f);
    return out;
  } catch (error) {
    depth--;
    queues[depth] = null;
    db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
    throw error;
  }
}

function runSafely(f) {
  try { f(); } catch (e) { console.error('After-commit work failed', e); }
}

/**
 * Do `fn` once the current transaction has committed (pushes, live-stream
 * writes): inside `tx` it is queued, and a rollback drops it; outside any
 * transaction it runs on the next turn of the event loop.
 */
export function afterCommit(fn) {
  if (depth === 0) setImmediate(() => runSafely(fn));
  else queues[depth - 1].push(fn);
}

/** Is a transaction open right now? */
export const inTx = () => depth > 0;

/**
 * Desk v2 foundation tables (docs/design/desk-v2.md 3.2-3.5, 3.13): the event
 * bus, coach notifications, tags, segments, coach preferences, outreach flags,
 * deferred messages and AI call metadata. Feature tables are made by each
 * feature's own `schema` (server/features.mjs), never here.
 */
function foundationSchema(db) {
  addColumn(db, 'messages', 'updated_at', 'TEXT');   // NULL is read as `at`
  addColumn(db, 'messages', 'via', 'TEXT');          // who or what sent it: desk, app, automation, autoflow, ... (3.5)
  db.exec(`CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      coach_id TEXT REFERENCES users(id) ON DELETE CASCADE, client_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}',
      is_demo INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_coach_seq ON events(coach_id, seq);
    CREATE INDEX IF NOT EXISTS events_client_seq ON events(client_id, seq);
    CREATE INDEX IF NOT EXISTS events_at ON events(at);
    CREATE TABLE IF NOT EXISTS event_cursors (handler TEXT PRIMARY KEY, seq INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS event_failures (
      seq INTEGER NOT NULL, handler TEXT NOT NULL, error TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (seq, handler));
    CREATE TABLE IF NOT EXISTS coach_notifications (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      path TEXT, icon TEXT, tone TEXT NOT NULL DEFAULT 'data', dedupe TEXT,
      push_after TEXT, pushed_at TEXT, read_at TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS coach_notifications_coach ON coach_notifications(coach_id, created_at);
    CREATE INDEX IF NOT EXISTS coach_notifications_push ON coach_notifications(push_after) WHERE pushed_at IS NULL AND push_after IS NOT NULL;
    CREATE INDEX IF NOT EXISTS coach_notifications_dedupe ON coach_notifications(coach_id, dedupe, created_at);
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'chart-1' CHECK (color IN ('chart-1','chart-2','chart-3','chart-4','chart-5','chart-6')),
      created_at TEXT NOT NULL, UNIQUE (coach_id, name));
    CREATE TABLE IF NOT EXISTS client_tags (
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL, added_by TEXT NOT NULL DEFAULT 'coach', PRIMARY KEY (client_id, tag_id));
    CREATE INDEX IF NOT EXISTS client_tags_tag ON client_tags(tag_id);
    CREATE TABLE IF NOT EXISTS segments (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rules TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS coach_prefs (
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (coach_id, key));
    CREATE TABLE IF NOT EXISTS client_outreach (
      client_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      paused INTEGER NOT NULL DEFAULT 0, no_broadcasts INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deferred_messages (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text', media_id TEXT, via TEXT NOT NULL,
      send_at TEXT NOT NULL, reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','sending','sent','dropped')),
      message_id TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS deferred_messages_due ON deferred_messages(status, send_at);
    CREATE TABLE IF NOT EXISTS ai_calls (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, ok INTEGER NOT NULL, error TEXT,
      input_tokens INTEGER, output_tokens INTEGER, audio_seconds REAL, ms INTEGER, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ai_calls_coach_at ON ai_calls(coach_id, at);
    CREATE TABLE IF NOT EXISTS ai_settings (
      coach_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      review_mode TEXT NOT NULL DEFAULT 'ask' CHECK (review_mode IN ('off','ask','always')),
      transcribe INTEGER NOT NULL DEFAULT 1, analyse INTEGER NOT NULL DEFAULT 1, drafts INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL);`);
}

const PREF_KEY = /^[a-zA-Z0-9.-]{1,64}$/;

/** A coach preference (coach_prefs, JSON values). Returns `fallback` when unset; a stored null stays null. */
export function coachPref(db, coachId, key, fallback = undefined) {
  const row = db.prepare('SELECT value FROM coach_prefs WHERE coach_id=? AND key=?').get(coachId, key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

/** Save a coach preference. Keys are `^[a-z0-9.-]{1,64}$`. */
export function setCoachPref(db, coachId, key, value) {
  if (!PREF_KEY.test(key)) throw new Error(`Bad preference key ${key}`);
  db.prepare(`INSERT INTO coach_prefs (coach_id, key, value, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(coach_id, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`).run(coachId, key, JSON.stringify(value ?? null), nowIso());
}
