import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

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
  created_at?: string;
  updated_at?: string;
}

const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'leads.db');

type DbSingleton = Database.Database;

declare global {
  // eslint-disable-next-line no-var
  var __leadsDb: DbSingleton | undefined;
}

function init(database: DbSingleton): DbSingleton {
  database.pragma('journal_mode = WAL');
  database.exec(`
    CREATE TABLE IF NOT EXISTS leads (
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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_leads_niche ON leads(niche);
    CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_niche_status ON leads(niche, status);
  `);
  return database;
}

export const db: DbSingleton =
  globalThis.__leadsDb ?? (globalThis.__leadsDb = init(new Database(DB_PATH)));

export interface LeadFilters {
  niche?: string;
  status?: string;
  hasEmail?: boolean;
  hasInstagram?: boolean;
}

export function getLeads(filters: LeadFilters = {}): Lead[] {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};
  if (filters.niche) {
    clauses.push('niche = @niche');
    params.niche = filters.niche;
  }
  if (filters.status) {
    clauses.push('status = @status');
    params.status = filters.status;
  }
  if (filters.hasEmail) {
    clauses.push("email IS NOT NULL AND email != ''");
  }
  if (filters.hasInstagram) {
    clauses.push("instagram_handle IS NOT NULL AND instagram_handle != ''");
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const stmt = db.prepare(`SELECT * FROM leads ${where} ORDER BY subscribers DESC`);
  return stmt.all(params) as Lead[];
}

export type UpsertLeadInput = Omit<Lead, 'id' | 'created_at' | 'updated_at'>;

const upsertStmt = () =>
  db.prepare(`
    INSERT INTO leads (
      channel_id, channel_name, custom_url, channel_url, subscribers,
      total_views, video_count, country, niche, sub_niche, source_query,
      email, email_source, instagram_handle, instagram_url, instagram_source,
      linkedin_url, all_links, status, notes, contacted_at, responded_at,
      scraped_at, about_page_fetched, enriched_at, description_preview
    ) VALUES (
      @channel_id, @channel_name, @custom_url, @channel_url, @subscribers,
      @total_views, @video_count, @country, @niche, @sub_niche, @source_query,
      @email, @email_source, @instagram_handle, @instagram_url, @instagram_source,
      @linkedin_url, @all_links, @status, @notes, @contacted_at, @responded_at,
      @scraped_at, @about_page_fetched, @enriched_at, @description_preview
    )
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
      updated_at = datetime('now')
    RETURNING *
  `);

export function upsertLead(input: UpsertLeadInput): Lead {
  const row = upsertStmt().get(input) as Lead;
  return row;
}

export function updateLeadStatus(id: number, status: string, notes?: string): void {
  const now = new Date().toISOString();
  if (notes !== undefined) {
    db.prepare(
      `UPDATE leads
         SET status = ?,
             notes = ?,
             contacted_at = CASE WHEN ? = 'contacted' AND contacted_at IS NULL THEN ? ELSE contacted_at END,
             responded_at = CASE WHEN ? = 'responded' AND responded_at IS NULL THEN ? ELSE responded_at END,
             updated_at = datetime('now')
       WHERE id = ?`,
    ).run(status, notes, status, now, status, now, id);
  } else {
    db.prepare(
      `UPDATE leads
         SET status = ?,
             contacted_at = CASE WHEN ? = 'contacted' AND contacted_at IS NULL THEN ? ELSE contacted_at END,
             responded_at = CASE WHEN ? = 'responded' AND responded_at IS NULL THEN ? ELSE responded_at END,
             updated_at = datetime('now')
       WHERE id = ?`,
    ).run(status, status, now, status, now, id);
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
  >
>;

export function updateLeadContacts(id: number, updates: LeadContactUpdates): void {
  const entries = Object.entries(updates).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  const setClause = entries.map(([k]) => `${k} = @${k}`).join(', ');
  const params: Record<string, unknown> = { id };
  for (const [k, v] of entries) params[k] = v;
  db.prepare(
    `UPDATE leads SET ${setClause}, updated_at = datetime('now') WHERE id = @id`,
  ).run(params);
}

export interface Stats {
  total: number;
  withEmail: number;
  withInstagram: number;
  byStatus: Record<string, number>;
  byNiche: Record<string, number>;
}

export function getStats(): Stats {
  const total = (db.prepare('SELECT COUNT(*) as c FROM leads').get() as { c: number }).c;
  const withEmail = (
    db.prepare("SELECT COUNT(*) as c FROM leads WHERE email IS NOT NULL AND email != ''").get() as {
      c: number;
    }
  ).c;
  const withInstagram = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM leads WHERE instagram_handle IS NOT NULL AND instagram_handle != ''",
      )
      .get() as { c: number }
  ).c;
  const statusRows = db
    .prepare('SELECT status, COUNT(*) as c FROM leads GROUP BY status')
    .all() as { status: string; c: number }[];
  const nicheRows = db
    .prepare('SELECT niche, COUNT(*) as c FROM leads GROUP BY niche')
    .all() as { niche: string; c: number }[];
  return {
    total,
    withEmail,
    withInstagram,
    byStatus: Object.fromEntries(statusRows.map((r) => [r.status, r.c])),
    byNiche: Object.fromEntries(nicheRows.map((r) => [r.niche, r.c])),
  };
}

export function getUnenrichedLeads(limit: number): Lead[] {
  return db
    .prepare('SELECT * FROM leads WHERE about_page_fetched = 0 ORDER BY subscribers DESC LIMIT ?')
    .all(limit) as Lead[];
}

export function getLeadById(id: number): Lead | null {
  return (db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as Lead | undefined) ?? null;
}

export function deleteLeadById(id: number): void {
  db.prepare('DELETE FROM leads WHERE id = ?').run(id);
}

export function updateLeadNotes(id: number, notes: string): void {
  db.prepare("UPDATE leads SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(
    notes,
    id,
  );
}

export function getDistinctNiches(): string[] {
  const rows = db.prepare('SELECT DISTINCT niche FROM leads ORDER BY niche').all() as {
    niche: string;
  }[];
  return rows.map((r) => r.niche);
}
