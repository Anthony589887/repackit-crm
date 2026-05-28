import { createClient, type Client, type InValue, type Row } from '@libsql/client';
import { assignIcp, type Icp } from './icp';
import { calculatePriority, type Priority } from './priority';
import {
  inferLanguageFromMarket,
  inferMarketFromCountry,
  type Language,
  type TargetMarket,
} from './markets';

export type OutreachStatus =
  | 'new'
  | 'qualified'
  | 'to_contact'
  | 'dm_sent'
  | 'email_sent'
  | 'responded'
  | 'call_booked'
  | 'converted'
  | 'rejected'
  | 'not_now'
  | 'follow_up'
  | 'inactive'
  | 'dead';

export type EventType =
  | 'qualified'
  | 'dm_sent'
  | 'email_sent'
  | 'linkedin_sent'
  | 'response_received'
  | 'call_booked'
  | 'call_done'
  | 'converted'
  | 'rejected'
  | 'follow_up_scheduled'
  | 'follow_up_sent'
  | 'note';

export type OutreachChannel =
  | 'instagram'
  | 'email'
  | 'linkedin'
  | 'phone'
  | 'other';

export interface OutreachEvent {
  id: number;
  lead_id: number;
  event_type: EventType;
  channel: OutreachChannel | null;
  message_sent: string | null;
  response_text: string | null;
  rejection_reason: string | null;
  follow_up_date: string | null;
  note: string | null;
  template_language: Language | null;
  template_id: string | null;
  created_at: string;
}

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
  outreach_status: OutreachStatus;
  priority: Priority;
  last_contacted_at: string | null;
  last_response_at: string | null;
  next_follow_up: string | null;
  outreach_channel: OutreachChannel | null;
  total_touchpoints: number;
  email_verified: string | null;
  email_verified_at: string | null;
  target_market: TargetMarket;
  language: Language;
  // Activity tracking (Chantier 2.6). All nullable: columns only populated
  // after a YouTube playlistItems.list fetch (via lib/youtube.fetchLastVideoDate
  // or the backfill script).
  last_video_published_at: string | null;
  last_video_check_at: string | null;
  videos_count_total: number | null;
  // LinkedIn-first import pipeline. YouTube-first leads keep the defaults
  // (source='youtube', needs_review=0); linkedin_url stays the cross-flow
  // dedup key (see findLeadByLinkedin).
  source: string;
  needs_review: number;
  confidence: number | null;
  linkedin_headline: string | null;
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
      `ALTER TABLE leads ADD COLUMN outreach_status TEXT NOT NULL DEFAULT 'new'`,
      `ALTER TABLE leads ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'`,
      'ALTER TABLE leads ADD COLUMN last_contacted_at TEXT',
      'ALTER TABLE leads ADD COLUMN last_response_at TEXT',
      'ALTER TABLE leads ADD COLUMN next_follow_up TEXT',
      'ALTER TABLE leads ADD COLUMN outreach_channel TEXT',
      'ALTER TABLE leads ADD COLUMN total_touchpoints INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE leads ADD COLUMN email_verified TEXT',
      'ALTER TABLE leads ADD COLUMN email_verified_at TEXT',
      `ALTER TABLE leads ADD COLUMN target_market TEXT NOT NULL DEFAULT 'us'`,
      `ALTER TABLE leads ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`,
      'ALTER TABLE leads ADD COLUMN last_video_published_at TEXT',
      'ALTER TABLE leads ADD COLUMN last_video_check_at TEXT',
      'ALTER TABLE leads ADD COLUMN videos_count_total INTEGER',
      // LinkedIn-first import pipeline (source='linkedin').
      `ALTER TABLE leads ADD COLUMN source TEXT NOT NULL DEFAULT 'youtube'`,
      'ALTER TABLE leads ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE leads ADD COLUMN confidence INTEGER',
      'ALTER TABLE leads ADD COLUMN linkedin_headline TEXT',
    ];
    for (const sql of alters) {
      try {
        await db.execute(sql);
      } catch {
        // column already exists
      }
    }
    // Outreach events table
    await db.batch(
      [
        `CREATE TABLE IF NOT EXISTS outreach_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          channel TEXT,
          message_sent TEXT,
          response_text TEXT,
          rejection_reason TEXT,
          follow_up_date TEXT,
          note TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
        )`,
        `CREATE INDEX IF NOT EXISTS idx_outreach_events_lead_id ON outreach_events(lead_id)`,
        `CREATE INDEX IF NOT EXISTS idx_outreach_events_event_type ON outreach_events(event_type)`,
        `CREATE INDEX IF NOT EXISTS idx_outreach_events_follow_up_date ON outreach_events(follow_up_date)`,
        `CREATE INDEX IF NOT EXISTS idx_leads_outreach_status ON leads(outreach_status)`,
        `CREATE INDEX IF NOT EXISTS idx_leads_priority ON leads(priority)`,
        `CREATE INDEX IF NOT EXISTS idx_leads_next_follow_up ON leads(next_follow_up)`,
      ],
      'write',
    );
    // Post-CREATE ALTERs for pre-existing outreach_events tables.
    try {
      await db.execute(
        'ALTER TABLE outreach_events ADD COLUMN template_language TEXT',
      );
    } catch {
      // column already exists
    }
    try {
      await db.execute(
        'ALTER TABLE outreach_events ADD COLUMN template_id TEXT',
      );
    } catch {
      // column already exists
    }
    try {
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_outreach_events_template_id ON outreach_events(template_id)',
      );
    } catch {
      // best-effort
    }
    try {
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_leads_target_market ON leads(target_market)',
      );
    } catch {
      // best-effort
    }
    try {
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_leads_last_video_published ON leads(last_video_published_at)',
      );
    } catch {
      // best-effort
    }
    // One-shot migration of legacy `status` → `outreach_status`.
    // Idempotent: only acts on rows still at the default outreach_status='new'.
    try {
      await db.execute(
        `UPDATE leads
            SET outreach_status = CASE status
              WHEN 'contacted' THEN 'dm_sent'
              WHEN 'responded' THEN 'responded'
              WHEN 'converted' THEN 'converted'
              WHEN 'rejected' THEN 'rejected'
              WHEN 'ignored' THEN 'dead'
              WHEN 'to_contact' THEN 'to_contact'
              ELSE outreach_status
            END
          WHERE outreach_status = 'new'
            AND status IN ('contacted','responded','converted','rejected','ignored','to_contact')`,
      );
    } catch {
      // best-effort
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
    outreach_status:
      row.outreach_status === null || row.outreach_status === undefined
        ? 'new'
        : (String(row.outreach_status) as OutreachStatus),
    priority:
      row.priority === null || row.priority === undefined
        ? 'normal'
        : (String(row.priority) as Priority),
    last_contacted_at:
      row.last_contacted_at === null || row.last_contacted_at === undefined
        ? null
        : String(row.last_contacted_at),
    last_response_at:
      row.last_response_at === null || row.last_response_at === undefined
        ? null
        : String(row.last_response_at),
    next_follow_up:
      row.next_follow_up === null || row.next_follow_up === undefined
        ? null
        : String(row.next_follow_up),
    outreach_channel:
      row.outreach_channel === null || row.outreach_channel === undefined
        ? null
        : (String(row.outreach_channel) as OutreachChannel),
    total_touchpoints:
      row.total_touchpoints === null || row.total_touchpoints === undefined
        ? 0
        : Number(row.total_touchpoints),
    email_verified:
      row.email_verified === null || row.email_verified === undefined
        ? null
        : String(row.email_verified),
    email_verified_at:
      row.email_verified_at === null || row.email_verified_at === undefined
        ? null
        : String(row.email_verified_at),
    target_market:
      row.target_market === null || row.target_market === undefined
        ? 'us'
        : (String(row.target_market) as TargetMarket),
    language:
      row.language === null || row.language === undefined
        ? 'en'
        : (String(row.language) as Language),
    last_video_published_at:
      row.last_video_published_at === null ||
      row.last_video_published_at === undefined
        ? null
        : String(row.last_video_published_at),
    last_video_check_at:
      row.last_video_check_at === null ||
      row.last_video_check_at === undefined
        ? null
        : String(row.last_video_check_at),
    videos_count_total:
      row.videos_count_total === null || row.videos_count_total === undefined
        ? null
        : Number(row.videos_count_total),
    source:
      row.source === null || row.source === undefined
        ? 'youtube'
        : String(row.source),
    needs_review: Number(row.needs_review ?? 0),
    confidence:
      row.confidence === null || row.confidence === undefined
        ? null
        : Number(row.confidence),
    linkedin_headline:
      row.linkedin_headline === null || row.linkedin_headline === undefined
        ? null
        : String(row.linkedin_headline),
    created_at: row.created_at === null ? undefined : String(row.created_at),
    updated_at: row.updated_at === null ? undefined : String(row.updated_at),
  };
}

function rowToOutreachEvent(row: Row): OutreachEvent {
  return {
    id: Number(row.id),
    lead_id: Number(row.lead_id),
    event_type: String(row.event_type) as EventType,
    channel:
      row.channel === null || row.channel === undefined
        ? null
        : (String(row.channel) as OutreachChannel),
    message_sent: row.message_sent === null ? null : String(row.message_sent),
    response_text: row.response_text === null ? null : String(row.response_text),
    rejection_reason:
      row.rejection_reason === null ? null : String(row.rejection_reason),
    follow_up_date:
      row.follow_up_date === null ? null : String(row.follow_up_date),
    note: row.note === null ? null : String(row.note),
    template_language:
      row.template_language === null || row.template_language === undefined
        ? null
        : (String(row.template_language) as Language),
    template_id:
      row.template_id === null || row.template_id === undefined
        ? null
        : String(row.template_id),
    created_at: String(row.created_at),
  };
}

export interface LeadFilters {
  niche?: string;
  status?: string;
  outreachStatus?: OutreachStatus;
  hasEmail?: boolean;
  hasInstagram?: boolean;
  icp?: Icp | 'unclassified';
  targetMarket?: TargetMarket;
  language?: Language;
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
  if (filters.outreachStatus) {
    clauses.push('outreach_status = ?');
    args.push(filters.outreachStatus);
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
  if (filters.targetMarket) {
    clauses.push('target_market = ?');
    args.push(filters.targetMarket);
  }
  if (filters.language) {
    clauses.push('language = ?');
    args.push(filters.language);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await db.execute({
    sql: `SELECT * FROM leads ${where} ORDER BY subscribers DESC`,
    args,
  });
  return result.rows.map(rowToLead);
}

export type UpsertLeadInput = Omit<
  Lead,
  | 'id'
  | 'created_at'
  | 'updated_at'
  | 'outreach_status'
  | 'priority'
  | 'last_contacted_at'
  | 'last_response_at'
  | 'next_follow_up'
  | 'outreach_channel'
  | 'total_touchpoints'
  | 'email_verified'
  | 'email_verified_at'
  | 'target_market'
  | 'language'
  | 'last_video_published_at'
  | 'last_video_check_at'
  | 'videos_count_total'
  | 'source'
  | 'needs_review'
  | 'confidence'
  | 'linkedin_headline'
> & {
  // Optional — if omitted, upsertLead derives them from `country`.
  target_market?: TargetMarket;
  language?: Language;
  // Activity tracking (Chantier 2.6). Populated by the scrape pipeline via
  // lib/youtube.fetchLastVideoDate; missing => stays null on insert.
  last_video_published_at?: string | null;
  last_video_check_at?: string | null;
  videos_count_total?: number | null;
  // LinkedIn-first import. YouTube-first callers omit these: source defaults
  // to 'youtube', needs_review to 0, the rest to null.
  source?: string;
  needs_review?: number;
  confidence?: number | null;
  linkedin_headline?: string | null;
};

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
  const priority = calculatePriority({
    icp,
    email: input.email,
    email_verified: null,
    instagram_handle: input.instagram_handle,
    subscribers: input.subscribers,
    about_page_fetched: input.about_page_fetched ?? 0,
    ig_bio_fetched: input.ig_bio_fetched ?? 0,
  });
  // Default target_market/language from the country if caller didn't set them.
  // This keeps the pipeline self-consistent even if channelToLead is bypassed.
  const targetMarket: TargetMarket =
    input.target_market ?? inferMarketFromCountry(input.country);
  const language: Language =
    input.language ?? inferLanguageFromMarket(targetMarket);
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
    priority,
    targetMarket,
    language,
    input.last_video_published_at ?? null,
    input.last_video_check_at ?? null,
    input.videos_count_total ?? null,
    input.source ?? 'youtube',
    input.needs_review ?? 0,
    input.confidence ?? null,
    input.linkedin_headline ?? null,
  ];
  const sql = `
    INSERT INTO leads (
      channel_id, channel_name, custom_url, channel_url, subscribers,
      total_views, video_count, country, niche, sub_niche, source_query,
      email, email_source, instagram_handle, instagram_url, instagram_source,
      linkedin_url, all_links, status, notes, contacted_at, responded_at,
      scraped_at, about_page_fetched, enriched_at, description_preview, icp,
      website_url, ig_bio_fetched, website_fetched, priority,
      target_market, language,
      last_video_published_at, last_video_check_at, videos_count_total,
      source, needs_review, confidence, linkedin_headline
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      priority = excluded.priority,
      last_video_published_at = COALESCE(excluded.last_video_published_at, leads.last_video_published_at),
      last_video_check_at = COALESCE(excluded.last_video_check_at, leads.last_video_check_at),
      videos_count_total = COALESCE(excluded.videos_count_total, leads.videos_count_total),
      linkedin_headline = COALESCE(leads.linkedin_headline, excluded.linkedin_headline),
      updated_at = datetime('now')
    RETURNING *
  `;
  const result = await db.execute({ sql, args });
  if (result.rows.length === 0) {
    throw new Error('upsertLead: no row returned');
  }
  return rowToLead(result.rows[0]);
}

// Cross-flow dedup for the LinkedIn-first import: a prospect may already exist
// as a YouTube-first lead (same person, same resolved channel). The import
// matches on linkedin_url before inserting to avoid a duplicate row.
export async function findLeadByLinkedin(
  linkedinUrl: string,
): Promise<Lead | null> {
  await initDb();
  const res = await db.execute({
    sql: 'SELECT * FROM leads WHERE linkedin_url = ? LIMIT 1',
    args: [linkedinUrl],
  });
  return res.rows[0] ? rowToLead(res.rows[0]) : null;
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
    | 'email_verified'
    | 'email_verified_at'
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
  // Recalculate priority after contact update
  await recalcPriority(id);
}

export async function recalcPriority(id: number): Promise<void> {
  const lead = await getLeadById(id);
  if (!lead) return;
  const p = calculatePriority(lead);
  await db.execute({
    sql: 'UPDATE leads SET priority = ? WHERE id = ?',
    args: [p, id],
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

export async function updateLeadNicheClassification(
  id: number,
  niche: string,
  subNiche: string | null,
): Promise<void> {
  await initDb();
  await db.execute({
    sql: "UPDATE leads SET niche = ?, sub_niche = ?, updated_at = datetime('now') WHERE id = ?",
    args: [niche, subNiche, id],
  });
}

export async function updateEmailVerification(
  id: number,
  status: string,
  verifiedAt: string,
): Promise<void> {
  await initDb();
  await db.execute({
    sql: "UPDATE leads SET email_verified = ?, email_verified_at = ?, updated_at = datetime('now') WHERE id = ?",
    args: [status, verifiedAt, id],
  });
}

export async function clearEmailAndMarkInvalid(
  id: number,
  verifiedAt: string,
): Promise<void> {
  await initDb();
  await db.execute({
    sql: "UPDATE leads SET email = NULL, email_source = NULL, email_verified = 'invalid', email_verified_at = ?, updated_at = datetime('now') WHERE id = ?",
    args: [verifiedAt, id],
  });
}

export async function getUnverifiedEmails(limit: number): Promise<Lead[]> {
  await initDb();
  const res = await db.execute({
    sql: "SELECT * FROM leads WHERE email IS NOT NULL AND email != '' AND email_verified IS NULL ORDER BY subscribers DESC LIMIT ?",
    args: [limit],
  });
  return res.rows.map(rowToLead);
}

export async function getUnclassifiedLeads(limit: number): Promise<Lead[]> {
  await initDb();
  const res = await db.execute({
    sql: 'SELECT * FROM leads WHERE icp IS NULL ORDER BY subscribers DESC LIMIT ?',
    args: [limit],
  });
  return res.rows.map(rowToLead);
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
  withVerifiedEmail: number;
  withInstagram: number;
  byStatus: Record<string, number>;
}

export async function getIcpStats(
  icp: Icp | 'unclassified' | 'all',
  targetMarket?: TargetMarket,
): Promise<IcpStats> {
  await initDb();
  const clauses: string[] = [];
  const args: InValue[] = [];
  if (icp === 'unclassified') {
    clauses.push('icp IS NULL');
  } else if (icp !== 'all') {
    clauses.push('icp = ?');
    args.push(icp);
  }
  if (targetMarket) {
    clauses.push('target_market = ?');
    args.push(targetMarket);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const joiner = where ? ' AND' : 'WHERE';
  const totalRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}`,
    args,
  });
  const emailRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}${joiner} email IS NOT NULL AND email != ''`,
    args,
  });
  const verifiedRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}${joiner} email_verified = 'valid'`,
    args,
  });
  const igRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads ${where}${joiner} instagram_handle IS NOT NULL AND instagram_handle != ''`,
    args,
  });
  const statusRes = await db.execute({
    sql: `SELECT status, COUNT(*) as c FROM leads ${where} GROUP BY status`,
    args,
  });
  return {
    total: Number(totalRes.rows[0]?.c ?? 0),
    withEmail: Number(emailRes.rows[0]?.c ?? 0),
    withVerifiedEmail: Number(verifiedRes.rows[0]?.c ?? 0),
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

// ============================================================
// Outreach helpers
// ============================================================

export interface NewOutreachEvent {
  event_type: EventType;
  channel?: OutreachChannel | null;
  message_sent?: string | null;
  response_text?: string | null;
  rejection_reason?: string | null;
  follow_up_date?: string | null;
  note?: string | null;
  template_language?: Language | null;
  template_id?: string | null;
}

export async function addOutreachEvent(
  leadId: number,
  event: NewOutreachEvent,
): Promise<OutreachEvent> {
  await initDb();
  const insertRes = await db.execute({
    sql: `INSERT INTO outreach_events
           (lead_id, event_type, channel, message_sent, response_text, rejection_reason, follow_up_date, note, template_language, template_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          RETURNING *`,
    args: [
      leadId,
      event.event_type,
      event.channel ?? null,
      event.message_sent ?? null,
      event.response_text ?? null,
      event.rejection_reason ?? null,
      event.follow_up_date ?? null,
      event.note ?? null,
      event.template_language ?? null,
      event.template_id ?? null,
    ],
  });
  const row = insertRes.rows[0];
  const now = new Date().toISOString();

  // Update lead fields based on event type
  switch (event.event_type) {
    case 'dm_sent':
    case 'email_sent':
    case 'linkedin_sent': {
      const newStatus: OutreachStatus =
        event.event_type === 'dm_sent'
          ? 'dm_sent'
          : event.event_type === 'email_sent'
            ? 'email_sent'
            : 'dm_sent';
      await db.execute({
        sql: `UPDATE leads SET
                outreach_status = ?,
                last_contacted_at = ?,
                total_touchpoints = total_touchpoints + 1,
                outreach_channel = COALESCE(?, outreach_channel),
                updated_at = datetime('now')
              WHERE id = ?`,
        args: [newStatus, now, event.channel ?? null, leadId],
      });
      break;
    }
    case 'response_received': {
      await db.execute({
        sql: `UPDATE leads SET
                outreach_status = 'responded',
                last_response_at = ?,
                updated_at = datetime('now')
              WHERE id = ?`,
        args: [now, leadId],
      });
      break;
    }
    case 'call_booked': {
      await db.execute({
        sql: `UPDATE leads SET outreach_status = 'call_booked', updated_at = datetime('now') WHERE id = ?`,
        args: [leadId],
      });
      break;
    }
    case 'converted': {
      await db.execute({
        sql: `UPDATE leads SET outreach_status = 'converted', updated_at = datetime('now') WHERE id = ?`,
        args: [leadId],
      });
      break;
    }
    case 'rejected': {
      await db.execute({
        sql: `UPDATE leads SET outreach_status = 'rejected', updated_at = datetime('now') WHERE id = ?`,
        args: [leadId],
      });
      break;
    }
    case 'follow_up_scheduled': {
      await db.execute({
        sql: `UPDATE leads SET
                outreach_status = 'follow_up',
                next_follow_up = ?,
                updated_at = datetime('now')
              WHERE id = ?`,
        args: [event.follow_up_date ?? null, leadId],
      });
      break;
    }
    case 'follow_up_sent': {
      await db.execute({
        sql: `UPDATE leads SET
                last_contacted_at = ?,
                total_touchpoints = total_touchpoints + 1,
                next_follow_up = NULL,
                updated_at = datetime('now')
              WHERE id = ?`,
        args: [now, leadId],
      });
      break;
    }
    case 'qualified': {
      await db.execute({
        sql: `UPDATE leads SET outreach_status = 'qualified', updated_at = datetime('now') WHERE id = ?`,
        args: [leadId],
      });
      break;
    }
    default:
      // 'note', 'call_done' etc. — no lead state change
      break;
  }

  return rowToOutreachEvent(row);
}

export async function getOutreachEvents(
  leadId: number,
): Promise<OutreachEvent[]> {
  await initDb();
  const res = await db.execute({
    sql: 'SELECT * FROM outreach_events WHERE lead_id = ? ORDER BY created_at DESC',
    args: [leadId],
  });
  return res.rows.map(rowToOutreachEvent);
}

export async function getLeadsToContact(
  icp?: Icp,
  targetMarket?: TargetMarket,
): Promise<Lead[]> {
  await initDb();
  const args: InValue[] = [];
  let where = `WHERE outreach_status IN ('qualified','to_contact','new')`;
  if (icp) {
    where += ' AND icp = ?';
    args.push(icp);
  }
  if (targetMarket) {
    where += ' AND target_market = ?';
    args.push(targetMarket);
  }
  const res = await db.execute({
    sql: `SELECT * FROM leads ${where}
          ORDER BY
            CASE priority WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
            subscribers DESC`,
    args,
  });
  return res.rows.map(rowToLead);
}

export async function getFollowUps(
  date?: string,
  targetMarket?: TargetMarket,
): Promise<Lead[]> {
  await initDb();
  const d = date ?? new Date().toISOString();
  const args: InValue[] = [d];
  let marketClause = '';
  if (targetMarket) {
    marketClause = ' AND target_market = ?';
    args.push(targetMarket);
  }
  const res = await db.execute({
    // julianday() wrap per scripts/diagnostics/SQL-CONVENTIONS.md —
    // both sides happen to be ISO strings today, but this stays safe if the
    // column ever receives a 'YYYY-MM-DD HH:MM:SS' space-separator value.
    sql: `SELECT * FROM leads
           WHERE next_follow_up IS NOT NULL
             AND julianday(next_follow_up) <= julianday(?)
             AND outreach_status NOT IN ('converted','rejected','dead')${marketClause}
           ORDER BY next_follow_up ASC`,
    args,
  });
  return res.rows.map(rowToLead);
}

export interface OutreachStats {
  total_contacted: number;
  total_responded: number;
  total_converted: number;
  total_rejected: number;
  response_rate: number;
  conversion_rate: number;
  avg_touchpoints_before_response: number;
  by_icp: Record<
    string,
    {
      contacted: number;
      responded: number;
      converted: number;
      response_rate: number;
    }
  >;
  by_channel: Record<string, { sent: number; responded: number; rate: number }>;
  by_rejection_reason: Record<string, number>;
  pipeline: Record<OutreachStatus, number>;
}

export async function getOutreachStats(
  targetMarket?: TargetMarket,
): Promise<OutreachStats> {
  await initDb();

  // Build the same market filter for every leads-scoped query so the stats
  // stay internally consistent when the caller restricts the view to a market.
  const leadMarket = targetMarket ? ' AND target_market = ?' : '';
  const leadMarketSolo = targetMarket ? ' WHERE target_market = ?' : '';
  const marketArg: InValue[] = targetMarket ? [targetMarket] : [];

  const contactedRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads WHERE outreach_status NOT IN ('new','qualified','to_contact','dead')${leadMarket}`,
    args: marketArg,
  });
  const total_contacted = Number(contactedRes.rows[0]?.c ?? 0);

  const respondedRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads WHERE last_response_at IS NOT NULL${leadMarket}`,
    args: marketArg,
  });
  const total_responded = Number(respondedRes.rows[0]?.c ?? 0);

  const convertedRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads WHERE outreach_status = 'converted'${leadMarket}`,
    args: marketArg,
  });
  const total_converted = Number(convertedRes.rows[0]?.c ?? 0);

  const rejectedRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads WHERE outreach_status = 'rejected'${leadMarket}`,
    args: marketArg,
  });
  const total_rejected = Number(rejectedRes.rows[0]?.c ?? 0);

  const avgTpRes = await db.execute({
    sql: `SELECT AVG(total_touchpoints) as a FROM leads WHERE last_response_at IS NOT NULL${leadMarket}`,
    args: marketArg,
  });
  const avg_touchpoints_before_response = Number(avgTpRes.rows[0]?.a ?? 0);

  // By ICP
  const byIcpRes = await db.execute({
    sql: `SELECT icp,
            SUM(CASE WHEN outreach_status NOT IN ('new','qualified','to_contact','dead') THEN 1 ELSE 0 END) as contacted,
            SUM(CASE WHEN last_response_at IS NOT NULL THEN 1 ELSE 0 END) as responded,
            SUM(CASE WHEN outreach_status = 'converted' THEN 1 ELSE 0 END) as converted
       FROM leads
      WHERE icp IS NOT NULL${leadMarket}
      GROUP BY icp`,
    args: marketArg,
  });
  const by_icp: OutreachStats['by_icp'] = {};
  for (const row of byIcpRes.rows) {
    const contacted = Number(row.contacted ?? 0);
    const responded = Number(row.responded ?? 0);
    by_icp[String(row.icp)] = {
      contacted,
      responded,
      converted: Number(row.converted ?? 0),
      response_rate: contacted ? responded / contacted : 0,
    };
  }

  // By channel (based on outreach_events joined to leads for market filtering)
  const byChannelRes = targetMarket
    ? await db.execute({
        sql: `SELECT e.channel,
                SUM(CASE WHEN e.event_type IN ('dm_sent','email_sent','linkedin_sent','follow_up_sent') THEN 1 ELSE 0 END) as sent,
                SUM(CASE WHEN e.event_type = 'response_received' THEN 1 ELSE 0 END) as responded
           FROM outreach_events e
           INNER JOIN leads l ON l.id = e.lead_id
          WHERE e.channel IS NOT NULL AND l.target_market = ?
          GROUP BY e.channel`,
        args: [targetMarket],
      })
    : await db.execute(
        `SELECT channel,
                SUM(CASE WHEN event_type IN ('dm_sent','email_sent','linkedin_sent','follow_up_sent') THEN 1 ELSE 0 END) as sent,
                SUM(CASE WHEN event_type = 'response_received' THEN 1 ELSE 0 END) as responded
           FROM outreach_events
          WHERE channel IS NOT NULL
          GROUP BY channel`,
      );
  const by_channel: OutreachStats['by_channel'] = {};
  for (const row of byChannelRes.rows) {
    const sent = Number(row.sent ?? 0);
    const responded = Number(row.responded ?? 0);
    by_channel[String(row.channel)] = {
      sent,
      responded,
      rate: sent ? responded / sent : 0,
    };
  }

  // By rejection reason
  const byRejRes = targetMarket
    ? await db.execute({
        sql: `SELECT e.rejection_reason, COUNT(*) as c
           FROM outreach_events e
           INNER JOIN leads l ON l.id = e.lead_id
          WHERE e.event_type = 'rejected' AND e.rejection_reason IS NOT NULL AND l.target_market = ?
          GROUP BY e.rejection_reason`,
        args: [targetMarket],
      })
    : await db.execute(
        `SELECT rejection_reason, COUNT(*) as c
           FROM outreach_events
          WHERE event_type = 'rejected' AND rejection_reason IS NOT NULL
          GROUP BY rejection_reason`,
      );
  const by_rejection_reason: Record<string, number> = {};
  for (const row of byRejRes.rows) {
    by_rejection_reason[String(row.rejection_reason)] = Number(row.c ?? 0);
  }

  // Pipeline
  const pipelineRes = await db.execute({
    sql: `SELECT outreach_status, COUNT(*) as c FROM leads${leadMarketSolo} GROUP BY outreach_status`,
    args: marketArg,
  });
  const pipeline = {} as Record<OutreachStatus, number>;
  for (const row of pipelineRes.rows) {
    pipeline[String(row.outreach_status) as OutreachStatus] = Number(
      row.c ?? 0,
    );
  }

  return {
    total_contacted,
    total_responded,
    total_converted,
    total_rejected,
    response_rate: total_contacted ? total_responded / total_contacted : 0,
    conversion_rate: total_contacted ? total_converted / total_contacted : 0,
    avg_touchpoints_before_response,
    by_icp,
    by_channel,
    by_rejection_reason,
    pipeline,
  };
}

// ============================================================
// Segmented outreach dashboard
// ------------------------------------------------------------
// One query for `leads`, one for `outreach_events`. Everything else
// (including the per-market breakdown) is computed in JS. At ~240 leads
// this is strictly faster than the 44 SQL roundtrips the naive approach
// does, and it keeps the code path self-contained so future additions
// (e.g. a "by_language" stat) don't multiply the query count.
// ============================================================

export interface OutreachBundle {
  toContact: Lead[];
  followUpsDue: Lead[];
  pipelineStats: OutreachStats['pipeline'];
  metrics: OutreachStats;
}

export type OutreachBundleByMarket = {
  all: OutreachBundle;
  fr: OutreachBundle;
  us: OutreachBundle;
  row: OutreachBundle;
};

const TERMINAL_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'converted',
  'rejected',
  'dead',
]);
const NOT_CONTACTED_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'new',
  'qualified',
  'to_contact',
  'dead',
]);
const TO_CONTACT_STATUSES: ReadonlySet<OutreachStatus> = new Set<OutreachStatus>([
  'qualified',
  'to_contact',
  'new',
]);
const SENT_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'dm_sent',
  'email_sent',
  'linkedin_sent',
  'follow_up_sent',
]);

function priorityRank(p: Priority): number {
  if (p === 'high') return 1;
  if (p === 'normal') return 2;
  return 3;
}

function computeOutreachStats(
  leads: readonly Lead[],
  events: readonly OutreachEvent[],
): OutreachStats {
  let total_contacted = 0;
  let total_responded = 0;
  let total_converted = 0;
  let total_rejected = 0;
  let tpSum = 0;
  let tpCount = 0;

  const pipeline = {} as Record<OutreachStatus, number>;
  const byIcpAgg = new Map<
    string,
    { contacted: number; responded: number; converted: number }
  >();

  for (const l of leads) {
    pipeline[l.outreach_status] = (pipeline[l.outreach_status] ?? 0) + 1;

    const isContacted = !NOT_CONTACTED_STATUSES.has(l.outreach_status);
    const hasResponded = l.last_response_at !== null;
    if (isContacted) total_contacted++;
    if (hasResponded) {
      total_responded++;
      tpSum += l.total_touchpoints;
      tpCount++;
    }
    if (l.outreach_status === 'converted') total_converted++;
    if (l.outreach_status === 'rejected') total_rejected++;

    if (l.icp) {
      const agg = byIcpAgg.get(l.icp) ?? {
        contacted: 0,
        responded: 0,
        converted: 0,
      };
      if (isContacted) agg.contacted++;
      if (hasResponded) agg.responded++;
      if (l.outreach_status === 'converted') agg.converted++;
      byIcpAgg.set(l.icp, agg);
    }
  }

  const by_icp: OutreachStats['by_icp'] = {};
  for (const [icp, agg] of byIcpAgg) {
    by_icp[icp] = {
      contacted: agg.contacted,
      responded: agg.responded,
      converted: agg.converted,
      response_rate: agg.contacted ? agg.responded / agg.contacted : 0,
    };
  }

  // Events must be scoped to the leads slice for the market-filtered case.
  const leadIds = new Set(leads.map((l) => l.id));
  const byChannelAgg = new Map<string, { sent: number; responded: number }>();
  const by_rejection_reason: Record<string, number> = {};
  for (const e of events) {
    if (!leadIds.has(e.lead_id)) continue;
    if (e.channel) {
      const agg = byChannelAgg.get(e.channel) ?? { sent: 0, responded: 0 };
      if (SENT_EVENT_TYPES.has(e.event_type)) agg.sent++;
      if (e.event_type === 'response_received') agg.responded++;
      byChannelAgg.set(e.channel, agg);
    }
    if (e.event_type === 'rejected' && e.rejection_reason) {
      by_rejection_reason[e.rejection_reason] =
        (by_rejection_reason[e.rejection_reason] ?? 0) + 1;
    }
  }
  const by_channel: OutreachStats['by_channel'] = {};
  for (const [chan, agg] of byChannelAgg) {
    by_channel[chan] = {
      sent: agg.sent,
      responded: agg.responded,
      rate: agg.sent ? agg.responded / agg.sent : 0,
    };
  }

  return {
    total_contacted,
    total_responded,
    total_converted,
    total_rejected,
    response_rate: total_contacted ? total_responded / total_contacted : 0,
    conversion_rate: total_contacted ? total_converted / total_contacted : 0,
    avg_touchpoints_before_response: tpCount ? tpSum / tpCount : 0,
    by_icp,
    by_channel,
    by_rejection_reason,
    pipeline,
  };
}

function computeBundle(
  allLeads: readonly Lead[],
  allEvents: readonly OutreachEvent[],
  market: TargetMarket | null,
  nowIso: string,
): OutreachBundle {
  const leads = market
    ? allLeads.filter((l) => l.target_market === market)
    : allLeads;

  const toContact = [...leads]
    .filter((l) => TO_CONTACT_STATUSES.has(l.outreach_status))
    .sort((a, b) => {
      const cmp = priorityRank(a.priority) - priorityRank(b.priority);
      if (cmp !== 0) return cmp;
      return b.subscribers - a.subscribers;
    });

  const followUpsDue = [...leads]
    .filter(
      (l) =>
        l.next_follow_up !== null &&
        l.next_follow_up <= nowIso &&
        !TERMINAL_STATUSES.has(l.outreach_status),
    )
    .sort((a, b) =>
      (a.next_follow_up ?? '').localeCompare(b.next_follow_up ?? ''),
    );

  const metrics = computeOutreachStats(leads, allEvents);
  return {
    toContact,
    followUpsDue,
    pipelineStats: metrics.pipeline,
    metrics,
  };
}

// Fetches everything needed for the Outreach page in exactly 2 queries,
// then slices the result four ways in memory.
export async function getOutreachDashboardSegmented(): Promise<OutreachBundleByMarket> {
  await initDb();
  const [leadsRes, eventsRes] = await Promise.all([
    db.execute('SELECT * FROM leads'),
    db.execute('SELECT * FROM outreach_events'),
  ]);
  const leads = leadsRes.rows.map(rowToLead);
  const events = eventsRes.rows.map(rowToOutreachEvent);
  const nowIso = new Date().toISOString();

  return {
    all: computeBundle(leads, events, null, nowIso),
    fr: computeBundle(leads, events, 'fr', nowIso),
    us: computeBundle(leads, events, 'us', nowIso),
    row: computeBundle(leads, events, 'row', nowIso),
  };
}

export async function updateOutreachStatus(
  leadId: number,
  status: OutreachStatus,
): Promise<void> {
  await initDb();
  await db.execute({
    sql: `UPDATE leads SET outreach_status = ?, updated_at = datetime('now') WHERE id = ?`,
    args: [status, leadId],
  });
}

export async function bulkUpdateOutreachStatus(
  leadIds: number[],
  status: OutreachStatus,
): Promise<void> {
  await initDb();
  if (leadIds.length === 0) return;
  const placeholders = leadIds.map(() => '?').join(',');
  await db.execute({
    sql: `UPDATE leads SET outreach_status = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`,
    args: [status, ...leadIds],
  });
}

const LEGACY_STATUS_MAP: Record<string, OutreachStatus> = {
  new: 'new',
  to_contact: 'to_contact',
  contacted: 'dm_sent',
  responded: 'responded',
  converted: 'converted',
  rejected: 'rejected',
  ignored: 'dead',
};

export async function migrateStatusToOutreachStatus(): Promise<{
  migrated: number;
}> {
  await initDb();
  // Only migrate rows whose outreach_status is still default 'new'.
  const res = await db.execute(
    `SELECT id, status FROM leads WHERE outreach_status = 'new'`,
  );
  let migrated = 0;
  for (const row of res.rows) {
    const legacy = String(row.status ?? 'new');
    const mapped = LEGACY_STATUS_MAP[legacy] ?? 'new';
    if (mapped !== 'new') {
      await db.execute({
        sql: `UPDATE leads SET outreach_status = ? WHERE id = ?`,
        args: [mapped, Number(row.id)],
      });
      migrated++;
    }
  }
  return { migrated };
}

export async function getOutreachCountsToday(
  targetMarket?: TargetMarket,
): Promise<{
  contactedToday: number;
  responsesPending: number;
  followUpsDue: number;
}> {
  await initDb();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const iso = startOfDay.toISOString();
  const marketFilter = targetMarket ? ' AND target_market = ?' : '';
  const marketArg: InValue[] = targetMarket ? [targetMarket] : [];

  const contactedRes = await db.execute({
    // julianday() wrap — see scripts/diagnostics/SQL-CONVENTIONS.md.
    sql: `SELECT COUNT(*) as c FROM leads WHERE last_contacted_at IS NOT NULL AND julianday(last_contacted_at) >= julianday(?)${marketFilter}`,
    args: [iso, ...marketArg],
  });
  const pendingRes = await db.execute({
    sql: `SELECT COUNT(*) as c FROM leads WHERE outreach_status IN ('dm_sent','email_sent')${marketFilter}`,
    args: marketArg,
  });
  const followUps = await getFollowUps(undefined, targetMarket);

  return {
    contactedToday: Number(contactedRes.rows[0]?.c ?? 0),
    responsesPending: Number(pendingRes.rows[0]?.c ?? 0),
    followUpsDue: followUps.length,
  };
}

// Lead counts per market + total. Used by the MarketBanner (fetched once
// per layout render).
export async function getLeadCountsByMarket(): Promise<
  Record<TargetMarket, number> & { total: number }
> {
  await initDb();
  const res = await db.execute(
    `SELECT target_market, COUNT(*) as c FROM leads GROUP BY target_market`,
  );
  const counts: Record<TargetMarket, number> = { fr: 0, us: 0, row: 0 };
  let total = 0;
  for (const row of res.rows) {
    const m = String(row.target_market) as TargetMarket;
    const c = Number(row.c ?? 0);
    if (m === 'fr' || m === 'us' || m === 'row') counts[m] = c;
    total += c;
  }
  return { ...counts, total };
}

export async function getOutreachCountsByMarket(): Promise<
  Record<TargetMarket, { contactedToday: number; responsesPending: number; followUpsDue: number }>
> {
  const [fr, us, row] = await Promise.all([
    getOutreachCountsToday('fr'),
    getOutreachCountsToday('us'),
    getOutreachCountsToday('row'),
  ]);
  return { fr, us, row };
}

// ============================================================
// Funnel dashboard helpers (/funnel page)
// ------------------------------------------------------------
// All queries scope to `icp='icp1'` and now INCLUDE dead/inactive leads so
// they can be counted in Sent (they were contacted before expiring). The
// stage mapping in lib/funnel.ts drops them from downstream stages.
// `sinceIso` is optional — applied on leads.updated_at (MVP proxy — the
// precise per-stage timestamps aren't stored yet, see funnel.ts docs).
// ============================================================

import {
  computeFunnelFromLeads,
  type FunnelStageCounts,
  type LeadForFunnel,
} from './funnel';
import { templates } from './templates';

export type FunnelMarket = TargetMarket | 'all';

interface FunnelFilters {
  market: FunnelMarket;
  sinceIso: string | null;
}

// Pull the minimal lead rows + the send/response event-id sets once, then
// delegate the counting to the pure helper in lib/funnel.ts.
async function loadFunnelScope(
  filters: FunnelFilters,
  extraWhere?: string,
): Promise<{
  leads: LeadForFunnel[];
  sendEventLeadIds: Set<number>;
  responseEventLeadIds: Set<number>;
}> {
  await initDb();
  const clauses: string[] = [
    "icp='icp1'",
    // NB: dead/inactive are INTENTIONALLY kept in scope. The stage mapping
    // in computeFunnelFromLeads places them in Sent (when they had a
    // contact event) and drops them from Replied/Positive/Call/Converted.
  ];
  const args: InValue[] = [];
  if (filters.market !== 'all') {
    clauses.push('target_market = ?');
    args.push(filters.market);
  }
  if (filters.sinceIso) {
    // julianday-safe comparison — see SQL-CONVENTIONS.md
    clauses.push('julianday(updated_at) >= julianday(?)');
    args.push(filters.sinceIso);
  }
  if (extraWhere) clauses.push(extraWhere);
  const where = clauses.join(' AND ');

  const leadsRes = await db.execute({
    sql: `SELECT id, outreach_status FROM leads WHERE ${where}`,
    args,
  });
  const leads: LeadForFunnel[] = leadsRes.rows.map((r) => ({
    id: Number(r.id),
    outreach_status: String(r.outreach_status) as OutreachStatus,
  }));
  const leadIdList = leads.map((l) => l.id);
  if (leadIdList.length === 0) {
    return {
      leads,
      sendEventLeadIds: new Set(),
      responseEventLeadIds: new Set(),
    };
  }

  // Fetch send/response event lead_ids — all of outreach_events if empty,
  // otherwise filtered by the lead scope. Keep SQL small: use a single
  // query per event-type bucket.
  const placeholders = leadIdList.map(() => '?').join(',');
  const sendRes = await db.execute({
    sql: `SELECT DISTINCT lead_id FROM outreach_events
           WHERE event_type IN ('dm_sent','email_sent','linkedin_sent','follow_up_sent')
             AND lead_id IN (${placeholders})`,
    args: leadIdList as unknown as InValue[],
  });
  const responseRes = await db.execute({
    sql: `SELECT DISTINCT lead_id FROM outreach_events
           WHERE event_type = 'response_received'
             AND lead_id IN (${placeholders})`,
    args: leadIdList as unknown as InValue[],
  });
  const sendEventLeadIds = new Set<number>(
    sendRes.rows.map((r) => Number(r.lead_id)),
  );
  const responseEventLeadIds = new Set<number>(
    responseRes.rows.map((r) => Number(r.lead_id)),
  );
  return { leads, sendEventLeadIds, responseEventLeadIds };
}

export async function getFunnelOverview(
  filters: FunnelFilters,
): Promise<FunnelStageCounts> {
  const { leads, sendEventLeadIds, responseEventLeadIds } =
    await loadFunnelScope(filters);
  return computeFunnelFromLeads(leads, sendEventLeadIds, responseEventLeadIds);
}

export interface FunnelBreakdownRow {
  group: string;
  counts: FunnelStageCounts;
}

export async function getFunnelByNiche(
  filters: FunnelFilters,
): Promise<FunnelBreakdownRow[]> {
  await initDb();
  const clauses: string[] = [
    "icp='icp1'",
    // NB: dead/inactive are INTENTIONALLY kept in scope. The stage mapping
    // in computeFunnelFromLeads places them in Sent (when they had a
    // contact event) and drops them from Replied/Positive/Call/Converted.
  ];
  const args: InValue[] = [];
  if (filters.market !== 'all') {
    clauses.push('target_market = ?');
    args.push(filters.market);
  }
  if (filters.sinceIso) {
    clauses.push('julianday(updated_at) >= julianday(?)');
    args.push(filters.sinceIso);
  }
  const where = clauses.join(' AND ');

  const leadsRes = await db.execute({
    sql: `SELECT id, niche, outreach_status FROM leads WHERE ${where}`,
    args,
  });
  const byNiche = new Map<string, LeadForFunnel[]>();
  const allIds: number[] = [];
  for (const r of leadsRes.rows) {
    const niche = String(r.niche);
    const lead: LeadForFunnel = {
      id: Number(r.id),
      outreach_status: String(r.outreach_status) as OutreachStatus,
    };
    allIds.push(lead.id);
    const arr = byNiche.get(niche) ?? [];
    arr.push(lead);
    byNiche.set(niche, arr);
  }
  // One pass for event ids (same approach as loadFunnelScope)
  const sendIds = new Set<number>();
  const replyIds = new Set<number>();
  if (allIds.length > 0) {
    const ph = allIds.map(() => '?').join(',');
    const sendRes = await db.execute({
      sql: `SELECT DISTINCT lead_id FROM outreach_events
             WHERE event_type IN ('dm_sent','email_sent','linkedin_sent','follow_up_sent')
               AND lead_id IN (${ph})`,
      args: allIds as unknown as InValue[],
    });
    for (const r of sendRes.rows) sendIds.add(Number(r.lead_id));
    const respRes = await db.execute({
      sql: `SELECT DISTINCT lead_id FROM outreach_events
             WHERE event_type='response_received' AND lead_id IN (${ph})`,
      args: allIds as unknown as InValue[],
    });
    for (const r of respRes.rows) replyIds.add(Number(r.lead_id));
  }
  const out: FunnelBreakdownRow[] = [];
  for (const [group, leads] of byNiche) {
    out.push({
      group,
      counts: computeFunnelFromLeads(leads, sendIds, replyIds),
    });
  }
  out.sort((a, b) => b.counts.sent - a.counts.sent);
  return out;
}

// Generic helper used by both by-channel and by-template breakdowns. Pulls
// every send-type event for the scoped leads and groups their lead_ids by
// the column we care about (`channel` or `template_id`).
async function bucketScopedSendEvents(
  leadIds: number[],
  column: 'channel' | 'template_id',
): Promise<Map<string, Set<number>>> {
  if (leadIds.length === 0) return new Map();
  const placeholders = leadIds.map(() => '?').join(',');
  const res = await db.execute({
    sql: `SELECT ${column} as key, lead_id FROM outreach_events
           WHERE event_type IN ('dm_sent','email_sent','linkedin_sent','follow_up_sent')
             AND lead_id IN (${placeholders})`,
    args: leadIds as unknown as InValue[],
  });
  const out = new Map<string, Set<number>>();
  for (const r of res.rows) {
    const raw = r.key;
    const key = raw === null || raw === undefined ? '__null__' : String(raw);
    const s = out.get(key) ?? new Set<number>();
    s.add(Number(r.lead_id));
    out.set(key, s);
  }
  return out;
}

export async function getFunnelByTemplate(
  filters: FunnelFilters,
): Promise<FunnelBreakdownRow[]> {
  // Group the funnel by outreach_events.template_id. Null/empty template_id
  // lands in a 'Custom message' bucket. Template display name is looked up
  // in lib/templates.ts; unknown ids show the raw id so the UI still surfaces
  // them (useful for orphaned templates after you rename in code).
  await initDb();
  const { leads, sendEventLeadIds, responseEventLeadIds } =
    await loadFunnelScope(filters);
  const leadIndex = new Map(leads.map((l) => [l.id, l]));
  if (leadIndex.size === 0) return [];

  const buckets = await bucketScopedSendEvents(
    [...leadIndex.keys()],
    'template_id',
  );
  const rows: FunnelBreakdownRow[] = [];
  for (const [tid, leadSet] of buckets) {
    const scoped: LeadForFunnel[] = [];
    for (const id of leadSet) {
      const l = leadIndex.get(id);
      if (l) scoped.push(l);
    }
    const tmpl = tid === '__null__' ? null : templates.find((t) => t.id === tid);
    const label =
      tid === '__null__'
        ? 'Custom message'
        : tmpl
          ? `${tmpl.name} [${tmpl.language}]`
          : `${tid} (unknown)`;
    rows.push({
      group: label,
      counts: computeFunnelFromLeads(
        scoped,
        sendEventLeadIds,
        responseEventLeadIds,
      ),
    });
  }
  rows.sort((a, b) => b.counts.sent - a.counts.sent);
  return rows;
}

export async function getFunnelByChannel(
  filters: FunnelFilters,
): Promise<FunnelBreakdownRow[]> {
  // Kept as a bonus breakdown alongside getFunnelByTemplate. Groups by
  // outreach_events.channel (instagram / email / linkedin / unknown).
  await initDb();
  const { leads, sendEventLeadIds, responseEventLeadIds } =
    await loadFunnelScope(filters);
  const leadIndex = new Map(leads.map((l) => [l.id, l]));
  if (leadIndex.size === 0) return [];

  const buckets = await bucketScopedSendEvents(
    [...leadIndex.keys()],
    'channel',
  );
  const rows: FunnelBreakdownRow[] = [];
  for (const [channel, leadSet] of buckets) {
    const label = channel === '__null__' ? 'unknown' : channel;
    const scoped: LeadForFunnel[] = [];
    for (const id of leadSet) {
      const l = leadIndex.get(id);
      if (l) scoped.push(l);
    }
    rows.push({
      group: label,
      counts: computeFunnelFromLeads(
        scoped,
        sendEventLeadIds,
        responseEventLeadIds,
      ),
    });
  }
  rows.sort((a, b) => b.counts.sent - a.counts.sent);
  return rows;
}
