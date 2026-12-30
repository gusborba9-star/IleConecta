export const READ_RPCS: Set<string>;
export function isCoalescible(method: string | undefined, url: string): boolean;
export const SESSION_RPCS: Set<string>;
export function needsSession(url: string, headers: HeadersInit | undefined, anonKey: string | undefined): boolean;
export function createCoalescingFetch(baseFetch: typeof fetch, anonKey?: string, options?: { shareMs?: number; timeoutMs?: number }): typeof fetch;
export const SHARE_MS: number;
export const READ_TIMEOUT_MS: number;
