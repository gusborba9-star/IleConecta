// Contas candidatas de um pedido de recuperação, prontas para a decisão. O banco devolve a lista SEM ordem garantida: a tela nunca pode presumir que a primeira é a certa,
// porque os "motivos do sistema" valem só para a conta que ele comparou por inteiro (evaluation.best). Aprovar outra entrega o acesso a um homônimo.
export function rankCandidates(d) {
  const best = d?.evaluation?.best?.user_id ?? d?.candidate_user_id ?? null;
  const score = new Map((Array.isArray(d?.candidates) ? d.candidates : []).map((c) => [String(c.user_id), Number(c.id_score) || 0]));
  return (d?.candidate_accounts ?? [])
    .map((c) => ({ ...c, score: score.get(String(c.user_id)) ?? 0, suggested: c.user_id === best }))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.score - a.score);
}

/** Conta que já nasce marcada: só a que o sistema comparou. Sem ela, ninguém vem marcado e o dono escolhe. */
export const defaultAccount = (list) => list.find((c) => c.suggested)?.user_id ?? "";

/** Aprovar uma conta que não é a comparada exige explicação por escrito (fica no registro do pedido). Devolve o erro ou null. */
export function approvalProblem(list, account, note) {
  if (!account) return "Escolha ou informe a conta que será recuperada.";
  const ok = list.find((c) => c.suggested)?.user_id === account;
  if (!ok && String(note ?? "").trim().length < 10) return "Esta não é a conta que o sistema comparou. Escreva na observação como você confirmou que ela é da pessoa.";
  return null;
}
