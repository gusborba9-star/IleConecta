import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalProblem, defaultAccount, rankCandidates } from "../src/lib/recoveryAdminCore.js";
const conta = (user_id) => ({ user_id, type: "cliente", name: "Lia Cliente", house_name: null, current_email: `${user_id}@x.test`, linked_emails: [] });
const pedido = { candidate_user_id: "certa", candidates: [{ user_id: "certa", id_score: 1 }, { user_id: "outra", id_score: 0.8 }, { user_id: "terceira", id_score: 0.9 }], evaluation: { best: { user_id: "certa" } }, candidate_accounts: [conta("outra"), conta("terceira"), conta("certa")] };

test("homônimos: vem marcada só a conta que o sistema comparou, em qualquer ordem que o banco devolva", () => {
  for (const ordem of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]]) {
    const l = rankCandidates({ ...pedido, candidate_accounts: ordem.map((i) => pedido.candidate_accounts[i]) });
    assert.equal(defaultAccount(l), "certa");
    assert.deepEqual(l.map((c) => c.user_id), ["certa", "terceira", "outra"]);
  }
});
test("sem conta comparada, nenhuma vem marcada", () => {
  const l = rankCandidates({ ...pedido, candidate_user_id: null, evaluation: null });
  assert.equal(defaultAccount(l), "");
  assert.match(approvalProblem(l, "", ""), /Escolha/);
});
test("aprovar outra conta só com explicação escrita", () => {
  const l = rankCandidates(pedido);
  assert.equal(approvalProblem(l, "certa", ""), null);
  assert.match(approvalProblem(l, "outra", ""), /não é a conta que o sistema comparou/);
  assert.match(approvalProblem(l, "conta-de-fora", "curta"), /não é a conta/);
  assert.equal(approvalProblem(l, "outra", "Conferido por chamada com a pessoa"), null);
});
