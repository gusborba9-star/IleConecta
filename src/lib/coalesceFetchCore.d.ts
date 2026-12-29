export const READ_RPCS: Set<string>;
export function isCoalescible(method: string | undefined, url: string): boolean;
export const SESSION_RPCS: Set<string>;
export function needsSession(url: string, headers: HeadersInit | undefined, anonKey: string | undefined): boolean;
export function createCoalescingFetch(baseFetch: typeof fetch, anonKey?: string): typeof fetch;
