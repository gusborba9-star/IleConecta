// Roteiro do vídeo (docs/governanca/ROTEIRO_TESTE_VIDEO.md, testes 1 a 6; no 5 a vaga paga entra pelo banco, porque o pagamento em si é das jornadas e do ensaio com a Stripe) com três "aparelhos": três navegadores separados (computador, celular e tablet), cada um com a própria
// conta, a própria cor na câmera e o próprio som no microfone. Assim se prova quem vê e quem ouve quem. Não prova aparelho de verdade: eco, bateria, iPhone/Safari e rede 4G.
import { test, expect, chromium, devices } from "@playwright/test"; import { execFileSync } from "node:child_process"; import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { cadastrar, aceitar, dispensarPalavra, vigiar, semRecusas, sql, um, ctl } from "../jornadas/apoio.mjs";
const t = Date.now().toString(36), dir = mkdtempSync(join(tmpdir(), "midia-"));
const AP = { casa: { cor: "red", rgb: 0, hz: 500, nome: `Casa Vídeo ${t}`, tela: devices["Desktop Chrome"] }, ana: { cor: "0x00FF00", rgb: 1, hz: 900, nome: "Ana Convidada", tela: devices["Pixel 7"] }, bia: { cor: "blue", rgb: 2, hz: 1400, nome: "Bia Convidada", tela: devices["Galaxy Tab S4"] } };
const N = Object.keys(AP), pg = {}, erros = {}, navs = []; let hid, ids = {};
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({}, info) => {
  info.setTimeout(150_000);
  for (const k of N) {
    const a = AP[k], v = join(dir, `${k}.y4m`), w = join(dir, `${k}.wav`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${a.cor}:s=320x240:r=10:d=2`, "-pix_fmt", "yuv420p", v]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=${a.hz}:r=48000:d=6`, "-af", "volume='if(lt(mod(t,0.6),0.35),3,0)':eval=frame", "-ac", "1", w]);
    const b = await chromium.launch({ ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${v}`, `--use-file-for-fake-audio-capture=${w}`, "--host-resolver-rules=MAP bancada.livekit.cloud:443 127.0.0.1:24401", "--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"] }); navs.push(b);
    const { defaultBrowserType: _n, ...tela } = a.tela, c = await b.newContext({ ...tela, locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175", permissions: ["camera", "microphone"] }); c.setDefaultTimeout(15_000);
    await c.route((u) => !["127.0.0.1", "localhost", "bancada.livekit.cloud"].includes(u.hostname) && /^https?:/.test(u.protocol), (r) => r.abort());
    pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]);
  }
  await ctl("limpar");
  for (const k of N) { await cadastrar(pg[k], { ...(k === "casa" ? { tipo: "casa" } : {}), nome: AP[k].nome, email: `${k}${t}@x.test` }); await aceitar(pg[k]); await dispensarPalavra(pg[k]); ids[k] = (await um("select id from auth.users where email=$1", [`${k}${t}@x.test`])).id; }
  hid = (await um("select id from houses where owner_id=$1", [ids.casa])).id;
  await sql("update houses set plan='plus' where id=$1", [hid]); await sql("update platform_settings set value = value || '{\"state\":\"on\",\"provider\":\"livekit\"}' where key='video'"); await sql("insert into app_secrets(key,value) values ('livekit_webhook_ready','sim') on conflict (key) do nothing");
  for (const k of ["ana", "bia"]) await sql("insert into house_members(house_id,user_id,display_name,monthly_cents,due_day,start_month) values ($1,$2,$3,0,10,date_trunc('month',now())::date)", [hid, ids[k], AP[k].nome]);
});
test.afterAll(async () => { for (const b of navs) await b.close(); });

/** A casa marca a reunião pela tela, escolhendo os dois convidados. */
async function marcar(titulo, espera = false) {
  const p = pg.casa, q = new Date(Date.now() + 5 * 60000), tz = { timeZone: "America/Sao_Paulo" }; await p.goto("/reunioes"); await p.locator("#vd-title").fill(titulo);
  await p.getByTestId("video-audience").getByText("Escolher pessoas").click(); await p.getByTestId("video-picker").getByText(/Marcar todos/).click(); await expect(p.getByTestId("video-picked-count")).toContainText("2 pessoas");
  await p.locator("#vd-date").fill(q.toLocaleDateString("sv-SE", tz)); await p.locator("#vd-time").fill(q.toLocaleTimeString("pt-BR", { ...tz, hour: "2-digit", minute: "2-digit" })); await p.locator("#vd-dur").fill("30");
  if (espera) await p.getByTestId("video-waiting-opt").getByRole("checkbox").check();
  await p.getByRole("button", { name: "Marcar reunião" }).click(); await expect(p.getByTestId("video-row").filter({ hasText: titulo })).toBeVisible(); return (await um("select id from video_meetings where house_id=$1 and title=$2", [hid, titulo])).id;
}
const abrir = async (k, id, aceite = true) => { await pg[k].goto(`/reunioes/${id}`); if (aceite) await pg[k].getByTestId("video-aceitar").click(); };
const naSala = (k, n) => expect(pg[k].getByTestId("lk-tile"), `pessoas na tela de ${k}`).toHaveCount(n, { timeout: 25_000 });
/** Lê a cor do meio de cada quadro de vídeo que a tela mostra de verdade: { nome: canal dominante } */
const cores = (k) => pg[k].evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="lk-tile"]')].map((el) => { const v = el.querySelector("video"), c = document.createElement("canvas"); c.width = c.height = 8; if (!v || v.readyState < 2 || !v.videoWidth) return [el.getAttribute("aria-label").split(",")[0], -1]; const g = c.getContext("2d"); g.drawImage(v, 0, 0, 8, 8); const x = [...g.getImageData(4, 4, 1, 1).data].slice(0, 3); return [el.getAttribute("aria-label").split(",")[0], Math.max(...x) < 60 ? -1 : x.indexOf(Math.max(...x))]; })));
/** Ouve cada som que chega à página (elementos de áudio dos outros) por 2,5 s e devolve os tons presentes. */
const ouve = (k) => pg[k].evaluate(async (tons) => { const ctx = new AudioContext(); await ctx.resume(); const an = [...document.querySelectorAll("audio")].filter((a) => a.srcObject?.getAudioTracks().length && !a.muted && !a.paused).map((a) => { const n = ctx.createAnalyser(); n.fftSize = 4096; ctx.createMediaStreamSource(new MediaStream(a.srcObject.getAudioTracks())).connect(n); return n; });
  const achou = new Set(); for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 50)); for (const n of an) { const b = new Float32Array(n.frequencyBinCount); n.getFloatFrequencyData(b); const pico = b.indexOf(Math.max(...b)); if (b[pico] > -70) for (const hz of tons) if (Math.abs(pico * ctx.sampleRate / n.fftSize - hz) < 40) achou.add(hz); } } await ctx.close(); return [...achou].sort((x, y) => x - y); }, Object.values(AP).map((a) => a.hz));
async function todosSeVeemESeOuvem(quem) {
  for (const k of quem) { await naSala(k, quem.length); await expect.poll(() => cores(k), { message: `o que ${k} vê`, timeout: 25_000 }).toEqual(Object.fromEntries(quem.map((x) => [AP[x].nome, AP[x].rgb]))); }
  await Promise.all(quem.map((k) => expect.poll(() => ouve(k), { message: `o que ${k} ouve`, timeout: 30_000 }).toEqual(quem.filter((x) => x !== k).map((x) => AP[x].hz).sort((x, y) => x - y))));
}
const uso = (id) => sql("select user_id, left_at is null dentro, minutes, extract(epoch from coalesce(left_at,now())-joined_at)::float seg from video_usage where meeting_id=$1 order by joined_at", [id]);
// A biblioteca registra como erro o canal que o SERVIDOR fecha (expulsão, encerramento, queda provocada): só nesses passos (corte = true) é esperado.
const limpo = async (corte = false, recusas = []) => { await semRecusas(recusas); for (const k of N) expect(erros[k].splice(0).filter((e) => !(corte && /^console: (DataChannel error on|publisher data channel '\w+' closed unexpectedly)/.test(e))), `erro na tela (${k})`).toEqual([]); };

let r1;
test("1. três aparelhos: aviso, todos se veem e se ouvem, chat, sair e voltar, queda de sinal", async ({}, info) => {
  r1 = await marcar("Encontro dos três"); for (const k of ["ana", "bia"]) { expect((await um("select count(*)::int n from notifications where user_id=$1 and href like '/reunioes%'", [ids[k]])).n).toBeGreaterThan(0); await pg[k].goto("/reunioes"); await expect(pg[k].getByText("Encontro dos três")).toBeVisible(); }
  await Promise.all(N.map((k) => abrir(k, r1))); await todosSeVeemESeOuvem(N);
  await pg.ana.getByTestId("lk-chat").click(); await pg.ana.getByTestId("lk-chat-input").fill("Axé, pessoal!"); await pg.ana.getByTestId("lk-chat-send").click();
  for (const k of ["casa", "bia"]) { await pg[k].getByTestId("lk-chat").click(); await expect(pg[k].getByTestId("lk-chat-panel")).toContainText("Ana Convidada: Axé, pessoal!"); } for (const k of N) await pg[k].getByTestId("lk-chat").click();
  await pg.bia.getByTestId("lk-mic").click(); await expect(pg.casa.getByLabel("Bia Convidada, microfone desligado")).toBeVisible(); await expect.poll(() => ouve("casa"), { timeout: 20_000 }).toEqual([AP.ana.hz]); await pg.bia.getByTestId("lk-mic").click();
  await pg.bia.getByTestId("lk-leave").click(); await expect(pg.bia).toHaveURL(/\/reunioes$/); await naSala("casa", 2); await abrir("bia", r1, false); await todosSeVeemESeOuvem(N); await expect(pg.bia.getByTestId("video-aceitar")).toHaveCount(0);
  await expect(pg.casa.locator("[data-falando]").first(), "quem fala aparece em destaque").toBeVisible({ timeout: 20_000 }); for (const k of N) await pg[k].screenshot({ path: info.outputPath(`sala-${k}.png`) });
  await limpo(); await fetch("http://127.0.0.1:24402/cair"); await pg.casa.waitForTimeout(1500); await todosSeVeemESeOuvem(N);
  await limpo(true);
});
test("2. expulsar: a pessoa sai na hora e não volta; os outros continuam", async () => {
  const p = pg.casa; await p.getByTestId("lk-people").click(); await expect(p.getByTestId("lk-person")).toHaveCount(2); await expect(p.getByText("Pessoas na sala (3)")).toBeVisible(); const l = p.getByTestId("lk-person").filter({ hasText: "Bia" }); await l.getByTestId("lk-remove").click(); await l.getByTestId("lk-remove-confirm").click();
  await expect(pg.bia).toHaveURL(/\/reunioes$/); await expect(pg.bia.getByText("A casa retirou você desta reunião.")).toBeVisible(); await p.getByTestId("lk-people").click(); await todosSeVeemESeOuvem(["casa", "ana"]);
  await pg.bia.goto(`/reunioes/${r1}`); await expect(pg.bia.getByRole("alert")).toBeVisible(); await expect(pg.bia.getByTestId("lk-tile")).toHaveCount(0); await expect.poll(async () => (await uso(r1)).filter((u) => u.user_id === ids.bia && u.dentro).length).toBe(0); await expect(pg.ana.getByTestId("lk-people")).toHaveCount(0); await limpo(true);
});
test("1b. a casa encerra: todos voltam, ninguém entra mais, e os minutos batem com a presença", async () => {
  await sql("update video_meetings set starts_at = now() - interval '1 minute' where id=$1", [r1]); // o horário chegou: encerrada antes dele, a reunião só entra no histórico quando a hora marcada passa
  await pg.casa.getByTestId("video-end").click(); await pg.casa.getByRole("button", { name: "Encerrar reunião" }).click(); for (const k of ["casa", "ana"]) await expect(pg[k]).toHaveURL(/\/reunioes$/); await pg.ana.goto(`/reunioes/${r1}`); await expect(pg.ana.getByRole("alert")).toBeVisible();
  await expect.poll(async () => (await uso(r1)).filter((u) => u.dentro).length).toBe(0); const u = await uso(r1); expect(u.length, "casa 1, Ana 1, Bia 2 entradas").toBe(4); for (const x of u) expect(x.minutes).toBe(Math.max(1, Math.ceil(x.seg / 60 - 0.02)));
  const total = u.reduce((s, x) => s + x.minutes, 0); await pg.casa.goto("/reunioes"); await expect(pg.casa.getByTestId("video-bank")).toContainText(`${(3000 - total).toLocaleString("pt-BR")} de 3.000 minutos`); const h = pg.casa.getByTestId("video-history-row").filter({ hasText: "Encontro dos três" }); await h.getByRole("button", { name: "Ver presença" }).click();
  await expect(h.getByTestId("video-presence-summary")).toContainText(`${total} min no total`); await expect(h.getByTestId("video-presence-row").filter({ hasText: "Bia" })).toContainText("Retirado");
  const [d] = await Promise.all([pg.casa.waitForEvent("download"), h.getByTestId("video-presence-csv").click()]); const csv = readFileSync(await d.path(), "utf8"); expect(csv).toMatch(/Ana Convidada/); expect(csv).toMatch(/Vídeo/); await limpo(true);
});
let r2;
test("3. sala de espera: moderador libera e não encerra; coanfitrião encerra", async () => {
  r2 = await marcar("Reunião com espera", true); const l = pg.casa.getByTestId("video-row").filter({ hasText: "Reunião com espera" }), indicar = async (papel) => { await l.getByLabel("Membro").selectOption(ids.ana); await l.getByLabel("Função").selectOption(papel); await l.getByRole("button", { name: "Indicar" }).click(); await expect(l.getByTestId("video-helper-row")).toHaveCount(1); };
  await l.getByTestId("video-team-toggle").click(); await indicar("moderador"); await Promise.all([abrir("ana", r2), abrir("bia", r2)]); await naSala("ana", 1); await expect(pg.bia.getByTestId("video-espera")).toBeVisible(); await expect(pg.ana.getByTestId("video-end")).toHaveCount(0);
  await expect(pg.ana.getByTestId("video-waiting-count")).toHaveText("1"); await pg.ana.getByTestId("video-waiting-toggle").click(); await pg.ana.getByTestId("video-waiting-row").getByRole("button", { name: "Liberar" }).click(); await pg.ana.getByTestId("video-waiting-toggle").click(); await todosSeVeemESeOuvem(["ana", "bia"]);
  await l.getByRole("button", { name: "Tirar função" }).click(); await expect(l.getByTestId("video-helper-row")).toHaveCount(0); await indicar("coanfitriao"); await abrir("casa", r2); await pg.ana.getByTestId("lk-leave").click(); await expect(pg.ana).toHaveURL(/\/reunioes$/); await abrir("ana", r2, false); await todosSeVeemESeOuvem(N);
  await pg.ana.getByTestId("video-end").click(); await pg.ana.getByRole("button", { name: "Encerrar reunião" }).click(); for (const k of N) await expect(pg[k]).toHaveURL(/\/reunioes$/); await limpo(true);
});
test("4. espera em grupo: liberar escolhidos, liberar todos e negar", async () => {
  const id = await marcar("Espera em grupo", true); await Promise.all(N.map((k) => abrir(k, id))); const p = pg.casa; await naSala("casa", 1); await expect(p.getByTestId("video-waiting-count")).toHaveText("2"); await p.getByTestId("video-waiting-toggle").click();
  await p.getByLabel("Escolher Ana Convidada").check(); await p.getByTestId("video-admit-picked").click(); await naSala("ana", 2); await expect(pg.bia.getByTestId("video-espera")).toBeVisible(); await p.getByTestId("video-admit-all").click(); await p.getByTestId("video-waiting-toggle").click(); await todosSeVeemESeOuvem(N);
  await p.getByTestId("video-end").click(); await p.getByRole("button", { name: "Encerrar reunião" }).click(); for (const k of N) await expect(pg[k]).toHaveURL(/\/reunioes$/);
  const id2 = await marcar("Entrada negada", true); await abrir("casa", id2); await abrir("bia", id2); await expect(p.getByTestId("video-waiting-count")).toHaveText("1"); await p.getByTestId("video-waiting-toggle").click(); await p.getByLabel("Escolher Bia Convidada").check(); await p.getByTestId("video-deny-picked").click();
  await expect(pg.bia.getByRole("alert")).toContainText("A casa não liberou a sua entrada"); await expect(pg.bia.getByTestId("lk-tile")).toHaveCount(0); await p.getByTestId("video-end").click(); await p.getByRole("button", { name: "Encerrar reunião" }).click(); await limpo(true);
});
test("5. atividade com ingresso: quem pagou entra, quem não pagou é recusado, e o reembolso tira o acesso", async () => {
  const ev = (await um("insert into events(house_id,title,description,price_cents,seats_total,mode,starts_at,status,duration_min) values ($1,'Ritual à distância','Ritual ao vivo por vídeo para abertura de caminhos.',4000,5,'distancia',now()+interval '5 minutes','publicado',60) returning id", [hid])).id;
  await sql("insert into reservations(event_id,user_id,status) values ($1,$2,'confirmada'),($1,$3,'aguardando_pagamento')", [ev, ids.ana, ids.bia]);
  const card = (k) => pg[k].getByTestId("ritual-video-room"); await pg.casa.goto(`/casa/${ids.casa}?aba=rituais`); await pg.casa.getByRole("button", { name: "Abrir sala de vídeo da plataforma" }).click(); await expect(card("casa")).toBeVisible();
  const id = (await um("select id from video_meetings where event_id=$1", [ev])).id; await Promise.all(["ana", "bia"].map((k) => pg[k].goto(`/casa/${ids.casa}?aba=rituais`))); await expect(card("ana")).toBeVisible(); await expect(pg.bia.getByText("Ritual à distância").first()).toBeVisible(); await expect(card("bia")).toHaveCount(0);
  await card("ana").getByRole("link", { name: "Entrar na sala de vídeo" }).click(); await pg.ana.getByTestId("video-aceitar").click(); await expect(pg.ana.getByTestId("video-espera")).toBeVisible();
  await abrir("bia", id); await expect(pg.bia.getByRole("alert")).toContainText("Você não faz parte desta reunião."); await abrir("casa", id); await expect(pg.casa.getByTestId("video-waiting-count")).toHaveText("1"); await pg.casa.getByTestId("video-waiting-toggle").click(); await pg.casa.getByTestId("video-admit-all").click(); await pg.casa.getByTestId("video-waiting-toggle").click(); await todosSeVeemESeOuvem(["casa", "ana"]);
  await pg.ana.getByTestId("lk-leave").click(); await expect(pg.ana).toHaveURL(/\/reunioes$/); await sql("update reservations set status='reembolsada' where event_id=$1 and user_id=$2", [ev, ids.ana]);
  await pg.ana.goto(`/reunioes/${id}`); await expect(pg.ana.getByRole("alert")).toContainText("Você não faz parte desta reunião."); await expect(pg.ana.getByTestId("lk-tile")).toHaveCount(0);
  await pg.casa.getByTestId("video-end").click(); await pg.casa.getByRole("button", { name: "Encerrar reunião" }).click(); await limpo(true, [/^403 POST .*video_ack .*Sem permissão/]); // a recusa a quem não pagou
});
