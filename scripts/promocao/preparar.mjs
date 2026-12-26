// Prepara UMA etapa da promoção do banco: confere a lista branca e o sha256 de cada arquivo e entrega, na ordem, o que aplicar, como conferir e como voltar.
// Não conecta em lugar nenhum e não aplica nada. A aplicação continua exigindo autorização do proprietário, um arquivo por vez.
//   node scripts/promocao/preparar.mjs P4 [pasta]      sem pasta: só mostra o roteiro
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const raiz = new URL("../../", import.meta.url).pathname, MIG = join(raiz, "supabase/migrations"), ROLL = join(raiz, "supabase/rollback"), OPS = join(raiz, "supabase/ops");
export const PLANO = JSON.parse(readFileSync(new URL("./plano.json", import.meta.url), "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");

/** Devolve o roteiro da etapa ou lança com o motivo. `ler` é trocado nos testes. */
export function preparar(etapa, { plano = PLANO, listar = readdirSync, ler = readFileSync } = {}) {
  const e = plano.etapas.find((x) => x.etapa === etapa); if (!e) throw new Error(`etapa desconhecida: ${etapa}. Use ${plano.etapas.map((x) => x.etapa).join(", ")}`);
  const proibida = plano.etapas.flatMap((x) => x.migrations).find((n) => plano.proibidas.includes(n)); if (proibida) throw new Error(`a ${proibida} é proibida e não pode estar no plano`);
  const um = (dir, n, o) => { const l = listar(dir).filter((f) => f.startsWith(`${n}_`) && f.endsWith(".sql")); if (l.length !== 1) throw new Error(`${o} da ${n}: esperado 1 arquivo, há ${l.length}`); return l[0]; };
  return { ...e, passos: e.migrations.map((n, i) => {
    const arquivo = um(MIG, n, "migration"), h = sha(ler(join(MIG, arquivo))); if (h !== plano.sha256[n]) throw new Error(`PARE: o conteúdo da ${n} não é o aprovado (${h.slice(0, 16)} em vez de ${String(plano.sha256[n]).slice(0, 16)})`);
    return { ordem: i + 1, migration: n, arquivo, sha256: h, reversao: um(ROLL, n, "reversão") };
  }) };
}
export function roteiro(r) {
  return [`# ${r.etapa}`, "", `Exige antes: ${r.exige}.`, "", "1. `promocao_estado.sql`: todas as linhas `ok`. Guardar a saída.",
    ...r.passos.map((p) => `${p.ordem + 1}. Aplicar \`${p.arquivo}\` inteiro e sozinho (sha256 ${p.sha256.slice(0, 16)}).`),
    `${r.passos.length + 2}. \`promocao_estado.sql\` de novo: todas as linhas \`ok\` e a etapa concluída é ${r.etapa}.${r.etapa === "P8" ? " Publicar `payments` e rodar `p8_poscheck.sql`." : ""}`,
    "", `Qualquer linha \`false\`: PARE. Voltar na ordem inversa: ${[...r.passos].reverse().map((p) => `\`${p.reversao}\``).join(", ")}.`, ""].join("\n");
}
if (process.argv[1]?.endsWith("preparar.mjs")) {
  try {
    const r = preparar(process.argv[2]), t = roteiro(r), dir = process.argv[3]; console.log(t);
    if (dir) { mkdirSync(join(dir, "reversao"), { recursive: true }); for (const p of r.passos) { copyFileSync(join(MIG, p.arquivo), join(dir, `${p.ordem}-${p.arquivo}`)); copyFileSync(join(ROLL, p.reversao), join(dir, "reversao", p.reversao)); } copyFileSync(join(OPS, "promocao_estado.sql"), join(dir, "0-promocao_estado.sql")); writeFileSync(join(dir, "ROTEIRO.md"), t); console.log(`pacote em ${dir}`); }
  } catch (e) { console.log(`::error::${e.message}`); process.exit(1); }
}
