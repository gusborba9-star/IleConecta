// Daily SIMULADO, no formato da documentação oficial (docs.daily.co, conferida em 02/01/2027): salas, chaves de entrada, expulsão com bloqueio e avisos assinados.
// Serve também a "tela do Daily" que o app abre no quadro: pede câmera e microfone de verdade ao navegador, mas NÃO transmite vídeo entre as pessoas (isso só o Daily real prova).
import { createHmac, randomUUID } from "node:crypto"; import { createServer } from "node:http"; import { createServer as https } from "node:https";
export const SEGREDO = "c2VncmVkby1kYS1iYW5jYWRh", HOOK = "http://127.0.0.1:24331/functions/v1/video?hook=daily";
const PROPS = new Set(["exp", "nbf", "max_participants", "enable_prejoin_ui", "enable_chat", "enable_knocking", "eject_at_room_exp", "lang", "geo"]), TPROPS = new Set(["room_name", "exp", "user_name", "user_id", "is_owner", "eject_at_token_exp"]);
const LINGUAS = ["da", "de", "en", "en-us", "es", "fi", "fr", "it", "jp", "ka", "nl", "no", "pl", "pt", "pt-BR", "ru", "sv", "tr", "user"];
const salas = new Map(), chaves = new Map(), agora = () => Date.now() / 1000;
async function avisar(type, payload) {
  const body = JSON.stringify({ version: "1.0.0", type, id: randomUUID(), payload, event_ts: agora() }), ts = String(Date.now());
  const sig = createHmac("sha256", Buffer.from(SEGREDO, "base64")).update(`${ts}.${body}`).digest("base64");
  const r = await fetch(HOOK, { method: "POST", headers: { "Content-Type": "application/json", "X-Webhook-Timestamp": ts, "X-Webhook-Signature": sig }, body }).catch((e) => ({ status: e.message })); if (r.status !== 200) console.error("aviso do Daily recusado:", type, r.status);
}
const dados = (s, p) => ({ room: s.name, session_id: p.sessao, user_id: p.uid, user_name: p.nome, owner: p.dono, joined_at: p.entrou });
function sair(s, p, motivo) { if (!s.gente.delete(p.sessao)) return; p.fora = motivo; void avisar("participant.left", { ...dados(s, p), duration: agora() - p.entrou }).then(() => (s.gente.size ? null : avisar("meeting.ended", { room: s.name, start_ts: s.criada, end_ts: agora(), meeting_id: s.id }))); }
const TELA = `<!doctype html><meta charset=utf-8><body style="margin:0;background:#121a24;color:#fff;font:16px sans-serif"><p id=e role=status>Entrando…</p><video id=v muted autoplay playsinline width=160></video><ul id=g></ul><button id=s>Leave</button><script>
const q=(a,b)=>fetch(location.pathname+"/"+a,{method:"POST",body:JSON.stringify(b)}).then(r=>r.json()),e=document.getElementById("e");let id;
(async()=>{try{v.srcObject=await navigator.mediaDevices.getUserMedia({video:true,audio:true})}catch(x){e.textContent="Sem câmera: "+x.name;return}
const r=await q("entrar",{t:new URLSearchParams(location.search).get("t")});if(!r.id){e.textContent="Recusado: "+r.erro;return}id=r.id;
for(;;){const t=await q("estado",{id});if(t.fora){e.textContent="Fora: "+t.fora;g.innerHTML="";return}e.textContent="Na sala: "+t.gente.length;g.replaceChildren(...t.gente.map(n=>{const l=document.createElement("li");l.textContent=n;return l}));await new Promise(z=>setTimeout(z,700))}})();
s.onclick=()=>q("sair",{id})</script>`;
async function atender(q, r) {
  const url = new URL(q.url, "http://x"), partes = url.pathname.split("/").filter(Boolean), ok = (c, o) => { r.writeHead(c, { "Content-Type": "application/json" }); r.end(JSON.stringify(o)); };
  let b = ""; for await (const c of q) b += c; b = b ? JSON.parse(b) : {};
  if (partes[0] !== "v1") { // a tela do Daily
    const s = salas.get(partes[0]); if (q.method === "GET") { r.writeHead(200, { "Content-Type": "text/html" }); return r.end(TELA); }
    if (partes[1] === "entrar") { const k = chaves.get(b.t); if (!s || !k || k.room_name !== s.name) return ok(200, { erro: "chave" }); if (s.props.nbf > agora() || s.props.exp < agora() || k.exp < agora()) return ok(200, { erro: "horário" }); if (s.ban.has(k.user_id)) return ok(200, { erro: "bloqueado" }); if (s.gente.size >= s.props.max_participants) return ok(200, { erro: "cheia" });
      const p = { sessao: randomUUID(), uid: k.user_id, nome: k.user_name, dono: k.is_owner, entrou: agora() }; s.gente.set(p.sessao, p); s.todos.set(p.sessao, p); await avisar("participant.joined", dados(s, p)); return ok(200, { id: p.sessao }); }
    const p = s?.todos.get(b.id); if (p) p.visto = agora(); if (partes[1] === "sair" && p) sair(s, p, "você saiu"); return ok(200, p && !p.fora ? { gente: [...s.gente.values()].map((x) => x.nome) } : { fora: p?.fora ?? "sala fechada" });
  }
  if (q.headers.authorization !== "Bearer k") return ok(401, { error: "authentication-error" });
  if (partes[1] === "meeting-tokens") { const p = b.properties ?? {}, ruim = Object.keys(p).find((k) => !TPROPS.has(k)); if (ruim || (p.user_id ?? "").length > 36) return ok(400, { error: "invalid-request-error", info: `unknown property ${ruim}` }); const t = randomUUID(); chaves.set(t, p); return ok(200, { token: t }); }
  if (partes[1] === "rooms" && q.method === "POST" && !partes[2]) { const p = b.properties ?? {}, ruim = Object.keys(p).find((k) => !PROPS.has(k)); if (ruim || b.privacy !== "private" || !LINGUAS.includes(p.lang)) return ok(400, { error: "invalid-request-error", info: `bad ${ruim ?? "privacy/lang"}` }); if (salas.has(b.name)) return ok(400, { error: "invalid-request-error", info: `a room named ${b.name} already exists` });
    salas.set(b.name, { id: randomUUID(), name: b.name, props: p, criada: agora(), gente: new Map(), todos: new Map(), ban: new Set() }); return ok(200, { id: salas.get(b.name).id, name: b.name, privacy: "private", url: `https://bancada.daily.co/${b.name}`, config: p }); }
  const s = salas.get(partes[2]); if (!s) return ok(404, { error: "not-found" }); if (q.method === "GET") return ok(200, { name: s.name, url: `https://bancada.daily.co/${s.name}` });
  if (q.method === "DELETE") { salas.delete(s.name); for (const p of [...s.gente.values()]) sair(s, p, "sala fechada"); return ok(200, { deleted: true, name: s.name }); }
  if (partes[3] === "eject") { const fora = [...s.gente.values()].filter((p) => b.user_ids?.includes(p.uid)); if (b.ban) for (const u of b.user_ids) s.ban.add(u); for (const p of fora) sair(s, p, "removido"); return ok(200, { ejectedIds: fora.map((p) => p.sessao) }); }
  return ok(400, { error: "invalid-request-error" });
}
export function subirDaily({ key, cert, api, tela }) {
  setInterval(() => { for (const s of salas.values()) for (const p of [...s.gente.values()]) if (agora() - (p.visto ?? p.entrou) > 8) sair(s, p, "sem sinal"); }, 1000); /* fechou a página: o serviço só percebe depois */
  const h = (q, r) => void atender(q, r).catch((e) => { console.error("Daily simulado:", e.message); r.writeHead(500).end("{}"); }); createServer(h).listen(api, "127.0.0.1"); https({ key, cert }, h).listen(tela, "127.0.0.1"); }
