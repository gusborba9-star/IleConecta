export type ContentTable = "posts" | "post_comments" | "services" | "events" | "houses";
export const CONTENT_REASONS: { id: string; label: string }[];
export const CONTENT_LABEL: Record<string, string>;
export function reasonLabel(id: string): string;
export function validateContentReport(v: { reason: string; details: string }): string | null;
export function asSupportCase(v: { table: ContentTable; id: string; reason: string; details: string; excerpt?: string; path: string }): { kind: string; title: string; description: string };
