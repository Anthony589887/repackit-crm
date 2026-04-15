import { createClient, type Client, type InValue, type Row } from '@libsql/client';
import { assignIcp, type Icp } from './icp';

export interface Lead {
  id: number;
  channel_id: string;
  channel_name: string;
  custom_url: string | null;
  channel_url: string;
  subscribers: number;
  total_views: number;
  video_count: number;
  country: string | null;
  niche: string;
  sub_niche: string | null;
  source_query: string | null;
  icp: Icp | null;
  email: string | null;
  email_source: string | null;
  instagram_handle: string | null;
  instagram_url: string | null;
  instagram_source: string | null;
  linkedin_url: string | null;
  all_links: string | null;
  status: string;
  notes: string | null;
  contacted_at: string | null;
  responded_at: string | null;
  scraped_at: string;
  about_page_fetched: number;
  enriched_at: string | null;
  description_preview: string | null;
  website_url: string | null;
  ig_bio_fetched: number;
  website_fetched: number;
  created_at?: string;
  updated_at?: string;
}

type DbSingleton = Client;

declare global {
  // eslint-disable-next-line no-var
  var __leadsDb: DbSingleton | undefined;
  // eslint-disable-next-line no-var
  var __leadsDbInitPromise: Promise<void> | undefined;
}

function makeClient(): DbSingleton {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url) {
    throw new Error('TURSO_DATABASE_URL is not set');
  }
  return createClient({ url, authToken });
}

// Lazy proxy — defers client creation until first use, so env vars loaded
// after module import (e.g. by scripts/scrape.ts loadEnv IIFE) still apply.
function getDb(): DbSingleton {
  if (!globalThis.__leadsDb) {
    globalThis.__leadsDb = makeClient();
  }
  return globalThis.__leadsDb;
}

export const db: DbSingleton = new Proxy({} as DbSingleton, {
  get(_target, prop) {
    const real = getDb() as unknown as Record<string | symbol, unknown>;
    const value = real[prop];
    return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(real) : value;
  },
});

export async function initDb(): Promise<void> {
  if (globalThis.__leadsDbInitPromise) {
    await globalThis.__leadsDbInitPromise;
    return;
  }
  globalThis.__leadsDbInitPromise = (async () => {
    await db.batch(
      [
        `CREATE TABLE IF NOT EXISTS leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          channel_id TEXT UNIQUE NOT NULL,
          channel_name TEXT NOT NULL,
          custom_url TEXT,
          channel_url TEXT NOT NULL,
          subscribers INTEGER NOT NULL DEFAULT 0,
          total_views INTEGER NOT NULL DEFAULT 0,
          video_count INTEGER NOT NULL DEFAULT 0,
          country TEXT,
          niche TEXT NOT NULL,
          sub_niche TEXT,
          source_query TEXT,
          email TEXT,
          email_source TEXT,
          instagram_handle TEXT,
          instagram_url TEXT,
          instagram_source TEXT,
          linkedin_url TEXT,
          all_links TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          notes TEXT,
          contacted_at TEXT,
          responded_at TEXT,
          scraped_at TEXT NOT NULL,
          about_page_fetched INTEGER NOT NULL DEFAULT 0,
          enriched_at TEXT,
          description_preview TEXT,
          icp TEXT,
          website_url TEXT,
          ig_bio_fetched INTEGER NOT NULL DEFAULT 0,
          website_fetched INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`,
        `CREATE INDEX IF NOT EXISTS idx_leads_niche ON leads(niche)`,
        `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status)`,
        `CREATE INDEX IF NOT EXISTS idx_leads_niche_status ON leads(niche, status)`,
      ],
      'write',
    );
    // Idempotent ALTERs for pre-existing tables (ignore "duplicate column" errors)
    const alters = [
      'ALTER TABLE leads ADD COLUMN website_url TEXT',
      'ALTER TABLE leads ADD COLUMN ig_bio_fetched INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE leads ADD COLUMN website_fetched INTEGER NOT NULL DEFAULT 0',
    ];
    for (const sql of alters) {
      try {
        await db.execute(sql);
      } catch {
        // column already exists
      }
    }
  })();
  await globalThis.__leadsDbInitPromise;
}

function rowToLead(row: Row): Lead {
  return {
    id: Number(row.id),
    channel_id: String(row.channel_id),
    channel_name: String(row.channel_name),
    custom_url: row.custom_url === null ? null : String(row.custom_url),
    channel_url: String(row.channel_url),
    subscribers: Number(row.subscribers ?? 0),
    total_views: Number(row.total_views ?? 0),
    video_count: Number(row.video_count ?? 0),
    country: row.country === null ? null : String(row.country),
    niche: String(row.niche),
    sub_niche: row.sub_niche === null ? null : String(row.sub_niche),
    source_query: row.source_query === null ? null : String(row.source_query),
    email: row.email === null ? null : String(row.email),
    email_source: row.email_source === null ? null : String(row.email_source),
    instagram_handle:
      row.instagram_handle === null ? null : String(row.instagram_handle),
    instagram_url: row.instagram_url === null ? null : String(row.instagram_url),
    instagram_source:
      row.instagram_source === null ? null : String(row.instagram_source),
    linkedin_url: row.linkedin_url === null ? null : String(row.linkedin_url),
    all_links: row.all_links === null ? null : String(row.all_links),
    status: String(row.status),
    notes: row.notes === null ? null : String(row.notes),
    contacted_at: row.contacted_at === null ? null : String(row.contacted_at),
    responded_at: row.responded_at === null ? null : String(row.responded_at),
    scraped_at: String(row.scraped_at),
    about_page_fetched: Number(row.about_page_fetched ?? 0),
    enriched_at: row.enriched_at === null ? null : String(row.enriched_at),
    description_preview:
      row.description_preview === null ? null : String(row.description_preview),
    website_url:
      row.website_url === null || row.website_url === undefined
        ? null
        : String(row.website_url),
    ig_bio_fetched: Number(row.ig_bio_fetched ?? 0),
    website_fetched: Number(row.website_fetched ?? 0),
    icp:
      row.icp === null || row.icp === undefined
        ? null
        : (String(row.icp) as Icp),
    created_at: row.created_at === null ? undefined : String(row.created_at),
    updated_at: row.updated_at === null ? undefined : String(row.updated_at),
  };
}

export interface LeadFilters {
  niche?: string;
  status?: string;
  hasEmail?: boolean;
  hasInstagram?: boolean;
  icp?: Icp | 'unclassified';
}

export async function getLeads(filters: LeadFilters = {}): Promise<Lead[]> {
  await initDb();
  const clauses: string[] = [];
  const args: InValue[] = [];
  if (filters.niche) {
    clauses.push('niche = ?');
    args.push(filters.niche);
  }
  if (filters.status) {
    clauses.push('status = ?');
    args.push(filters.status);
  }
  if (filters.hasEmail) {
    clauses.push("email IS NOT NULL AND email != ''");
  }
  if (filters.hasInstagram) {
    clauses.push("instagram_handle IS NOT NULL AND instagram_handle != ''");
  }
  if (filters.icp === 'unclassified') {
    clauses.push('icp IS NULL');
  } else if (filters.icp) {
    clauses.push('icp = ?');
    args.push(filters.icp);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await db.execute({
    sql: `SELECT * FROM leads ${where} ORDER BY subscribers DESC`,
    args,
  });
  return result.rows.map(rowToLead);
}

export type UpsertLeadInput = Omit<Lead, 'id' | 'created_at' | 'updated_at'>;

export async function upsertLead(input: UpsertLeadInput): Promise<Lead> {
  await initDb();
  // Auto-assign ICP if not provided
  const icp =
    input.icp === undefined
      ? assignIcp(
          input.subscribers,
          input.niche,
          input.description_preview ?? '',
        )
      : input.icp;
  const args: InValue[] = [
    input.channel_id,
    input.channel_name,
    input.custom_url,
    input.channel_url,
    input.subscribers,
    input.total_views,
    input.video_count,
    input.country,
    input.niche,
    input.sub_niche,
    input.source_query,
    input.email,
    input.email_source,
    input.instagram_handle,
    input.instagram_url,
    input.instagram_source,
    input.linkedin_url,
    input.all_links,
    input.status,
    input.notes,
    input.contacted_at,
    input.responded_at,
    input.scraped_at,
    input.about_page_fetched,
    input.enriched_at,
    input.description_preview,
    icp,
    input.website_url ?? null,
    input.ig_bio_fetched ?? 0,
    input.website_fetched ?? 0,
  ];
  const sql = `
    INSERT INTO leads (
      channel_id, channel_name, custom_url, channel_url, subscribers,
      total_views, video_count, country, niche, sub_niche, source_query,
      email, email_source, instagram_handle, instagram_url, instagram_source,
      linkedin_url, all_links, status, notes, contacted_at, responded_at,
      scraped_at, about_page_fetched, enriched_at, description_preview, icp,
      website_url, ig_bio_fetched, website_fetched
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      channel_name = excluded.channel_name,
      custom_url = COALESCE(leads.custom_url, excluded.custom_url),
      channel_url = excluded.channel_url,
      subscribers = excluded.subscribers,
      total_views = excluded.total_views,
      video_count = excluded.video_count,
      country = COALESCE(leads.country, excluded.country),
      niche = COALESCE(leads.niche, excluded.niche),
      sub_niche = COALESCE(leads.sub_niche, excluded.sub_niche),
      source_query = COALESCE(leads.source_query, excluded.source_query),
      email = COALESCE(leads.email, excluded.email),
      email_source = COALESCE(leads.email_source, excluded.email_source),
      instagram_handle = COALESCE(leads.instagram_handle, excluded.instagram_handle),
      instagram_url = COALESCE(leads.instagram_url, excluded.instagram_url),
      instagram_source = COALESCE(leads.instagram_source, excluded.instagram_source),
      linkedin_url = COALESCE(leads.linkedin_url, excluded.linkedin_url),
      all_links = COALESCE(leads.all_links, excluded.all_links),
      description_preview = COALESCE(leads.description_preview, excluded.description_preview),
      icp = COALESCE(leads.icp, excluded.icp),
      website_url = COALESCE(leads.website_url, excluded.website_url),
      updated_at = datetime('now')
    RETURNING *
  `;
  const result = await db.execute({ sql, args });
  if (result.rows.length === 0) {
    throw new Error('upsertLead: no row returned');
  }
  return rowToLead(result.rows[0]);
}

export async function updateLeadStatus(
  id: number,
  status: string,
  notes?: string,
): Promise<void> {
  await initDb();
  const now = new Date().toISOString();
  if (notes !== undefined) {
    await db.execute({
      sql: `UPDATE leads
             SET status = ?,
                 notes = ?,
                 contacted_at = CASE WHEN ? = 'contacted' AND contacted_at IS NULL THEN ? ELSE contacted_at END,
                 responded_at = CASE WHEN ? = 'responded' AND responded_at IS NULL THEN ? ELSE responded_at END,
                 updated_at = datetime('now')
           WHERE id = ?`,
      args: [status, notes, status, now, status, now, id],
    });
  } else {
    await db.execute({
      sql: `UPDATE leads
             SET status = ?,
                 contacted_at = CASE WHEN ? = 'contacted' AND contacted_at IS NULL THEN ? ELSE contacted_at END,
                 responded_at = CASE WHEN ? = 'responded' AND responded_at IS NULL THEN ? ELSE responded_at END,
                 updated_at = datetime('now')
           WHERE id = ?`,
      args: [status, status, now, status, now, id],
    });
  }
}

export type LeadContactUpdates = Partial<
  Pick<
    Lead,
    | 'email'
    | 'email_source'
    | 'instagram_handle'
    | 'instagram_url'
    | 'instagram_source'
    | 'linkedin_url'
    | 'all_links'
    | 'about_page_fetched'
    | 'enriched_at'
    | 'website_url'
    | 'ig_bio_fetched'
    | 'website_fetched'
  >
>;

export async function updateLeadContacts(
  id: number,
  updates: LeadContactUpdates,
): Promise<void> {
  await initDb();
  const entries = Object.entries(updates).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const setParts: string[] = [];
  const args: InValue[] = [];
  for (const [k, v] of entries) {
    setParts.push(`${k} = ?`);
    args.push(v as InValue);
  }
  args.push(id);
  await db.execute({
    sql: `UPDATE leads SET ${setParts.join(', ')}, updated_at = datetime('now') WHERE id = ?`,
    args,
  });
}

export interface Stats {
  total: number;
  withEmail: number;
  withInstagram: number;
  byStatus: Record<string, number>;
  byNiche: Record<string, number>;
}

export async function getStats(): Promise<Stats> {
  await initDb();
  const totalRes = await db.execute('SELECT COUNT(*) as c FROM leads');
  const total = Number(totalRes.rows[0]?.c ?? 0);

  const withEmailRes = await db.execute(
    "SELECT COUNT(*) as c FROM leads WHERE email IS NOT NULL AND email != ''",
  );
  const withEmail = Number(withEmailRes.rows[0]?.c ?? 0);

  const withIgRes = await db.execute(
    "SELECT COUNT(*) as c FROM leads WHERE instagram_handle IS NOT NULL AND instagram_handle != ''",
  );
  const withInstagram = Number(withIgRes.rows[0]?.c ?? 0);

  const statusRes = await db.execute(
    'SELECT status, COUNT(*) as c FROM leads GROUP BY status',
  );
  const nicheRes = await db.execute(
    'SELECT niche, COUNT(*) as c FROM leads GROUP BY niche',
  );

  return {
    total,
    withEmail,
    withInstagram,
    byStatus: Object.fromEntries(
      statusRes.rows.map((r) => [String(r.status), Number(r.c)]),
    ),
    byNiche: Object.fromEntries(
      nicheRes.rows.map((r) => [String(r.niche), Number(r.c)]),
    ),
  };
}

export async function getUnenrichedLeads(limit: number): Promise<Lead[]> {
  await initDb();
  // Pick leads where at least one enrichment level is still pending AND
  // we don't already have an email (no point re-trying for an email we have).
  // Prioritize: (a) no email yet, (b) at least one level still un-fetched.
  const res = await db.execute({
    sql: `SELECT * FROM leads
           WHERE (email IS NULL OR email = '')
             AND (
               about_page_fetched = 0
               OR (instagram_handle IS NOT NULL AND instagram_handle != '' AND ig_bio_fetched = 0)
               OR (website_url IS NOT NULL AND website_url != '' AND website_fetched = 0)
             )
           ORDER BY subscribers DESC
           LIMIT ?`,
    args: [limit],
  });
  return res.rows.map(rowToLead);
}

export async function getEnrichmentStats(): Promise<{
  total: number;
  fully: number;
  partially: number;
  notStarted: number;
}> {
  await initDb();
  const total = Number(
    (await db.execute('SELECT COUNT(*) as c FROM leads')).rows[0].c,
  );
  const fully = Number(
    (
      await db.execute(
        `SELECT COUNT(*) as c FROM leads
           WHERE about_page_fetched = 1
             AND (instagram_handle IS NULL OR instagram_handle = '' OR ig_bio_fetched = 1)
             AND (website_url IS NULL OR website_url = '' OR website_fetched = 1)`,
      )
    ).rows[0].c,
  );
  const notStarted = Number(
    (
      await db.execute(
        'SELECT COUNT(*) as c FROM leads WHERE about_page_fetched = 0 AND ig_bio_fetched = 0 AND website_fetched = 0',
      )
    ).rows[0].c,
  );
  return {
    total,
    fully,
    partially: Math.max(0, total - fully - notStarted),
    notStarted,
  };
}

export async function getLeadById(id: number): Promise<Lead | null> {
  await initDb();
  const res = await db.execute({
    sql: 'SELECT * FROM leads WHERE id = ?',
    args: [id],
  });
  return res.rows[0] ? rowToLead(res.rows[0]) : null;
}

export async function deleteLeadById(id: number): Promise<void> {
  await initDb();
  await db.execute({ sql: 'DELETE FROM leads WHERE id = ?', args: [id] });
}

export async function updateLeadNotes(id: number, notes: string): Promise<void> {
  await initDb();
  await db.execute({
    sql: "UPDATE leads SET notes = ?, updated_at = datetime('now') WHERE id = ?",
    args: [notes, id],
  });
}

export async function getDistinctNiches(): Promise<string[]> {
  await initDb();
  const res = await db.execute('SELECT DISTINCT niche FROM leads ORDER BY niche');
  return res.rows.map((r) => String(r.niche));
}

export async function updateLeadIcp(id: number, icp: Icp | null): Promise<void> {
  await initDb();
  await db.execute({
    sql: "UPDATE leads SET icp = ?, updated_at = datetime('now') WHERE id = ?",
    args: [icp, id],
  });
}

export async function getRecentLeads(limit: number): Promise<Lead[]> {
  await initDb();
  const res = await db.execute({
    sql: 'SELECT * FROM leads ORDER BY created_at DESC LIMIT ?',
    args: [limit],
  });
  return res.rows.map(rowToLead);
}

export async function getRecentlyUpdatedLeads(limit: number): Promise<Lead[]> {
  await initDb();
  // Heuristic: leads whose status is not 'new' and whose updated_at > created_at
  const res = await db.execute({
    sql: `SELECT * FROM leads
           WHERE status != 'new'
           ORDER BY updated_at DESC
           LIMIT ?`,
    args: [limit],
  });
  return res.rows.map(rowToLead);
}

export interface IcpStats {
  total: number;
  withEmail: number;
  withInstagram: number;
  byStatus: Record<string, number>;
}

export async function getIcpStats(
  icp: Icp | 'unclassified' | 'all',
): Promise<IcpStats> {
  await initDb();
  let where = '';
  const args: InValue[] = [];
  if (icp === 'unclassified') {
    where = 'WHERE icp IS NULL';
  } else if (icp !== 'all') {
    where = 'WHERE icp = ?';
    args.push(icp);
  }
  const totalRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}`,
    args,
  });
  const emailRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}${where ? ' AND' : 'WHERE'} email IS NOT NULL AND email != ''`,
    args,
  });
  const igRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}${where ? ' AND' : 'WHERE'} instagram_handle IS NOT NULL AND instagram_handle != ''`,
    args,
  });
  const statusRes = await db.execute({
    sql: `SELECT status, COUNT(*) as c FROM leads ${where} GROUP BY status`,
    args,
  });
  return {
    total: Number(totalRes.rows[0]?.c ?? 0),
    withEmail: Number(emailRes.rows[0]?.c ?? 0),
    withInstagram: Number(igRes.rows[0]?.c ?? 0),
    byStatus: Object.fromEntries(
      statusRes.rows.map((r) => [String(r.status), Number(r.c)]),
    ),
  };
}

export async function reclassifyUnassigned(): Promise<{
  reclassified: number;
  stillNull: number;
}> {
  await initDb();
  const res = await db.execute(
    'SELECT id, subscribers, niche, description_preview FROM leads WHERE icp IS NULL',
  );
  let reclassified = 0;
  let stillNull = 0;
  for (const row of res.rows) {
    const subs = Number(row.subscribers ?? 0);
    const niche = String(row.niche ?? '');
    const desc =
      row.description_preview === null ? '' : String(row.description_preview);
    const icp = assignIcp(subs, niche, desc);
    if (icp) {
      reclassified++;
      await db.execute({
        sql: 'UPDATE leads SET icp = ? WHERE id = ?',
        args: [icp, Number(row.id)],
      });
    } else {
      stillNull++;
    }
  }
  return { reclassified, stillNull };
}
