import fs from 'node:fs';

const env = fs.readFileSync('.env.local', 'utf8');
for (const line of env.split('\n')) {
  const [k, ...v] = line.split('=');
  if (k && v.length) process.env[k.trim()] = v.join('=').trim();
}

async function main() {
  const { initDb, db } = await import('../lib/db');
  await initDb();
  const r = await db.execute("SELECT name FROM sqlite_master WHERE type='table'");
  console.log('Tables on Turso:', r.rows.map((row) => row.name));
  const count = await db.execute('SELECT COUNT(*) as c FROM leads');
  console.log('Existing leads on Turso:', Number(count.rows[0]?.c ?? 0));
}

main().catch((e) => {
  console.error('Error:', e);
  process.exit(1);
});
