/**
 * Operator commands, run inside the container:
 *   node server/admin.mjs users
 *   node server/admin.mjs make-coach <email>     (a signed-in account becomes a coach)
 *   node server/admin.mjs assign <client-email> <coach-email>
 *   node server/admin.mjs reset-2fa <coach-email>   (lost phone and backup codes: signs them out everywhere; they set it up again at the next sign-in)
 *   node server/admin.mjs test-clients add <coach-email> | remove   (made-up clients to rehearse with)
 *   node server/admin.mjs test-clients more <coach-email>   (programs, forms, autoflows for clients added before them)
 *   node server/admin.mjs coach-portrait <email-or-user-id> <file.jpg|png>   (JK's portrait, shown to his clients)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeMedia } from './media.mjs';
import { resetSecond } from './second.mjs';
import { coachSettings, saveCoachSettings } from './settings.mjs';
import { openStore } from './store.mjs';
import { allPlansFor, planName, plansFor } from './plans.mjs';
import { addTestClients, addTestExtras, removeTestClients } from './testclients.mjs';

const db = openStore(join(process.env.DATA_DIR ?? './data', 'jk.sqlite'));
const [cmd, a, b] = process.argv.slice(2);
const byEmail = email => {
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?) AND is_demo=0').get(email ?? '');
  if (!u) { console.error(`No account with email ${email}`); process.exit(1); }
  return u;
};

if (cmd === 'users') {
  for (const u of db.prepare('SELECT id, name, email, role, plan, is_demo, created_at FROM users ORDER BY created_at').all()) {
    console.log([u.id, u.role.padEnd(6), u.plan.padEnd(11), u.is_demo ? 'demo' : '    ', u.name, u.email ?? ''].join('  '));
  }
} else if (cmd === 'make-coach') {
  const u = byEmail(a);
  db.prepare("UPDATE users SET role='coach', coach_id=NULL WHERE id=?").run(u.id);
  // Real clients with no coach yet now belong to this one.
  const n = db.prepare("UPDATE users SET coach_id=? WHERE role='client' AND coach_id IS NULL AND is_demo=0").run(u.id).changes;
  console.log(`${u.name} is now a coach; ${n} unassigned client(s) moved to them.`);
} else if (cmd === 'assign') {
  const client = byEmail(a), coach = byEmail(b);
  if (coach.role !== 'coach') { console.error(`${b} is not a coach`); process.exit(1); }
  // Plans belong to one coach: moved onto a list without theirs, a client would be left with nothing.
  if (client.plan !== 'none' && !allPlansFor(db, coach.id).some(p => p.id === client.plan)) {
    console.error(`${client.name} is on ${planName(db, client.coach_id, client.plan)}, which ${coach.name} doesn't have, so they would be left on ${plansFor(db, coach.id).find(p => p.id === 'none').name}. Nothing was changed. In the studio, put them on a plan ${coach.name} has too (or on none), then run this again.`);
    process.exit(1);
  }
  db.prepare('UPDATE users SET coach_id=? WHERE id=?').run(coach.id, client.id);
  console.log(`${client.name} now belongs to ${coach.name}.`);
} else if (cmd === 'reset-2fa') {
  const u = byEmail(a);
  resetSecond(db, u.id);
  console.log(`${u.name} is signed out everywhere and sets up a new authenticator at the next sign-in. Make sure it is really them asking.`);
} else if (cmd === 'test-clients' && a === 'add') {
  const coach = byEmail(b);
  if (coach.role !== 'coach') { console.error(`${b} is not a coach`); process.exit(1); }
  for (const c of addTestClients(db, coach.id)) console.log(`${c.id}  ${c.name}`);
  console.log(`Added made-up clients for ${coach.name}. Remove with: test-clients remove`);
} else if (cmd === 'test-clients' && a === 'more') {
  const coach = byEmail(b);
  const r = addTestExtras(db, coach.id);
  console.log(`Added ${r.programs} programs, ${r.forms} forms and ${r.autoflows} autoflows for ${coach.name}'s made-up clients.`);
} else if (cmd === 'test-clients' && a === 'remove') {
  const r = removeTestClients(db);
  console.log(`Removed ${r.users} made-up clients, ${r.classes} of their bookings and classes, and ${r.library} programs, forms, autoflows and challenges made for them.`);
} else if (cmd === 'coach-portrait') {
  const coach = db.prepare("SELECT * FROM users WHERE (id=? OR lower(email)=lower(?)) AND role='coach'").get(a ?? '', a ?? '');
  if (!coach) { console.error(`No coach with id or email ${a}`); process.exit(1); }
  if (!b) { console.error('Give the image file'); process.exit(2); }
  const bytes = readFileSync(b);
  const m = storeMedia(db, { dataDir: process.env.DATA_DIR ?? './data' }, { ownerId: coach.id, bytes, mime: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg', purpose: 'avatar' });
  saveCoachSettings(db, coach.id, { ...coachSettings(db, coach.id), avatarMediaId: m.id });
  console.log(`${coach.name}'s portrait is now ${m.id} (${m.bytes} bytes).`);
} else {
  console.error('Usage: admin.mjs users | make-coach <email> | assign <client-email> <coach-email> | reset-2fa <coach-email> | test-clients add|more <coach-email> | test-clients remove | coach-portrait <email-or-user-id> <file>');
  process.exit(2);
}
