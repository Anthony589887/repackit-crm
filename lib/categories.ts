import type { Icp } from './icp';
import type { Language, TargetMarket } from './markets';

// Scraping taxonomy. One entry = one bucket of 5 YouTube search queries with
// their target market, language, ICP level, and sub range.
//
// Field notes:
//  - `id` is the technical slug (e.g. 'rentiers-immobilier-fr')
//  - `niche` / `sub_niche` end up on the lead row (the DB `niche` column).
//    Historically the scraper used `category.id` as the niche value; legacy
//    US categories keep `niche === id` so existing DB values stay consistent
//    across re-scrapes.
//  - `subscribers_min` / `subscribers_max` are per-category ranges (not a
//    global constant).
export interface Category {
  id: string;
  name: string;
  target_market: TargetMarket;
  language: Language;
  icp: Icp;
  niche: string;
  // Optional: not every category has a sub_niche. Most FR ones do; legacy US
  // rows don't.
  sub_niche?: string;
  queries: string[];
  subscribers_min: number;
  subscribers_max: number;
}

// Back-compat alias — existing consumers import `ScrapingCategory`.
export type ScrapingCategory = Category;

// Helper for the US legacy rows: target_market='us', language='en',
// niche=id (to preserve pre-migration DB niche values).
function us(
  id: string,
  name: string,
  icp: Icp,
  queries: string[],
  subscribers_min: number,
  subscribers_max: number,
): Category {
  return {
    id,
    name,
    target_market: 'us',
    language: 'en',
    icp,
    niche: id,
    queries,
    subscribers_min,
    subscribers_max,
  };
}

// Helper for FR categories — all share target_market='fr', language='fr',
// 2000 <= subs <= 30000 per the Chantier 2 spec.
function fr(
  id: string,
  name: string,
  icp: Icp,
  niche: string,
  sub_niche: string,
  queries: string[],
): Category {
  return {
    id,
    name,
    target_market: 'fr',
    language: 'fr',
    icp,
    niche,
    sub_niche,
    queries,
    subscribers_min: 2000,
    subscribers_max: 30000,
  };
}

export const categories: Category[] = [
  // ============================================================
  // US — legacy categories (target_market='us', language='en')
  // ============================================================

  // ICP1 — Entrepreneur Creators (5K-50K)
  us('course-creators', 'Course Creators & Online Educators', 'icp1', [
    'online course creator tips',
    'how to sell online courses youtube',
    'course launch strategy',
    'teach online make money',
    'digital course business',
  ], 5000, 50000),
  us('coaches', 'Coaches (Business, Life, Career)', 'icp1', [
    'business coaching youtube channel',
    'life coach tips youtube',
    'career coaching advice',
    'executive coach youtube',
    'coaching business grow clients',
  ], 5000, 50000),
  us('consulting-agency', 'Consulting & Agency', 'icp1', [
    'marketing consultant youtube',
    'start consulting business youtube',
    'agency owner tips',
    'freelance to agency youtube',
    'social media marketing agency',
  ], 5000, 50000),
  us('digital-products', 'Digital Products & Templates', 'icp1', [
    'sell digital products online',
    'notion template creator',
    'digital product business youtube',
    'passive income digital products',
    'sell templates online',
  ], 5000, 50000),
  us('saas-founders', 'SaaS & Software Founders', 'icp1', [
    'indie hacker youtube',
    'build saas youtube',
    'software founder vlog',
    'micro saas tutorial',
    'bootstrapped startup youtube',
  ], 5000, 50000),
  us('real-estate', 'Real Estate Educators', 'icp1', [
    'real estate investing youtube',
    'real estate coaching',
    'how to invest in real estate beginner',
    'real estate agent youtube channel',
    'rental property investing',
  ], 5000, 50000),
  us('trading-finance', 'Trading & Finance Educators', 'icp1', [
    'stock trading education youtube',
    'forex trading tutorial channel',
    'crypto trading course',
    'options trading youtube',
    'day trading for beginners',
  ], 5000, 50000),
  us('health-wellness-coaches', 'Health & Wellness Coaches', 'icp1', [
    'health coach youtube',
    'wellness coaching business',
    'nutrition coaching youtube',
    'weight loss coach online',
    'holistic health youtube',
  ], 5000, 50000),
  us('ecommerce', 'E-commerce & Amazon Sellers', 'icp1', [
    'amazon fba youtube',
    'dropshipping tutorial youtube',
    'ecommerce business tips',
    'sell on etsy youtube',
    'print on demand youtube',
  ], 5000, 50000),
  us('marketing-educators', 'Marketing & Growth Educators', 'icp1', [
    'digital marketing tutorial youtube',
    'email marketing tips youtube',
    'content marketing strategy',
    'youtube growth tips for creators',
    'seo tutorial for beginners',
  ], 5000, 50000),

  // ICP2 — Established Creators (100K+)
  us('business-large', 'Business & Entrepreneurship', 'icp2', [
    'entrepreneur youtube channel',
    'business advice youtube',
    'startup founder youtube',
    'small business tips',
    'side hustle ideas youtube',
  ], 100000, 10000000),
  us('finance-large', 'Personal Finance', 'icp2', [
    'personal finance youtube',
    'financial literacy youtube',
    'money management tips',
    'investing for beginners',
    'budget tips youtube',
  ], 100000, 10000000),
  us('tech-large', 'Tech & Gadgets', 'icp2', [
    'tech review youtube channel',
    'gadget review channel',
    'best tech youtube',
    'smartphone review youtube',
    'laptop review youtube',
  ], 100000, 10000000),
  us('selfimprovement-large', 'Self-Improvement & Productivity', 'icp2', [
    'self improvement youtube',
    'productivity tips youtube',
    'personal development channel',
    'morning routine youtube',
    'habits for success youtube',
  ], 100000, 10000000),

  // ICP3 — Mid-Tier Generalists (1K-20K)
  us('fitness', 'Fitness & Home Workout', 'icp3', [
    'home workout youtube channel',
    'fitness tips youtube',
    'gym workout routine',
    'calisthenics tutorial',
    'bodybuilding youtube small channel',
  ], 1000, 20000),
  us('music-education', 'Music Education', 'icp3', [
    'guitar tutorial youtube',
    'piano lessons online',
    'music production tutorial',
    'learn drums youtube',
    'singing lessons youtube',
  ], 1000, 20000),
  us('programming', 'Programming & Dev', 'icp3', [
    'programming tutorial youtube',
    'learn python youtube',
    'web development tutorial',
    'coding bootcamp youtube',
    'javascript tutorial channel',
  ], 1000, 20000),
  us('cooking', 'Cooking & Food', 'icp3', [
    'cooking tutorial youtube',
    'easy recipes youtube channel',
    'meal prep youtube',
    'baking tutorial youtube',
    'healthy cooking youtube',
  ], 1000, 20000),
  us('photography', 'Photography & Videography', 'icp3', [
    'photography tips youtube',
    'videography tutorial',
    'camera gear review',
    'photo editing tutorial',
    'filmmaking youtube channel',
  ], 1000, 20000),
  us('art-design', 'Art & Design', 'icp3', [
    'digital art tutorial youtube',
    'graphic design youtube',
    'illustration tutorial',
    'procreate tutorial',
    'drawing tutorial youtube channel',
  ], 1000, 20000),
  us('languages', 'Language Learning', 'icp3', [
    'learn english youtube',
    'spanish lessons youtube',
    'language learning tips',
    'learn japanese youtube',
    'french lessons youtube channel',
  ], 1000, 20000),
  us('study-education', 'Study & Education', 'icp3', [
    'study tips youtube',
    'college advice youtube',
    'exam preparation tips',
    'study with me youtube',
    'medical student youtube',
  ], 1000, 20000),
  us('gaming', 'Gaming (Strategy/Educational)', 'icp3', [
    'gaming tips youtube',
    'game strategy guide',
    'esports coaching youtube',
    'game review youtube small channel',
    'retro gaming youtube',
  ], 1000, 20000),
  us('diy-crafts', 'DIY & Crafts', 'icp3', [
    'diy projects youtube',
    'woodworking youtube channel',
    'crafts tutorial youtube',
    'home improvement diy',
    '3d printing youtube',
  ], 1000, 20000),
  us('travel', 'Travel & Adventure', 'icp3', [
    'travel vlog youtube',
    'budget travel tips',
    'van life youtube',
    'travel guide youtube',
    'backpacking youtube channel',
  ], 1000, 20000),

  // ============================================================
  // FR — Chantier 2 (target_market='fr', language='fr', 2000-30000 subs)
  // All ICP1. Queries phrased in French to bias YouTube search toward
  // French-language creators (combined with relevanceLanguage='fr' at
  // search time).
  // ============================================================
  fr(
    'infopreneurs-formateurs-fr',
    'Infopreneurs & Formateurs (FR)',
    'icp1',
    'formation',
    'formateur-en-ligne',
    [
      'mes revenus de formateur en ligne',
      "comment j'ai lancé ma formation en ligne",
      'tunnel de vente formation résultats',
      "vivre de l'infopreneuriat bilan",
      'créer et vendre une formation avec systeme.io',
    ],
  ),
  fr(
    'coachs-business-mindset-fr',
    'Coachs Business & Mindset (FR)',
    'icp1',
    'coaching',
    'coach-business',
    [
      "comment j'ai lancé mon coaching en ligne",
      'trouver des clients en tant que coach',
      'vivre du coaching bilan revenus',
      'coach business indépendant stratégie',
      'accompagnement entrepreneur témoignage',
    ],
  ),
  fr(
    'rentiers-immobilier-fr',
    'Rentiers Immobilier (FR)',
    'icp1',
    'immobilier',
    'locatif-lmnp',
    [
      'mon premier investissement locatif bilan',
      'revenus location courte durée airbnb',
      'stratégie LMNP immeuble de rapport',
      'formation investissement immobilier avis',
      "comment j'ai quitté mon travail grâce à l'immobilier",
    ],
  ),
  fr(
    'freelances-independants-fr',
    'Freelances & Indépendants (FR)',
    'icp1',
    'freelance',
    'independant',
    [
      'mes revenus de freelance développeur',
      "comment j'ai quitté mon CDI freelance",
      'trouver des clients freelance LinkedIn',
      'vivre du freelance en France bilan',
      'micro entreprise auto entrepreneur conseils',
    ],
  ),
  fr(
    'marketing-digital-acquisition-fr',
    'Marketing Digital & Acquisition (FR)',
    'icp1',
    'marketing',
    'marketing-digital',
    [
      'ma stratégie marketing digital résultats',
      "copywriting français comment j'ai vendu",
      'consultant SEO freelance revenus',
      'Facebook Ads résultats clients cas pratique',
      'agence marketing digital bilan',
    ],
  ),
  fr(
    'trading-bourse-crypto-fr',
    'Trading, Bourse & Crypto (FR)',
    'icp1',
    'finance',
    'trading-investissement',
    [
      'mon portefeuille bourse PEA résultats',
      'formation trading avis résultats',
      'investir en crypto stratégie long terme',
      'bilan investissement bourse année',
      'gestion patrimoine finances personnelles méthode',
    ],
  ),
  fr(
    'ecommerce-amazon-fba-fr',
    'E-commerce & Amazon FBA (FR)',
    'icp1',
    'ecommerce',
    'amazon-fba-dropshipping',
    [
      'amazon fba france bilan revenus',
      "comment j'ai lancé ma boutique shopify",
      'dropshipping résultats combien je gagne',
      'créer sa marque ecommerce private label',
      'print on demand résultats france',
    ],
  ),
  fr(
    'consultants-experts-b2b-fr',
    'Consultants & Experts B2B (FR)',
    'icp1',
    'consulting',
    'b2b-consulting',
    [
      "consultant indépendant revenus comment j'ai",
      'personal branding LinkedIn trouver clients',
      'vendre du consulting haut de gamme méthode',
      'créer son agence digitale bilan',
      'devenir expert reconnu dans son domaine',
    ],
  ),
  fr(
    'sante-coaches-business-fr',
    'Santé — Coaches Business (FR)',
    'icp1',
    'sante-bien-etre',
    'coach-sante',
    [
      'coach sportif en ligne comment trouver des clients',
      'naturopathe vivre de son activité',
      'vendre programme nutrition en ligne',
      'thérapeute développer activité internet',
      'coach bien-être revenus en ligne bilan',
    ],
  ),
  fr(
    'saas-startup-founders-fr',
    'SaaS & Startup Founders (FR)',
    'icp1',
    'saas',
    'startup-fondateur',
    [
      'je crée mon SaaS en public',
      'indie hacker français revenus MRR',
      'lancer un produit tech sans lever de fonds',
      'no code business automatisation revenus',
      'mon side project SaaS bilan',
    ],
  ),
];

export function getCategoriesByIcp(icp: Icp): Category[] {
  return categories.filter((c) => c.icp === icp);
}

export function getCategoryById(id: string): Category | undefined {
  return categories.find((c) => c.id === id);
}

export function getCategoriesByMarket(market: TargetMarket): Category[] {
  return categories.filter((c) => c.target_market === market);
}
