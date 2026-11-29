export type Categories = { page: boolean; readApi: boolean; search: boolean; auth: boolean; write: boolean; api: boolean; publicPage: boolean };
export function classifyRequest(path: string, method: string, hasQuery?: boolean): Categories;
export function platformIp(headers: Headers, isVercel: boolean, isIP: (value: string) => number): string | null;
export function denialBody(retryAfter: number): { error: 'rate_limited'; retry_after: number };
