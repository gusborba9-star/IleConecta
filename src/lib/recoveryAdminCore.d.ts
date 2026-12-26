export interface CandidateAccount { user_id: string; type: string; name: string | null; house_name: string | null; current_email: string | null; linked_emails: string[] }
export interface RankedCandidate extends CandidateAccount { score: number; suggested: boolean }
export function rankCandidates(d: { candidate_user_id?: string | null; candidates?: unknown; candidate_accounts: CandidateAccount[]; evaluation: { best?: { user_id?: string } } | null }): RankedCandidate[];
export function defaultAccount(list: RankedCandidate[]): string;
export function approvalProblem(list: RankedCandidate[], account: string, note: string): string | null;
