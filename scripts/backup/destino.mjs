// Destino do backup no Backblaze B2: tudo o que a cópia faz lá fora passa por aqui. Regras e motivos em b2.mjs.
import { criarCliente, destinoDeRemote, gravarTravado, listarVersoes } from "./storage_bytes.mjs";
import { adulteracoes, conferirBalde, conferirChave, diasDeTrava, entrar, explicar, originais, regiaoDe, venceEmDias, ARQUIVOS, CONJUNTO } from "./b2.mjs";
import { FOLGA_RELOGIO, execucaoDe, manter, quandoDe } from "./conjunto.mjs";

export async function abrirDestino(env, { papel = "copia", rede } = {}) {
  const { bucket, prefixo } = destinoDeRemote(env.BACKUP_RCLONE_REMOTE), pre = prefixo ? `${prefixo}/` : "", endpoint = env.BACKUP_DEST_ENDPOINT, id = env.BACKUP_DEST_ACCESS_KEY_ID, segredo = env.BACKUP_DEST_SECRET_ACCESS_KEY;
  const erro = (o) => (e) => { throw new Error(`${o}: ${explicar(e)}`); };
  const s3 = criarCliente({ endpoint, accessKeyId: id, secretAccessKey: segredo, region: regiaoDe(endpoint) }), sessao = await entrar({ endpoint, id, segredo }, rede).catch(erro("sessão no B2"));
  // antes de qualquer leitura do banco: chave com o mínimo e bucket com a proteção ligada. Destino mal configurado reprova aqui, não depois.
  const p = conferirChave(papel, sessao, bucket); if (sessao.s3 !== endpoint) p.push("é de outra região: o endereço não confere");
  if (p.length) throw new Error(`chave do destino recusada: ${p.join("; ")}`);
  const vence = venceEmDias(sessao); if (vence !== null && vence < 30) console.log(`::warning::a chave do destino vence em ${vence} dia(s): criar outra com scripts/backup/nuvem/criar_b2.mjs chaves`);
  if (papel === "copia") { const b = conferirBalde("copia", await sessao.balde(bucket).catch(erro("configuração do bucket")), prefixo); if (b.length) throw new Error(`bucket do backup recusado: ${b.join("; ")}`); }
  const versoes = async (pasta) => (await listarVersoes(s3, bucket, pre + pasta).catch(erro("listagem do destino"))).map((v) => ({ ...v, chave: v.chave.slice(pre.length) }));
  return {
    s3, bucket, prefixo, versoes,
    /** Caminhos com conteúdo de uma pasta, inclusive os escondidos por fora. */
    caminhos: async (pasta) => [...originais(await versoes(pasta)).keys()],
    enviar: (caminho, corpo, { agora, primeiroDoDia = false }) => gravarTravado(s3, { Bucket: bucket, Key: pre + caminho, corpo, agora, dias: diasDeTrava(caminho, primeiroDoDia) }).catch(erro(`envio (${caminho.split("/")[0]})`)),
    esconder: (caminho) => sessao.esconder(pre + caminho),
    /** Só contagens: o log é público. */
    async vigiar(agora) {
      const vs = (await Promise.all([...CONJUNTO, ...ARQUIVOS].map(versoes))).flat(), fica = manter([...originais(vs).keys()], agora);
      const r = adulteracoes(vs, (k) => CONJUNTO.some((x) => k.startsWith(x)) && execucaoDe(k) !== null && !fica(execucaoDe(k))); const futuras = new Set(vs.map((v) => execucaoDe(v.chave)).filter((e) => e && quandoDe(e) > agora.getTime() + FOLGA_RELOGIO));
      return { sobrepostas: r.sobrepostas.length, escondidas: r.escondidas.length, futuras: futuras.size };
    },
  };
}
