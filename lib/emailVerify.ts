export type VerificationStatus =
  | 'valid'
  | 'invalid'
  | 'catch-all'
  | 'unknown'
  | 'spamtrap'
  | 'abuse'
  | 'do_not_mail';

export interface VerificationResult {
  email: string;
  status: VerificationStatus;
  subStatus: string | null;
  isValid: boolean;
  freeEmail: boolean;
}

export function isZeroBounceConfigured(): boolean {
  const k = process.env.ZEROBOUNCE_API_KEY;
  return !!k && k !== 'placeholder_change_me';
}

export function shouldDiscardEmail(status: VerificationStatus): boolean {
  return (
    status === 'invalid' ||
    status === 'spamtrap' ||
    status === 'abuse' ||
    status === 'do_not_mail'
  );
}

const VALID_STATUSES: VerificationStatus[] = [
  'valid',
  'invalid',
  'catch-all',
  'unknown',
  'spamtrap',
  'abuse',
  'do_not_mail',
];

function normalizeStatus(s: string): VerificationStatus {
  const lower = s.toLowerCase();
  if ((VALID_STATUSES as string[]).includes(lower)) {
    return lower as VerificationStatus;
  }
  return 'unknown';
}

export async function verifyEmail(
  email: string,
): Promise<VerificationResult> {
  const apiKey = process.env.ZEROBOUNCE_API_KEY;
  const unknownResult: VerificationResult = {
    email,
    status: 'unknown',
    subStatus: null,
    isValid: false,
    freeEmail: false,
  };

  if (!apiKey || apiKey === 'placeholder_change_me') {
    return unknownResult;
  }

  const url = `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return unknownResult;
    const data = (await res.json()) as {
      status?: string;
      sub_status?: string;
      free_email?: boolean;
    };
    const status = normalizeStatus(data.status ?? 'unknown');
    return {
      email,
      status,
      subStatus: data.sub_status || null,
      isValid: status === 'valid',
      freeEmail: Boolean(data.free_email),
    };
  } catch {
    return unknownResult;
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyEmailBatch(
  emails: string[],
): Promise<Map<string, VerificationResult>> {
  const out = new Map<string, VerificationResult>();
  for (let i = 0; i < emails.length; i++) {
    const e = emails[i];
    out.set(e, await verifyEmail(e));
    if (i < emails.length - 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return out;
}
