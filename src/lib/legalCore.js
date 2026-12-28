// Textos de aceite versionados. Rascunho: precisa de revisão jurídica antes de os pagamentos serem ligados.
// Ao mudar qualquer texto, mude também LEGAL_VERSION: cada aceite do usuário guarda a versão que ele viu.
export const LEGAL_VERSION = "2026-12-rascunho-24";

/** Versões em ordem. Uma versão fora desta lista conta como antiga. */
export const LEGAL_VERSION_HISTORY = ["2026-10-rascunho-1", "2026-10-rascunho-2", "2026-11-rascunho-3", "2026-11-rascunho-4", "2026-11-rascunho-5", "2026-11-rascunho-6", "2026-11-rascunho-7", "2026-11-rascunho-8", "2026-11-rascunho-9", "2026-11-rascunho-10", "2026-11-rascunho-11", "2026-11-rascunho-12", "2026-11-rascunho-13", "2026-11-rascunho-14", "2026-11-rascunho-15", "2026-11-rascunho-16", "2026-11-rascunho-17", "2026-11-rascunho-18", "2026-11-rascunho-19", "2026-11-rascunho-20", "2026-11-rascunho-21", "2026-11-rascunho-22", "2026-11-rascunho-23", "2026-12-rascunho-24"];

/**
 * Versão mínima que cada documento exige. Modelo definido pelo advogado (2026-11-25), que substitui o de 2026-11-24:
 * - mudança LEVE (ortografia, texto mais claro, visual): publica a versão nova quieto, sem aviso e sem pedir nada (este número NÃO sobe);
 * - mudança IMPORTANTE (regra de dinheiro, dado novo, recurso novo, direito ou dever): sobe este número. Ninguém é travado: aparece um
 *   aviso na Home ("Ler e aceitar agora" / "Fechar / Ver depois") e o aceite na versão vigente é pedido só ao fechar uma NOVA compra,
 *   venda (publicar oferta paga) ou assinatura (autorizar a cobrança do plano), gravando versão, data e IP.
 * - sem bloqueio na entrada: quem já aceitou (em qualquer versão) entra, vê a reunião e o histórico normalmente.
 * A tela cheia de aceite (TermsGate) aparece apenas para quem NUNCA aceitou. Para não depender de memória, o teste
 * tests/legal-hash.test.mjs compara a impressão digital dos textos com tests/fixtures/legal-hash.json e falha se o texto mudar sem
 * uma decisão explícita: importante = subir o mínimo aqui; leve = apenas atualizar a impressão digital.
 */
export const DOC_MIN_VERSION = {
  termos_cliente: "2026-11-rascunho-23",
  termos_casa: "2026-11-rascunho-23",
};

export const CONSENT_DOCS = {
  termos_cliente: {
    text:
      "Li e concordo com os Termos de Uso do cliente e a Política de Privacidade, que incluem as regras de cancelamento e reembolso de rituais e serviços. Compreendo que o Ilê Conecta atua exclusivamente como plataforma intermediária entre clientes e casas espirituais, e que o pagamento é processado por instituição de pagamento parceira.",
    links: ["termos-do-cliente", "privacidade-lgpd", "eventos-e-taxas"],
  },
  dados_sensiveis: {
    text:
      "Autorizo, de forma livre, informada e inequívoca, o Ilê Conecta a tratar os dados e as informações que eu fornecer sobre minha convicção religiosa ou necessidades espirituais, somente para viabilizar a contratação, a realização e a comunicação dos serviços com as casas espirituais, incluindo atendimentos e reuniões por áudio e vídeo, conforme a Política de Privacidade.",
    links: ["privacidade-lgpd"],
  },
  termos_casa: {
    text:
      "Li e aceito os Termos de Uso da Casa Espiritual: cadastro como pessoa física ou jurídica, recebimento direto na minha conta de pagamento (a tarifa do processador de pagamento é cobrada de mim), comissão da plataforma de 15% sobre rituais e 4% sobre serviços, reembolso integral devolvido a partir da minha conta em caso de cancelamento antes do início ou falha na entrega, responsabilidade pelos meus tributos, proibição de prometer resultado garantido, as regras de assinatura e cobrança recorrente dos planos (cobrança automática só com a minha autorização no cartão, tolerância e suspensão em caso de falha, reajuste com aviso de 30 dias e arrependimento de 7 dias no primeiro pagamento do plano), a isenção de responsabilidade da plataforma sobre a natureza religiosa e espiritual dos serviços e as regras de divulgação e ética dos anúncios.",
    links: ["termos-da-casa", "eventos-e-taxas"],
  },
};

/** Documentos exigidos em cada situação. */
export const CHECKOUT_DOCS = {
  ritual: ["termos_cliente", "dados_sensiveis"],
  servico: ["termos_cliente", "dados_sensiveis"],
};

/**
 * Aceite único. Os Termos são obrigatórios para usar a plataforma; a autorização de dados sensíveis é oferecida na mesma tela,
 * em caixa separada e opcional (consentimento tem de ser livre: sem marcar, a pessoa entra e a autorização só é pedida ao contratar).
 */
export const REQUIRED_DOCS = {
  cliente: ["termos_cliente"],
  casa: ["termos_casa"],
};
export const OPTIONAL_DOCS = {
  cliente: ["dados_sensiveis"],
  casa: [],
};

const accountKey = (accountType) => (accountType === "commercial" ? "casa" : "cliente");

/**
 * Situação de um documento, a partir dos registros de aceite da pessoa (em qualquer ordem):
 * "ok" (aceito na versão vigente), "old" (aceito numa versão antiga: só gera o aviso na Home e o pedido na próxima compra, venda ou assinatura), "never" (nunca aceitou)
 * ou "withdrawn" (retirou a autorização; só vale para dados sensíveis e não é cobrada de novo na entrada).
 */
export function consentStatus(rows, doc, version) {
  const keys = doc === "dados_sensiveis" ? ["dados_sensiveis", "dados_sensiveis_retirada"] : [doc];
  const mine = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && keys.includes(r.doc_key))
    .sort((a, b) => String(b.accepted_at ?? "").localeCompare(String(a.accepted_at ?? "")));
  const last = mine[0];
  if (!last) return { status: "never" };
  if (last.doc_key === "dados_sensiveis_retirada") return { status: "withdrawn", at: last.accepted_at };
  const required = DOC_MIN_VERSION[doc] ?? version;
  const rank = (v) => LEGAL_VERSION_HISTORY.indexOf(v);
  const ok = last.doc_version === required || (rank(last.doc_version) >= 0 && rank(required) >= 0 && rank(last.doc_version) >= rank(required));
  return { status: ok ? "ok" : "old", version: last.doc_version, at: last.accepted_at };
}

const pending = (rows, doc, version) => consentStatus(rows, doc, version).status === "never";

/**
 * O que a tela de aceite mostra agora: só o que a conta NUNCA aceitou (versão antiga não tranca ninguém; ver renewalDocs). `required` vazio = a tela não aparece.
 * `optional` só vem junto quando a tela aparece (nunca abre sozinha por causa de um documento opcional).
 */
export function gateDocs(accountType, rows, version) {
  const k = accountKey(accountType);
  const required = REQUIRED_DOCS[k].filter((d) => pending(rows, d, version));
  const optional = required.length ? OPTIONAL_DOCS[k].filter((d) => pending(rows, d, version)) : [];
  return { required, optional };
}

/** Documentos obrigatórios que a conta aceitou numa versão antiga: pedem o aviso na Home e o aceite na próxima compra, venda ou assinatura. */
export function renewalDocs(accountType, rows, version) {
  return REQUIRED_DOCS[accountKey(accountType)].filter((d) => consentStatus(rows, d, version).status === "old");
}
