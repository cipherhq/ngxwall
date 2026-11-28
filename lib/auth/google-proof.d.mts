type User = { id: string; email?: string; identities?: Array<{ provider: string; user_id: string; identity_data?: { [key: string]: unknown } }> };
export function verifyGoogleProof(token: string | null | undefined, user: User | null | undefined, fetcher?: typeof fetch): Promise<boolean>;
export function isOAuthSession(claims: { amr?: unknown } | null | undefined): boolean;
export function googleOnlySettings(settings: unknown): boolean;
export function verifyGoogleOnlySettings(url: string | undefined, key: string | undefined, fetcher?: typeof fetch): Promise<boolean>;
