// Regras do destino Backblaze B2, sem biblioteca de terceiros: endereço, permissões de cada chave, configuração do bucket, prazos de trava, sinais de adulteração e erros.
// Como o B2 apaga (documentação oficial, 25/12/2026), e por que isto muda o desenho em relação a um S3 comum:
//  - todo bucket guarda versões. Apagar "pelo nome" só ESCONDE o arquivo (marcador): a versão continua lá. Apagar de verdade exige informar a versão e a permissão deleteFiles;
//  - quem grava também consegue ESCONDER e gravar outra versão por cima (writeFiles cobre b2_hide_file). Por isso a restauração nunca confia no "arquivo atual": baixa pela VERSÃO anotada no selo;
//  - a chave do backup NÃO tem deleteFiles nem bypassGovernance: a limpeza esconde o conjunto vencido e a regra do próprio bucket apaga dias depois (há prazo para desfazer);
//  - a trava (Object Lock, COMPLIANCE) é por versão. Nem o dono da conta a retira antes do prazo, então o prazo tem teto aqui (TRAVA_MAX_DIAS).
// sem hífen no da cópia: o painel do B2, no celular do proprietário, recusou nome com hífen (28/12)
export const COPIA = "ileconectabackup2026", EVIDENCIAS = "ileconectaevidencias2026";
export const TRAVA_MODO = "COMPLIANCE", TRAVA_MAX_DIAS = 30, RENOVAR_ABAIXO_DIAS = 20;
const DIA = 86400000, ENDERECO = /^https:\/\/s3\.([a-z]{2}-[a-z]+-\d{3})\.backblazeb2\.com$/, LOCAL = /^http:\/\/127\.0\.0\.1:\d+$/, API = /^https:\/\/api\d*\.backblazeb2\.com$/;

export const enderecoValido = (e) => ENDERECO.test(String(e ?? ""));
/** A região faz parte do endereço; não é uma configuração à parte. 127.0.0.1 é só o emulador dos testes. */
export function regiaoDe(endpoint) {
  const m = ENDERECO.exec(String(endpoint ?? "")); if (m) return m[1];
  if (LOCAL.test(String(endpoint ?? ""))) return "us-east-1";
  throw new Error("endereço do destino inválido: esperado https://s3.<região>.backblazeb2.com, sem barra nem bucket no fim");
}

// ---- permissões: o que cada chave precisa ter; qualquer outra coisa que não seja leitura de configuração é excesso e reprova ----
const INOFENSIVAS = ["listBuckets", "listAllBucketNames", "readBuckets", "readBucketEncryption", "readBucketRetentions", "readBucketReplications", "readBucketNotifications", "readBucketLogging", "readFileRetentions", "readFileLegalHolds"];
export const CHAVES = {
  copia: ["listBuckets", "readBucketRetentions", "listFiles", "readFiles", "writeFiles", "readFileRetentions", "writeFileRetentions"],
  leitura: ["listFiles", "readFiles"],
  evidencia: ["listBuckets", "listFiles", "readFiles", "writeFiles"],
  evidencia_leitura: ["listFiles", "readFiles"],
};
/** Chave criada no PAINEL do B2 (sem terminal): só existem três tipos prontos, e "Read and Write" traz também apagar, mexer na configuração do próprio bucket e furar trava GOVERNANCE (visto em 28/12).
 *  É aceita porque o que protege a cópia é a trava COMPLIANCE por versão, que nenhuma permissão retira: provado no B2 real (execução 52216844526) e por ataque em verify_backup_painel.mjs.
 *  O que se perde: o que já está FORA da trava pode ser apagado antes da hora. Continua proibido tudo que alcance a conta ou outro bucket. */
const PODE_LER = /^(read|list)[A-Z]\w*$/, DA_CONTA = ["listKeys", "writeKeys", "deleteKeys", "deleteBuckets"];
export const doPainel = (papel, c) => !DA_CONTA.includes(c) && (PODE_LER.test(c) || c === "shareFiles" || (papel !== "leitura" && papel !== "evidencia_leitura" && (["deleteFiles", "bypassGovernance", "writeBuckets"].includes(c) || /^write(File|Bucket)[A-Z]\w*$/.test(c))));
/** Compara a chave com o papel dela. Devolve os problemas (nomes de permissão, nunca valores); vazio = privilégio mínimo. */
export function conferirChave(papel, sessao, bucket, agora = Date.now(), { painel = false } = {}) {
  const p = [], tem = new Set(sessao.capacidades), falta = CHAVES[papel].filter((c) => !tem.has(c)), sobra = [...tem].filter((c) => !CHAVES[papel].includes(c) && !INOFENSIVAS.includes(c) && !(painel && doPainel(papel, c)));
  if (falta.length) p.push(`falta permissão: ${falta.join(", ")}`);
  if (sobra.length) p.push(`permissão a mais: ${sobra.sort().join(", ")}`);
  if (sessao.buckets.length !== 1 || sessao.buckets[0].name !== bucket) p.push(sessao.buckets.length ? "não está restrita só ao bucket certo" : "vale para todos os buckets da conta");
  if (sessao.prefixo) p.push("está limitada a um prefixo");
  if (sessao.expira && sessao.expira <= agora) p.push("está vencida");
  return p;
}
export const venceEmDias = (sessao, agora = Date.now()) => (sessao.expira ? Math.floor((sessao.expira - agora) / DIA) : null);

// ---- configuração do bucket ----
export const CONJUNTO = ["db/", "schema/", "complementos/", "manifest/"], ARQUIVOS = ["storage/", "storage-versoes/", "storage-manifest/"];
const casa = (regra, prefixo) => prefixo.startsWith(regra.fileNamePrefix) || regra.fileNamePrefix.startsWith(prefixo);
/** O bucket do backup precisa: privado, trava ligada, apagar sozinho SÓ o que a limpeza escondeu (7 dias depois, tempo para desfazer), e nunca esconder nada sozinho (backup parado não pode apagar a última cópia). */
export function conferirBalde(papel, b, prefixo = "") {
  const p = [], pre = prefixo ? `${prefixo}/` : "", regras = b?.lifecycleRules ?? [];
  if (!b) return ["não encontrado"];
  if (b.bucketType !== "allPrivate") p.push("não é privado");
  if (regras.some((r) => r.daysFromUploadingToHiding != null)) p.push("tem regra que esconde arquivos por idade: com o backup parado, a última cópia sumiria");
  const apaga = (x) => regras.filter((r) => r.daysFromHidingToDeleting != null && casa(r, pre + x));
  if (papel === "copia") {
    const t = b.fileLockConfiguration; if (!t?.isClientAuthorizedToRead) p.push("não foi possível ler se a trava está ligada"); else {
      if (t.value?.isFileLockEnabled !== true) p.push("está sem a trava contra exclusão (Object Lock)");
      const d = t.value?.defaultRetention, dias = d?.period ? d.period.duration * (d.period.unit === "years" ? 365 : 1) : 0; if (dias > TRAVA_MAX_DIAS) p.push(`trava padrão do bucket acima de ${TRAVA_MAX_DIAS} dias: não teria como desfazer`);
    }
    for (const x of [...CONJUNTO, ...ARQUIVOS]) { const r = apaga(x); if (!r.length) p.push(`falta a regra que apaga o que foi escondido em ${x}`); else if (r.some((y) => y.daysFromHidingToDeleting < 7)) p.push(`a regra de ${x} apaga antes de 7 dias: sem tempo para desfazer`); }
  } else for (const x of ["execucoes/", "restauracoes/", "rpo/"]) if (apaga(x).length) p.push(`há regra que apaga em ${x}`);
  return p;
}

// ---- trava ----
/** Dias de trava de cada coisa. O primeiro conjunto do dia é o que a limpeza guarda por 30 dias, então é travado por 30; os demais, por 2 (vivem 48 h). */
export function diasDeTrava(caminho, primeiroDoDia = false) {
  if (ARQUIVOS.some((x) => caminho.startsWith(x))) return 30;
  if (CONJUNTO.some((x) => caminho.startsWith(x))) return primeiroDoDia ? 30 : 2;
  throw new Error("pasta sem prazo de trava definido");
}
export function travaAte(agora, dias) {
  if (!Number.isInteger(dias) || dias < 1 || dias > TRAVA_MAX_DIAS) throw new Error(`prazo de trava fora do permitido (1 a ${TRAVA_MAX_DIAS} dias)`);
  return new Date(Math.floor(agora.getTime() / 1000) * 1000 + dias * DIA);
}
export const precisaRenovar = (ate, agora) => !(Date.parse(ate) - agora.getTime() >= RENOVAR_ABAIXO_DIAS * DIA);

// ---- versões: { chave, versao, etag, tamanho, marcador, atual, quando } ----
/** Primeira versão com conteúdo de cada chave: este código nunca regrava uma chave existente, então o que veio depois não é dele. A API lista da mais nova para a mais velha: no mesmo horário, vale a última listada. */
export function originais(versoes) {
  const m = new Map(); for (const v of versoes) if (!v.marcador) { const a = m.get(v.chave) ?? []; a.push(v); m.set(v.chave, a); }
  return new Map([...m].map(([k, l]) => { l.reverse().sort((a, b) => a.quando - b.quando); return [k, { ...l[0], todas: l }]; }));
}
/** Sinais de que alguém com a chave de gravação mexeu nas cópias: conteúdo diferente por cima, ou arquivo escondido que devia estar à vista. `podeEsconder(chave)` diz o que a limpeza já podia ter escondido. */
export function adulteracoes(versoes, podeEsconder) {
  const por = new Map(); for (const v of versoes) { const a = por.get(v.chave) ?? []; a.push(v); por.set(v.chave, a); }
  const r = { sobrepostas: [], escondidas: [] };
  for (const [k, l] of por) {
    if (new Set(l.filter((v) => !v.marcador).map((v) => v.etag)).size > 1) r.sobrepostas.push(k);   // mesma soma = reenvio automático depois de queda de rede, inofensivo
    if (l.some((v) => v.marcador) && l.some((v) => !v.marcador) && !podeEsconder(k)) r.escondidas.push(k);
  }
  return r;
}

// ---- erros: 403 de limite diário não é 403 de permissão ----
export function classificar(e) {
  const s = e?.$metadata?.httpStatusCode ?? e?.status, t = `${e?.name ?? ""} ${e?.Code ?? ""} ${e?.code ?? ""} ${e?.message ?? ""}`;
  if (/cap[ _]?exceeded/i.test(t)) return "limite";
  if (/access_denied/.test(t)) return "permissao";   // a API nativa usa 401 também para arquivo travado
  if (s === 401 || /InvalidAccessKeyId|SignatureDoesNotMatch|bad_auth_token|expired_auth_token|unauthorized/i.test(t)) return "credencial";
  if (s === 403 || /AccessDenied/i.test(t)) return "permissao";
  if (!s && /ENOTFOUND|EAI_AGAIN/.test(t)) return "indisponivel";   // "ENOTFOUND" é endereço sem resposta, não arquivo ausente
  if (s === 404 || /NoSuch(Key|Bucket|Version)|NotFound/i.test(t)) return "ausente";
  if (s === 429 || s === 503 || /SlowDown|TooManyRequests/i.test(t)) return "ocupado";
  if (s >= 500 || /ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|TimeoutError|socket|fetch failed/i.test(t)) return "indisponivel";
  return "outro";
}
const TEXTO = { limite: "limite diário da conta atingido (no B2 zera à meia-noite UTC; rever em Caps & Alerts)", credencial: "chave recusada: vencida, apagada ou copiada errada", permissao: "a chave não tem permissão para isto", ausente: "não existe no armazenamento", ocupado: "armazenamento ocupado mesmo depois de várias tentativas", indisponivel: "armazenamento fora do ar ou sem rede" };
export function explicar(e) { const c = classificar(e); return TEXTO[c] ? `${TEXTO[c]} (${String(e?.message ?? "").slice(0, 120)})` : String(e?.message ?? e).slice(0, 200); }

// ---- API nativa: só o que a API S3 não oferece (permissões da própria chave, regras do bucket, esconder só com writeFiles) ----
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function pedir(url, opcoes, { fetch: f = globalThis.fetch, tentativas = 5, base = 500 } = {}) {
  for (let i = 1; ; i++) {
    let erro, espera = base * 2 ** (i - 1);
    try {
      const r = await f(url, { ...opcoes, redirect: "error", signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.json();
      const c = await r.json().catch(() => ({})); erro = Object.assign(new Error(String(c.message ?? `HTTP ${r.status}`).slice(0, 160)), { status: r.status, code: c.code });
      const depois = Number(r.headers.get("retry-after")); if (depois > 0) espera = Math.min(depois, 30) * 1000;
    } catch (e) { erro = e; if (e.cause?.code) erro.code ??= e.cause.code; }
    if (i >= tentativas || !["ocupado", "indisponivel"].includes(classificar(erro))) throw erro;
    await pausa(espera);
  }
}
/** Abre a sessão da chave. O endereço devolvido só é aceito se for do próprio B2: o passe da sessão nunca vai para outro lugar. */
export async function entrar({ endpoint, id, segredo }, rede) {
  // sem endereço: preparação da conta (criar_b2.mjs), quando a região ainda não é conhecida
  if (endpoint !== undefined) regiaoDe(endpoint); const local = LOCAL.test(endpoint ?? ""), casaApi = local ? endpoint : "https://api.backblazeb2.com";
  const r = await pedir(`${casaApi}/b2api/v4/b2_authorize_account`, { headers: { Authorization: `Basic ${Buffer.from(`${id}:${segredo}`).toString("base64")}` } }, rede), a = r.apiInfo?.storageApi;
  if (!a?.allowed || !Array.isArray(a.allowed.capabilities)) throw new Error("resposta inesperada do B2 ao abrir a sessão");
  if (!(local ? a.apiUrl === endpoint : API.test(a.apiUrl))) throw new Error("o B2 devolveu um endereço desconhecido: recusado");
  const chamar = (op, corpo) => pedir(`${a.apiUrl}/b2api/v4/${op}`, { method: "POST", headers: { Authorization: r.authorizationToken, "Content-Type": "application/json" }, body: JSON.stringify(corpo) }, rede);
  return {
    capacidades: a.allowed.capabilities, buckets: a.allowed.buckets ?? [], prefixo: a.allowed.namePrefix ?? null, s3: a.s3ApiUrl, expira: r.applicationKeyExpirationTimestamp ?? null,
    balde: async (nome) => (await chamar("b2_list_buckets", { accountId: r.accountId, bucketName: nome })).buckets?.find((b) => b.bucketName === nome) ?? null,
    // só para criar_b2.mjs, com a chave mestra digitada pelo proprietário; nenhuma chave do sistema tem permissão para estas
    criarBalde: (c) => chamar("b2_create_bucket", { accountId: r.accountId, bucketType: "allPrivate", ...c }), criarChave: (c) => chamar("b2_create_key", { accountId: r.accountId, ...c }), apagarVersao: (fileName, fileId) => chamar("b2_delete_file_version", { fileName, fileId }), apagarChave: (applicationKeyId) => chamar("b2_delete_key", { applicationKeyId }), apagarBalde: (bucketId) => chamar("b2_delete_bucket", { accountId: r.accountId, bucketId }),
    regras: (b, lifecycleRules) => chamar("b2_update_bucket", { accountId: r.accountId, bucketId: b.bucketId, lifecycleRules, ifRevisionIs: b.revision }),
    esconder: (fileName) => chamar("b2_hide_file", { bucketId: (a.allowed.buckets ?? [])[0]?.id, fileName }),
  };
}
