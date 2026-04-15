export type Icp = 'icp1' | 'icp2' | 'icp3';

export const ICP_LABELS: Record<Icp, string> = {
  icp1: 'Entrepreneur',
  icp2: 'Established',
  icp3: 'Mid-Tier',
};

export const ICP_LONG_LABELS: Record<Icp, string> = {
  icp1: 'Entrepreneur Creators',
  icp2: 'Established Creators',
  icp3: 'Mid-Tier Generalists',
};

export const ICP_RANGES: Record<Icp, string> = {
  icp1: '5K - 50K subs',
  icp2: '100K+ subs',
  icp3: '1K - 20K subs',
};

export const ICP_BADGE: Record<Icp, string> = {
  icp1: 'bg-orange-100 text-orange-700',
  icp2: 'bg-blue-100 text-blue-700',
  icp3: 'bg-green-100 text-green-700',
};

const ICP1_NICHES = new Set([
  'course-creator',
  'coach',
  'coaching',
  'consulting',
  'digital-products',
  'online-business',
  'saas',
  'agency',
]);

const BUSINESS_KEYWORDS = [
  'course',
  'coaching',
  'mentor',
  'program',
  'enroll',
  'sign up',
  'free training',
  'masterclass',
  'webinar',
  'book a call',
  'apply now',
  'consulting',
  'clients',
  'students',
];

const GENERAL_NICHES = new Set([
  'education',
  'tech',
  'productivity',
  'gaming',
  'infotainment',
  'lifestyle',
  'music-education',
  'fitness',
  'cooking',
  'travel',
]);

export function assignIcp(
  subscribers: number,
  niche: string,
  description: string,
): Icp | null {
  const n = (niche ?? '').toLowerCase();
  const d = (description ?? '').toLowerCase();

  // 1. Niche-based ICP1
  if (ICP1_NICHES.has(n) && subscribers >= 5_000 && subscribers <= 50_000) {
    return 'icp1';
  }

  // 2. Description keywords
  const keywordHits = BUSINESS_KEYWORDS.filter((k) => d.includes(k)).length;
  if (keywordHits >= 2 && subscribers >= 5_000 && subscribers <= 100_000) {
    return 'icp1';
  }

  // 3. By subscriber range
  if (subscribers >= 100_000) return 'icp2';
  if (subscribers >= 1_000 && subscribers <= 20_000) return 'icp3';
  if (subscribers > 20_000 && subscribers < 100_000) {
    return GENERAL_NICHES.has(n) ? 'icp3' : null;
  }

  return null;
}
