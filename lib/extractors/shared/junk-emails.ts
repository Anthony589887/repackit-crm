export const JUNK_EMAIL_LOCAL_PARTS: ReadonlySet<string> = new Set<string>([
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'bounces',
  'notification',
  'notifications',
  'automated',
  'auto',
  'wordpress',
  'admin',
  'webmaster',
  'hostmaster',
  'abuse',
  'security',
  'unsubscribe',
  'newsletter',
  'marketing',
  'mailerlite',
  'sendgrid',
  'mailgun',
  'amazonses',
  'noreply-pmm',
]);

export const JUNK_EMAIL_DOMAINS_CONTAINS: readonly string[] = [
  'cdn',
  'sentry.io',
  'datadog',
  'cloudfront',
  'akamai',
  // Hosting platforms (their @ inboxes are sales/support, not creators)
  'wix.com',
  'squarespace',
  'cloudflare',
  'godaddy',
  'hostgator',
  'bluehost',
  'siteground',
];

// Substrings that indicate a placeholder / template email rather than a
// real address. These are matched against the FULL email string.
export const JUNK_EMAIL_FULL_CONTAINS: readonly string[] = [
  'youremail',
  'yourname@',
  'your-email',
  'name@email',
  'name@domain',
  'mail@mail',
  'email@email',
  '@yourdomain',
  'test@test',
  'user@domain',
];

export function isJunkEmail(email: string): boolean {
  const lower = email.toLowerCase().trim();
  const atIdx = lower.indexOf('@');
  if (atIdx <= 0 || atIdx === lower.length - 1) return true;
  const local = lower.slice(0, atIdx);
  const domain = lower.slice(atIdx + 1);
  if (JUNK_EMAIL_LOCAL_PARTS.has(local)) return true;
  for (const pattern of JUNK_EMAIL_DOMAINS_CONTAINS) {
    if (domain.includes(pattern)) return true;
  }
  for (const sub of JUNK_EMAIL_FULL_CONTAINS) {
    if (lower.includes(sub)) return true;
  }
  return false;
}
