export interface FirstStepsData { slug: string | null; avatar: string | null; cover: string | null; about: string | null; services: number; bookable: number; events: number; hours: number; charges: boolean; assistant: boolean; followers: number }
export interface FirstStep { id: string; done: boolean; title: string; text: string; action: string; to: string | null }
export function firstSteps(d: FirstStepsData | null, o: { ownerId: string; payments?: boolean; assistantReplies?: number }): FirstStep[] | null;
export function progress(steps: FirstStep[]): { done: number; total: number; next: FirstStep | null };
export function readState(id: string, st?: Pick<Storage, "getItem">): "ok" | "fechado" | null;
export function writeState(id: string, v: "ok" | "fechado", st?: Pick<Storage, "setItem">): void;
