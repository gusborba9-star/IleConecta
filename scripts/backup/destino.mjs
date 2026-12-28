// Destino do backup no Backblaze B2: tudo o que a cópia faz lá fora passa por aqui. Regras e motivos em b2.mjs.
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { criarCliente, destinoDeRemote, gravarTravado, listarVersoes } from "./storage_bytes.mjs";
import { adulteracoes, conferirBalde, conferirChave, diasDeTrava, entrar, explicar, originais, regiaoDe, venceEmDias, ARQUIVOS, CONJUNTO } from "./b2.mjs";
import { FOLGA_RELOGIO, execucaoDe, manter, nomeDosArquivos, quandoDe } from "./conjunto.mjs";

const DIA = 86400000;
/** Freio: mais que isto de uma vez não é rotina (conta tomada, bucket esvaziado): não esconde nada e avisa. */
export const freio = (total) => Math.max(20, Math.ceil(total / 4));
export async function abrirDestino(env, { papel = "copia", rede } = {}) {
  const { bucket, prefixo } = destinoDeRemote(env.BACKUP_RCLONE_REMOTE), pre = prefixo ? `${prefixo}/` : "", endpoint = env.BACKUP_DEST_ENDPOINT, id = env.BACKUP_DEST_ACCESS_KEY_ID, segredo = env.BACKUP_DEST_SECRET_ACCESS_KEY;
  const erro = (o) => (e) => { throw new Error(`${o}: ${explicar(e)}`); };
  const s3 = criarCliente({ endpoint, accessKeyId: id, secretAccessKey: segredo, region: regiaoDe(endpoint) }), sessao = await entrar({ endpoint, id, segredo }, rede).catch(erro("sessão no B2"));
  // antes de qualquer leitura do banco: chave com o mínimo e bucket com a proteção ligada. Destino mal configurado reprova aqui, não depois.
  const p = conferirChave(papel, sessao, bucket, Date.now(), { painel: env.BACKUP_CHAVE_DO_PAINEL === "true" }); if (sessao.s3 !== endpoint) p.push("é de outra região: o endereço não confere");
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
    /** Caminhos que UMA lista de arquivos usa, lida pela versão anotada. */
    async usados(nome, versao) {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: pre + nome, VersionId: versao })).catch(erro("leitura da lista de arquivos")), ps = []; for await (const c of r.Body) ps.push(c);
      return new Set(JSON.parse(Buffer.concat(ps).toString("utf8")).buckets.flatMap((b) => b.objetos.map((o) => o.destino).filter(Boolean)).map((k) => k.slice(pre.length)));
    },
    /** Arquivo que saiu da origem (conta excluída, foto trocada): escondido só quando NENHUMA cópia ainda guardada o usa e a última gravação tem 30 dias ou mais; o bucket o apaga 7 dias depois.
     *  Qualquer dúvida (lista ilegível, sumiço em massa) e nada é escondido. Uma vez por dia. Devolve { usados, escondidos, falhas, freio }. */
    async limparArquivos(agora, { liberar = false } = {}) {
      const selos = originais(await versoes("manifest/")), fica = manter([...selos.keys()], agora), listas = await versoes("storage-manifest/"), orig = originais(listas), usados = new Set();
      for (const e of [...selos.keys()].map(execucaoDe).filter((x) => x && fica(x))) { const l = orig.get(nomeDosArquivos(e)); if (!l) throw new Error("há cópia guardada sem a lista de arquivos"); for (const k of await this.usados(nomeDosArquivos(e), l.versao)) usados.add(k); }
      const arq = [...await versoes("storage/"), ...await versoes("storage-versoes/")], sumidos = (vs) => new Set(vs.filter((v) => v.marcador && v.atual).map((v) => v.chave)), ja = sumidos(arq), jaListas = sumidos(listas), todos = originais(arq);
      const fora = [...todos].filter(([k, v]) => !usados.has(k) && !ja.has(k) && Math.max(...v.todas.map((x) => x.quando)) <= agora.getTime() - 30 * DIA).map(([k]) => k), velhas = [...orig.keys()].filter((k) => { const e = execucaoDe(k); return e && Number.isFinite(quandoDe(e)) && !fica(e) && quandoDe(e) <= agora.getTime() - 30 * DIA && !jaListas.has(k); });
      if (fora.length > freio(todos.size) && !liberar) return { usados, escondidos: 0, falhas: 0, freio: fora.length };
      let escondidos = 0, falhas = 0; for (const k of [...fora, ...velhas]) try { await sessao.esconder(pre + k); escondidos++; } catch { falhas++; } return { usados, escondidos, falhas, freio: 0 };
    },
    /** Só contagens: o log é público. `usados`: o que as cópias guardadas (ou, entre as limpezas diárias, a de agora) usam; escondido fora disso é a limpeza. */
    async vigiar(agora, usados = null) {
      const vs = (await Promise.all([...CONJUNTO, ...ARQUIVOS].map(versoes))).flat(), fica = manter([...originais(vs).keys()], agora);
      const vencida = (k) => execucaoDe(k) !== null && !fica(execucaoDe(k)), r = adulteracoes(vs, (k) => (k.startsWith("storage-manifest/") || CONJUNTO.some((x) => k.startsWith(x)) ? vencida(k) : usados !== null && !usados.has(k))); const futuras = new Set(vs.map((v) => execucaoDe(v.chave)).filter((e) => e && quandoDe(e) > agora.getTime() + FOLGA_RELOGIO));
      return { sobrepostas: r.sobrepostas.length, escondidas: r.escondidas.length, futuras: futuras.size };
    },
  };
}
