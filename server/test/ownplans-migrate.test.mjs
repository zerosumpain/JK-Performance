/** A database from before plans, prices and session types were the coach's own (three tables that only took monthly and yearly) opens, keeps every row, and opens again. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { credits } from '../bookings.mjs';
import { runFeatureSchemas } from '../features.mjs';
import { clientPrice } from '../planterms.mjs';
import { plansFor } from '../plans.mjs';
import { dropIntervalCheck, openStore } from '../store.mjs';

const OLD = `
  DROP TABLE stripe_subscriptions; DROP TABLE stripe_prices; DROP TABLE billing_schedules; DROP TABLE plan_terms; DROP TABLE session_types;
  DELETE FROM meta WHERE key='own_plans_v1';
  CREATE TABLE stripe_subscriptions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, coach_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    plan TEXT NOT NULL, interval TEXT NOT NULL CHECK (interval IN ('month','year')), price_id TEXT,
    status TEXT NOT NULL, current_period_end TEXT, cancel_at_period_end INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX stripe_subscriptions_user ON stripe_subscriptions(user_id, updated_at);
  ALTER TABLE stripe_subscriptions ADD COLUMN item_id TEXT; ALTER TABLE stripe_subscriptions ADD COLUMN quantity INTEGER;
  CREATE TABLE stripe_prices (
    coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan TEXT NOT NULL,
    interval TEXT NOT NULL CHECK (interval IN ('month','year')), amount_pence INTEGER NOT NULL,
    price_id TEXT NOT NULL UNIQUE, product_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (coach_id, plan, interval, amount_pence));
  CREATE TABLE billing_schedules (
    id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL, amount_pence INTEGER NOT NULL CHECK (amount_pence > 0), interval TEXT NOT NULL CHECK (interval IN ('week','fourWeeks','month')),
    next_on TEXT NOT NULL, ends_on TEXT, discount_id TEXT, discount_cycles INTEGER, discount_used INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')), paused_until TEXT, anchor_day INTEGER, created_at TEXT NOT NULL);
  CREATE INDEX billing_schedules_due ON billing_schedules(status, next_on);`;
const AT = '2026-05-01T09:00:00.000Z';

test('an older database: nothing lost, the old limits gone, the price each member joined on kept, twice over', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'jk-own-')), 'db.sqlite');
  let db = openStore(file);
  runFeatureSchemas(db);
  db.exec(OLD);
  db.prepare("INSERT INTO users (id, name, role, created_at) VALUES ('co', 'Coach', 'coach', ?)").run(AT);
  for (const [id, plan] of [['a', 'performance'], ['b', 'elite'], ['c', 'foundation']]) db.prepare("INSERT INTO users (id, name, role, coach_id, plan, plan_since, created_at) VALUES (?,?,'client','co',?,?,?)").run(id, id, plan, AT, AT);
  db.prepare("INSERT INTO plan_settings (coach_id, plan, name, detail, pitch, monthly_pence, annual_pence, credits, featured, features, updated_at) VALUES ('co','performance','Power','d','p',12000,0,3,1,'[\"programme\",\"sessions\"]',?)").run(AT);
  for (const [plan, every, pence, id, user] of [['performance', 'month', 8900, 'p1', 'a'], ['elite', 'year', 143000, 'p2', 'b']]) {
    db.prepare('INSERT INTO stripe_prices VALUES (?,?,?,?,?,?,?)').run('co', plan, every, pence, id, `prod_${plan}`, AT);
    db.prepare("INSERT INTO stripe_subscriptions (id, user_id, coach_id, plan, interval, price_id, status, current_period_end, created_at, updated_at, item_id, quantity) VALUES (?,?,'co',?,?,?,'active','2027-01-01T00:00:00.000Z',?,?,'si',1)").run(`sub_${user}`, user, plan, every, id, AT, AT);
  }
  db.prepare("INSERT INTO billing_schedules (id, coach_id, client_id, label, amount_pence, interval, next_on, anchor_day, created_at) VALUES ('bs', 'co', 'c', 'Monthly', 4000, 'fourWeeks', '2027-01-10', 10, ?)").run(AT);
  db.prepare("INSERT INTO bookings (id, title, coach_id, client_id, kind, start, end, location, uses_credit, created_at) VALUES ('bk','1:1','co','a','inperson','2026-05-04T09:00:00.000Z','2026-05-04T10:00:00.000Z','Studio 2',1,?)").run(AT);
  assert.throws(() => db.exec("UPDATE stripe_subscriptions SET interval='quarter'"), /CHECK/);
  const TABLES = ['stripe_subscriptions', 'stripe_prices', 'billing_schedules', 'users'], rows = () => TABLES.map(t => db.prepare(`SELECT * FROM ${t}`).all().map(r => ({ ...r })));
  const before = rows();
  for (const r of before[1]) r.product_name = null; // a column that is new, and empty
  db.close();

  const shape = () => JSON.stringify(db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all());
  let first;
  for (const time of [1, 2]) {
    db = openStore(file);
    runFeatureSchemas(db);
    assert.deepEqual(rows(), before, `opened ${time}: every row as it was`);
    first ??= shape();
    assert.equal(shape(), first, 'the second time changes nothing');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.deepEqual(db.prepare('SELECT user_id, plan, every, pence, starts_on, ref FROM plan_terms ORDER BY user_id').all().map(r => ({ ...r })), [
      { user_id: 'a', plan: 'performance', every: 'month', pence: 8900, starts_on: '2026-05-01', ref: 'sub_a' }, { user_id: 'b', plan: 'elite', every: 'year', pence: 143000, starts_on: '2026-05-01', ref: 'sub_b' }]);
    const user = id => db.prepare('SELECT * FROM users WHERE id=?').get(id), power = plansFor(db, 'co').find(p => p.id === 'performance');
    assert.deepEqual(['a', 'b', 'c'].map(id => clientPrice(db, user(id)).text), ['£89 a month', '£1,430 a year', '£59 a month'], 'the price they joined on, or the coach\'s own');
    assert.deepEqual([power.name, power.prices, power.credits, power.creditsPer, power.lines], ['Power', [{ every: 'month', pence: 12000 }], 3, 'month', []]);
    assert.deepEqual([credits(db, user('a'), '2026-05-20').creditsLeft, credits(db, user('a'), '2026-06-02').creditsLeft], [2, 3]);
    db.close();
  }
  assert.equal(readdirSync(join(file, '..')).filter(f => /own_plans_v1.*\.bak$/.test(f)).length, 1, 'one copy from before');
  db = openStore(file);
  for (const t of TABLES.slice(0, 3)) assert.equal(dropIntervalCheck(db, t), false);
  for (const every of ['week', 'quarter', 'halfYear']) db.prepare("UPDATE stripe_subscriptions SET interval=? WHERE id='sub_a'").run(every);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='billing_schedules_due'").get());
  db.exec("DELETE FROM users WHERE id='a'");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM stripe_subscriptions WHERE user_id='a'").get().n + db.prepare("SELECT COUNT(*) n FROM plan_terms WHERE user_id='a'").get().n, 0, 'deleting an account still takes its rows');
  db.close();
});

test('a table others point at is refused rather than rebuilt under them', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, interval TEXT CHECK (interval IN ('month'))); CREATE TABLE u (t_id TEXT REFERENCES t(id))");
  assert.throws(() => dropIntervalCheck(db, 't'), /points at/);
});
