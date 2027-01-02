// Função de borda: conversa do cliente com a assistente virtual de uma casa.
// A chave do OpenRouter vem do segredo OPENROUTER_API_KEY (nunca chega ao navegador).
// A IA só escreve texto: preço, vaga, desconto e pagamento vêm do banco/servidor (ver logic.js).
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import {
  HISTORY_LIMIT,
  buildGreeting,
  buildSystemParts,
  systemMessage,
  cacheStats,
  checkGate,
  cleanReply,
  needsPurposeRewrite,
  keepsCare,
  stripGuaranteeTalk,
  cleanUserText,
  finalizeReply,
  hoursFromWindows,
  resolveCheckout,
  canSell,
  featureEnabled,
  modelParams,
  monthStartISO,
  normalizeAgenda,
  planLimits,
  resolveModels,
  toChatMessages,
  windowStartISO,
} from "./logic.js";
import { evalModel, runAll } from "./evalCore.js";
import { maintenanceFor } from "./maintenance.js";
import { abrirOrcamento } from "./aiBudget.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MESSAGES: Record<string, string> = {
  plano_sem_assistente: "A assistente não está ativa nesta casa no momento. Você pode falar direto com a casa pelo chat.",
  assistente_desativada: "Esta casa ainda não ativou a assistente. Fale diretamente com a casa.",
  atendimento_humano: "A casa está atendendo esta conversa e responde por aqui.",
  cota_mensal: "A assistente desta casa atingiu o limite de atendimentos do mês. Fale diretamente com a casa.",
  casa_indisponivel: "A assistente desta casa está indisponível no momento. Fale diretamente com a casa.",
  assistente_em_pausa: "A assistente está em pausa agora. Sua mensagem já está com a casa, que responde por aqui.",
  muitas_mensagens: "Você enviou muitas mensagens seguidas. Aguarde alguns minutos e tente de novo.",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "metodo_nao_permitido" });

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const openrouterKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!openrouterKey) return json(503, { error: "assistente_indisponivel", message: "Assistente em configuração." });

  // 1) Quem está falando (JWT do usuário logado).
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: auth } = await userClient.auth.getUser();
  const user = auth?.user;
  if (!user) return json(401, { error: "nao_autenticado" });

  // 2) Entrada.
  let body: { house_id?: string; conversation_id?: string; message?: string };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "json_invalido" });
  }
  // Modo teste (só administração): roda os cenários do teste automático com o modelo, sem gravar nada nem gastar cota.
  if ((body as { eval?: boolean }).eval === true) {
    const adm = createClient(url, service, { auth: { persistSession: false } });
    const { data: isAdm } = await adm
      .from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
    if (!isAdm) return json(403, { error: "somente_administracao" });
    const model = evalModel((body as { model?: unknown }).model);
    const only = Array.isArray((body as { only?: unknown }).only) ? ((body as { only: unknown[] }).only).filter((x) => typeof x === "string") as string[] : null;
    const result = await runAll(async (system, messages) => {
      const conta = await abrirOrcamento(adm, { op: "teste", user: user.id });
      if (!conta.ok) throw new Error("orçamento da IA: limite de testes atingido");
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 25_000);
      try {
        const corpo = { model, messages: [{ role: "system", content: system }, ...messages], ...modelParams(model) };
        conta.pedir(corpo);
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal: ctrl.signal,
          headers: { Authorization: `Bearer ${openrouterKey}`, "Content-Type": "application/json", "HTTP-Referer": "https://ileconecta.com.br", "X-Title": "Ile Conecta (teste)" },
          body: JSON.stringify(corpo),
        });
        if (!res.ok) { conta.recusado(); throw new Error(`openrouter_${res.status}`); }
        const out = await res.json();
        conta.respondeu(out);
        const choice = out?.choices?.[0];
        const content = String(choice?.message?.content ?? "");
        // Mostra no teste quando o modelo estoura o limite de tamanho, em vez de avaliar um texto cortado.
        if (choice?.finish_reason === "length") throw new Error(content.trim() ? "resposta cortada pelo limite de tamanho" : "resposta vazia: o limite de tamanho acabou no raciocínio");
        return content;
      } finally {
        clearTimeout(t);
        conta.resultado("teste");
        await conta.fechar();
      }
    }, only);
    return json(200, { ...result, model } as unknown as Record<string, unknown>);
  }

  const text = cleanUserText(body.message);
  if (!text) return json(400, { error: "mensagem_vazia" });
  if (typeof body.house_id !== "string") return json(400, { error: "casa_obrigatoria" });

  const admin = createClient(url, service, { auth: { persistSession: false } });

  // No app, a casa é identificada pelo id do dono (profiles.id).
  const { data: house } = await admin
    .from("houses")
    .select("id, owner_id, name, category, plan, offerings")
    .eq("owner_id", body.house_id)
    .maybeSingle();
  if (!house) return json(404, { error: "casa_nao_encontrada" });

  // As quatro leituras abaixo só dependem da casa: vão juntas (uma ida ao banco em vez de quatro em fila).
  const [{ data: featRow }, { data: maintRow }, { data: billingLevel, error: billingErr }, { data: planMatrix }, { data: assistant }] = await Promise.all([
    admin.from("platform_settings").select("value").eq("key", "features").maybeSingle(),
    admin.from("platform_settings").select("value").eq("key", "maintenance").maybeSingle(),
    admin.rpc("house_billing_level", { h: house.id }),
    admin.rpc("plan_matrix"), // sempre uma matriz válida; se a leitura falhar, valem os valores iniciais
    admin.from("assistants")
      .select("enabled, display_name, instructions, business_hours, can_sell, can_discount, max_discount_percent, model, profile")
      .eq("house_id", house.id).maybeSingle(),
  ]);

  // Interruptor de emergência do dono: manutenção da assistente, antes de qualquer custo.
  const maint = maintenanceFor(maintRow?.value, "assistant");
  if (maint) return json(503, { error: "manutencao", message: maint });

  // Interruptor do painel admin: desligado (ou em teste para outras casas) bloqueia antes de qualquer custo.
  if (!featureEnabled(featRow?.value, "assistant", house.owner_id)) {
    return json(403, { error: "recurso_desativado", message: "A assistente está temporariamente indisponível." });
  }

  // Cobrança da plataforma: casa em suspensão parcial ou total não usa a assistente (custo de IA). Falha na leitura NÃO derruba a assistente (domínios independentes).
  if (billingErr) console.error("house_billing_level", billingErr.message);
  else if (billingLevel && billingLevel !== "ok") {
    return json(403, { error: "casa_indisponivel", message: MESSAGES.casa_indisponivel });
  }

  // 3) Plano, cota mensal e limite por usuário. Antes de contar, reserva esta resposta no banco (atômico por casa): respostas que já estão
  // em andamento entram na conta, então pedidos simultâneos não furam o limite por pessoa, a franquia do mês nem o saldo de créditos.
  // Se a reserva falhar (migration 0154 ainda não aplicada), segue só com a conferência simples de antes.
  let reservationId: string | null = null;
  let conta: Awaited<ReturnType<typeof abrirOrcamento>> | null = null;
  let inflightHouse = 0;
  let inflightUser = 0;
  {
    const { data: rsv, error: rsvErr } = await admin.rpc("assistant_reserve", { p_house: house.id, p_user: user.id });
    if (rsvErr) console.error("assistant_reserve", rsvErr.message);
    else {
      reservationId = String((rsv as { id?: string } | null)?.id ?? "") || null;
      inflightHouse = Number((rsv as { house?: number } | null)?.house ?? 0) || 0;
      inflightUser = Number((rsv as { user?: number } | null)?.user ?? 0) || 0;
    }
  }
  // Toda saída daqui para baixo (resposta, erro ou bloqueio) libera a reserva no final.
  try {
  const [{ count: usedMonth }, { count: usedWindow }, { data: creditsRaw, error: creditsErr }] = await Promise.all([
    admin.from("assistant_usage").select("id", { count: "exact", head: true })
      .eq("house_id", house.id).gte("created_at", monthStartISO()),
    admin.from("assistant_usage").select("id", { count: "exact", head: true })
      .eq("house_id", house.id).eq("user_id", user.id).gte("created_at", windowStartISO()),
    admin.rpc("ai_credit_balance", { p_house: house.id }),
  ]);
  // Falha ao ler o saldo: vale só a franquia do mês (nunca libera resposta sem cobertura).
  if (creditsErr) console.error("ai_credit_balance", creditsErr.message);
  const creditBalance = creditsErr ? 0 : Number(creditsRaw ?? 0) || 0;
  const blocked = checkGate({
    plan: house.plan,
    assistant,
    usedThisMonth: usedMonth ?? 0,
    usedByUserInWindow: usedWindow ?? 0,
    matrix: planMatrix,
    creditBalance,
    inflightHouse,
    inflightUser,
  });
  if (blocked) return json(blocked === "cota_mensal" || blocked === "muitas_mensagens" ? 429 : 403, {
    error: blocked,
    message: MESSAGES[blocked],
  });

  // Orçamento da IA (0251): reserva o custo antes de qualquer chamada. Pessoa ou ritmo acima do limite: recusa agora. Teto do mês, do dia ou da casa:
  // a mensagem é gravada e entregue à casa, sem IA (abaixo).
  conta = await abrirOrcamento(admin, { op: "assistente", house: house.id, user: user.id });
  if (!conta.ok && (conta.reason === "pessoa" || conta.reason === "ritmo")) return json(429, { error: "muitas_mensagens", message: MESSAGES.muitas_mensagens });

  // 4) Conversa. Informada: a pessoa E a casa precisam estar nela (senão a assistente escreveria, em nome da casa, numa conversa alheia).
  // Sem informar: a que os dois já têm, ou uma nova, pela mesma função do app e como a própria pessoa (trava por par, 0261).
  let conversationId = typeof body.conversation_id === "string" ? body.conversation_id : null;
  if (conversationId) {
    const both = Array.from(new Set([user.id, house.owner_id as string]));
    const { data: members } = await admin.from("conversation_members").select("user_id").eq("conversation_id", conversationId).in("user_id", both);
    if ((members ?? []).length !== both.length) return json(403, { error: "conversa_invalida" });
  } else {
    const { data: opened, error: openErr } = await userClient.rpc("open_conversation", { p_other: house.owner_id });
    if (openErr || typeof opened !== "string") {
      console.error("open_conversation", openErr?.message);
      return json(500, { error: "falha_conversa" });
    }
    conversationId = opened;
  }

  // 5) Grava a mensagem do cliente e carrega o histórico.
  const { error: insErr } = await admin.from("messages").insert({
    conversation_id: conversationId, sender_id: user.id, text, from_assistant: false,
  });
  if (insErr) return json(500, { error: "falha_mensagem" });

  // Estado do atendimento (0071): se a casa ou a equipe está com a conversa, a assistente não responde por cima do humano.
  // A mensagem do cliente já está gravada; a casa recebe o aviso normal e a resposta vem dela. Se a função do banco ainda não existe
  // (migration não aplicada), segue o fluxo antigo.
  const assistantMayReply = async (): Promise<boolean> => {
    const { data: allowed, error: allowErr } = await admin.rpc("handoff_allows_assistant", { p_conv: conversationId, p_owner: house.owner_id });
    if (allowErr) { console.error("estado do atendimento indisponível:", allowErr.message); return true; }
    return allowed !== false;
  };
  const deliverToHuman = async (message = MESSAGES.atendimento_humano) => {
    const href = `/mensagens/${user.id}`;
    const { data: who } = await admin.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
    const name = (who?.display_name as string | undefined)?.trim() || "Alguém";
    await admin.from("notifications").delete().eq("user_id", house.owner_id).eq("href", href).eq("read", false).like("text", "%enviou uma mensagem%");
    await admin.from("notifications").insert({ user_id: house.owner_id, text: `${name} enviou uma mensagem.`, href });
    return json(200, { conversation_id: conversationId, reply: null, handled_by_human: true, message });
  };
  if (!(await assistantMayReply())) return await deliverToHuman();
  if (!conta.ok) return await deliverToHuman(MESSAGES.assistente_em_pausa);

  const [{ data: history }, { data: services }, { data: events }, { data: catalog }] = await Promise.all([
    admin.from("messages").select("sender_id, from_assistant, text, created_at")
      .eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(HISTORY_LIMIT),
    admin.from("services").select("id, kind, custom_kind, delivery, title, description, price_cents, bookable, duration_min").eq("house_id", house.id).eq("active", true).limit(30),
    admin.from("events").select("id, title, description, price_cents, mode, starts_at, seats_total, intake_fields")
      .eq("house_id", house.id).eq("status", "publicado").gt("starts_at", new Date(Date.now() + 3600 * 1000).toISOString())
      .order("starts_at", { ascending: true }).limit(15),
    admin.from("house_catalog_items").select("name, description, price_cents, show_price, active")
      .eq("house_id", house.id).eq("active", true).order("created_at", { ascending: true }).limit(30),
  ]);

  // Agenda da casa: só as datas que a casa liberou para a assistente, e só com o calendário ligado no painel admin.
  // Qualquer falha aqui (ex.: migração ainda não aplicada) apenas deixa a agenda de fora; o atendimento segue normal.
  let agenda: string[] | null = null;
  if ((featRow?.value as { calendar?: { state?: string } } | null)?.calendar?.state === "on") {
    const { data: agendaRows, error: agendaErr } = await admin.from("house_calendar_items")
      .select("title, kind, tradition, on_date, on_time, yearly, note, vis_assistant")
      .eq("house_id", house.id).eq("vis_assistant", true).limit(80);
    if (agendaErr) console.error("agenda indisponível:", agendaErr.message);
    else agenda = normalizeAgenda(agendaRows ?? []);
  }

  // Horário de atendimento: a agenda real da casa é a fonte única (Blueprint §9). Se ela não tiver nenhuma janela, vale o texto antigo.
  // Falha na leitura só mantém o texto antigo.
  let assistantWithHours = assistant;
  {
    const { data: wins, error: winErr } = await admin.from("house_availability").select("weekday, start_time, end_time").eq("house_id", house.id);
    if (winErr) console.error("horários indisponíveis:", winErr.message);
    const fromAgenda = winErr ? null : hoursFromWindows(wins ?? []);
    if (assistant && fromAgenda) assistantWithHours = { ...assistant, business_hours: fromAgenda };
  }

  // Vagas restantes vêm do banco (nunca da IA).
  const eventsWithSeats = await Promise.all((events ?? []).map(async (e) => {
    const { data: taken } = await admin.rpc("event_taken", { p_event: e.id });
    return { ...e, seats_left: Number(e.seats_total) - Number(taken ?? 0) };
  }));

  // Próximos horários livres dos serviços com agenda (vêm do banco, nunca da IA).
  const servicesWithSlots = await Promise.all((services ?? []).map(async (s) => {
    if (!s.bookable) return s;
    const { data: slots } = await admin.rpc("available_slots", { p_service: s.id, p_days: 14 });
    return { ...s, next_slots: ((slots ?? []) as { slot: string }[]).slice(0, 3).map((r) => r.slot) };
  }));

  // Pagamento pela plataforma ligado para esta casa? (a assistente só fala dele quando é verdade)
  const { data: payOn } = await admin.rpc("payments_enabled", { p_owner: house.owner_id });

  // Conversa já passada para a casa e ainda sem resposta dela (0075): a assistente segue atendendo e sabe do que se trata.
  let pending: { reason: string } | null = null;
  {
    const { data: hs } = await admin.from("conversation_handoff").select("state, reason, updated_at").eq("conversation_id", conversationId).maybeSingle();
    if (hs && hs.state === "pendente" && Date.now() - new Date(String(hs.updated_at)).getTime() < 2 * 3600_000) pending = { reason: String(hs.reason ?? "") };
  }

  const parts = buildSystemParts({
    house, assistant: assistantWithHours, services: servicesWithSlots, events: eventsWithSeats, plan: house.plan, catalog: catalog ?? [], agenda,
    payments: payOn === true, pending, matrix: planMatrix,
  });
  const chat = toChatMessages((history ?? []).slice().reverse(), house.owner_id);

  // 6) Chama o OpenRouter (modelo barato por padrão; com alternativas se falhar).
  const models = resolveModels(assistant?.model);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  let reply = "";
  let usedModel = models[0];
  let promptTokens = 0;
  let completionTokens = 0;
  try {
    let withCache = true;
    type ModelOut = { model?: string; choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } } };
    const ask = async (extra?: { draft: string; note: string }): Promise<ModelOut> => {
      const corpo = {
        model: models[0],
        models,
        messages: [systemMessage(parts, withCache), ...chat, ...(extra ? [{ role: "assistant", content: extra.draft }, { role: "user", content: extra.note }] : [])],
        ...modelParams(models[0]),
        user: user.id,
      };
      conta!.pedir(corpo);
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${openrouterKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://ileconecta.com.br",
          "X-Title": "Ile Conecta",
        },
        body: JSON.stringify(corpo),
      });
      if (!res.ok) {
        conta!.recusado();
        // Provedor que não aceita a mensagem de sistema em partes/marcador de cache: repete uma vez em texto simples (sem cache), nunca deixa a casa sem resposta.
        if (withCache && (res.status === 400 || res.status === 422)) { withCache = false; console.error("assistant_cache_fallback", res.status); return await ask(extra); }
        throw new Error(`openrouter_${res.status}`);
      }
      const pronto = await res.json();
      conta!.respondeu(pronto);
      return pronto;
    };
    let out = await ask();
    reply = cleanReply(out?.choices?.[0]?.message?.content);
    usedModel = out?.model ?? models[0];
    promptTokens = Number(out?.usage?.prompt_tokens ?? 0);
    completionTokens = Number(out?.usage?.completion_tokens ?? 0);
    // Medição do cache do provedor (só no registro da função, sem dado pessoal): tokens do prompt lidos do/gravados no cache.
    console.log("assistant_cache", JSON.stringify({ model: out?.model, with_cache_format: withCache, ...cacheStats(out?.usage), stable_chars: parts.stable.length }));
    // Nem promessa nem "não garanto / não posso afirmar" (questão de fé, decisão do proprietário): pede para refazer uma vez e, se ainda escapar, corta a frase.
    if (needsPurposeRewrite(reply)) {
      try {
        out = await ask({ draft: reply, note: "[Instrução interna do sistema, não é do cliente] Reescreva a resposta acima sem prometer resultado e também sem dizer que não garante, não confirma, não sabe ou que é questão de fé. Comece pelo propósito (\"Esse trabalho é feito exatamente para...\"), com acolhimento, e termine com o próximo passo. Se houver orientação de saúde ou o CVV 188, mantenha. Mantenha o resto (valor, regras, marcadores entre colchetes). Responda só com o texto novo." });
        const again = cleanReply(out?.choices?.[0]?.message?.content);
        if (again && keepsCare(reply, again)) reply = again;
        promptTokens += Number(out?.usage?.prompt_tokens ?? 0);
        completionTokens += Number(out?.usage?.completion_tokens ?? 0);
      } catch (_e2) { /* segue com a primeira resposta e o corte abaixo */ }
      reply = stripGuaranteeTalk(reply);
    }
  } catch (e) {
    conta.resultado("falha");
    // Não consome cota quando o provedor falha. A falha vai para a Saúde da plataforma (sem texto da conversa: só o código do provedor).
    try { await admin.rpc("log_system_event", { p_kind: "ia_falha", p_source: "assistant-chat", p_detail: e instanceof Error ? e.message : "falha desconhecida" }); } catch { /* sem registro */ }
    return json(502, { error: "falha_ia", conversation_id: conversationId, message: "Não consegui responder agora. Tente novamente em instantes." });
  } finally {
    clearTimeout(timer);
  }
  const handoff = finalizeReply(reply, text);
  reply = handoff.text;
  // Primeira resposta da assistente nesta conversa: saudação e apresentação escritas pelo servidor
  // (em assunto delicado vai direto ao acolhimento).
  if (reply && !handoff.handoff) {
    const { count: priorReplies } = await admin.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId).eq("from_assistant", true);
    if ((priorReplies ?? 0) === 0) {
      const { data: me } = await admin.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
      reply = `${buildGreeting({
        clientName: me?.display_name, assistantName: assistant?.display_name, houseName: house.name,
      })}\n\n${reply}`;
    }
  }
  if (!reply) {
    conta.resultado("falha");
    try { await admin.rpc("log_system_event", { p_kind: "ia_falha", p_source: "assistant-chat", p_detail: "resposta vazia do modelo" }); } catch { /* sem registro */ }
  }
  if (!reply) return json(502, { error: "resposta_vazia", conversation_id: conversationId, message: "Não consegui responder agora. Tente novamente em instantes." });

  // O humano pode ter respondido enquanto a IA pensava: descarta a resposta (o consumo não é cobrado).
  if (!(await assistantMayReply())) { conta.resultado("descartada"); return await deliverToHuman(); }

  // 7) Grava a resposta (remetente = dono da casa, marcada como da assistente) e o consumo.
  // Botão de pagamento no chat: o modelo só indica o título; quem decide o alvo (e se existe) é o servidor.
  const action = handoff.checkout && payOn
    ? resolveCheckout(handoff.checkout, { events: eventsWithSeats, services: servicesWithSlots, selling: canSell(house.plan, assistant, planMatrix) })
    : null;
  conta.resultado(handoff.handoff ? "encaminhada" : action ? "venda" : "conversa");
  const baseMsg = { conversation_id: conversationId, sender_id: house.owner_id, text: reply, from_assistant: true };
  if (action) {
    const { error: actErr } = await admin.from("messages").insert({ ...baseMsg, action });
    if (actErr) await admin.from("messages").insert(baseMsg); // coluna ainda não existe: segue sem o botão
  } else {
    await admin.from("messages").insert(baseMsg);
  }
  // Passou a conversa para a casa: registra o estado "pendente" e avisa (no máximo 1 aviso a cada 30 minutos por conversa, decidido no banco).
  if (handoff.handoff) {
    const handoffHref = `/mensagens/${user.id}`;
    const { data: mark, error: markErr } = await admin.rpc("handoff_mark_pending", { p_conv: conversationId, p_owner: house.owner_id, p_reason: handoff.reason ?? "" });
    let notify = mark === true;
    if (markErr) {
      // Migration ainda não aplicada: mantém o comportamento anterior.
      console.error("registro de passagem indisponível:", markErr.message);
      const { count: recent } = await admin.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", house.owner_id).eq("href", handoffHref).like("text", "%precisa de você:%")
        .gte("created_at", new Date(Date.now() - 30 * 60_000).toISOString());
      notify = (recent ?? 0) === 0;
    }
    if (notify) {
      const { data: who } = await admin.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
      const name = (who?.display_name as string | undefined)?.trim() || "Um cliente";
      const row = {
        user_id: house.owner_id,
        text: handoff.reason
          ? `${name} precisa de você: ${handoff.reason}. A assistente passou a conversa para a casa.`
          : `${name} precisa de você: a assistente passou a conversa para a casa.`,
        href: handoffHref,
      };
      const { error: nErr } = await admin.from("notifications").insert({ ...row, kind: "handoff" });
      if (nErr) await admin.from("notifications").insert(row); // coluna ainda não existe: segue sem ela
    }
  }
  // Registra a resposta e debita o crédito (se a franquia do mês já acabou) numa transação só, uma vez por resposta.
  const { data: rec, error: recErr } = await admin.rpc("assistant_record_usage", {
    p_house: house.id, p_user: user.id, p_model: usedModel, p_prompt: promptTokens, p_completion: completionTokens,
  });
  if (recErr) {
    console.error("assistant_record_usage", recErr.message);
    // O banco não registrou: grava o uso simples para a cota mensal não ficar cega (sem débito de crédito).
    await admin.from("assistant_usage").insert({
      house_id: house.id, user_id: user.id, model: usedModel, prompt_tokens: promptTokens, completion_tokens: completionTokens,
    });
  }

  const limit = planLimits(house.plan, planMatrix).monthlyReplies;
  const used = Number((rec as { used_month?: number } | null)?.used_month ?? (usedMonth ?? 0) + 1);
  const left = Number((rec as { credits_left?: number } | null)?.credits_left ?? creditBalance);
  return json(200, {
    conversation_id: conversationId,
    reply,
    assistant_name: assistant?.display_name ?? "Assistente",
    remaining_this_month: Math.max(0, limit - used),
    credits_left: left,
  });
  } finally {
    await conta?.fechar();
    if (reservationId) {
      const { error: relErr } = await admin.rpc("assistant_release", { p_id: reservationId });
      if (relErr) console.error("assistant_release", relErr.message); // a reserva expira sozinha em 120 s
    }
  }
});
