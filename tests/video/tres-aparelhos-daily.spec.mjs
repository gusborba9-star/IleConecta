// O mesmo roteiro do vídeo com o Daily: três navegadores, app, funções e banco reais, e o Daily SIMULADO (tests/video/daily.mjs). Prova a nossa parte (salas, chaves, expulsão,
// encerramento, espera, minutos, avisos assinados). Não prova imagem e som entre as pessoas nem a conta do Daily: isso é com o serviço deles, em aparelho de verdade.
import { test, expect, chromium, devices } from "@playwright/test"; import { execFileSync } from "node:child_process"; import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { cadastrar, aceitar, dispensarPalavra, vigiar, semRecusas, sql, um, ctl } from "../jornadas/apoio.mjs";
const t = Date.now().toString(36), dir = mkdtempSync(join(tmpdir(), "midia-"));
const AP = { casa: { cor: "red", rgb: 0, hz: 500, nome: `Casa Daily ${t}`, tela: devices["Desktop Chrome"] }, ana: { cor: "0x00FF00", rgb: 1, hz: 900, nome: "Ana Convidada", tela: devices["Pixel 7"] }, bia: { cor: "blue", rgb: 2, hz: 1400, nome: "Bia Convidada", tela: devices["Galaxy Tab S4"] } };
const N = Object.keys(AP), pg = {}, erros = {}, navs = []; let hid, ids = {};
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({}, info) => {
  info.setTimeout(150_000);
  for (const k of N) {
    const a = AP[k], v = join(dir, `${k}.y4m`), w = join(dir, `${k}.wav`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${a.cor}:s=320x240:r=10:d=2`, "-pix_fmt", "yuv420p", v]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=${a.hz}:r=48000:d=6`, "-af", "volume='if(lt(mod(t,0.6),0.35),3,0)':eval=frame", "-ac", "1", w]);
    const b = await chromium.launch({ ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${v}`, `--use-file-for-fake-audio-capture=${w}`, "--host-resolver-rules=MAP bancada.daily.co:443 127.0.0.1:24404", "--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"] }); navs.push(b);
    const { defaultBrowserType: _n, ...tela } = a.tela, c = await b.newContext({ ...tela, locale: "pt-BR", timezoneId: "America/Sao_Paulo", baseURL: "http://127.0.0.1:4175", permissions: ["camera", "microphone"] }); c.setDefaultTimeout(15_000);
    await c.route((u) => !["127.0.0.1", "localhost", "bancada.daily.co"].includes(u.hostname) && /^https?:/.test(u.protocol), (r) => r.abort());
    pg[k] = await c.newPage(); erros[k] = vigiar(pg[k]);
  }
  await ctl("limpar");
  for (const k of N) { await cadastrar(pg[k], { ...(k === "casa" ? { tipo: "casa" } : {}), nome: AP[k].nome, email: `d${k}${t}@x.test` }); await aceitar(pg[k]); await dispensarPalavra(pg[k]); ids[k] = (await um("select id from auth.users where email=$1", [`d${k}${t}@x.test`])).id; }
  hid = (await um("select id from houses where owner_id=$1", [ids.casa])).id;
  await sql("update houses set plan='plus' where id=$1", [hid]); await sql("update platform_settings set value = value || '{\"state\":\"on\",\"provider\":\"daily\"}' where key='video'"); await sql("insert into app_secrets(key,value) values ('daily_webhook_hmac','c2VncmVkby1kYS1iYW5jYWRh') on conflict (key) do update set value = excluded.value");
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
const q = (k) => pg[k].frameLocator('[data-testid="video-frame"]');
/** Cada tela do Daily mostra exatamente estas pessoas, com a câmera liberada dentro do quadro. */
const juntos = async (quem) => { for (const k of quem) { await expect(q(k).getByRole("status"), `sala de ${k}`).toHaveText(`Na sala: ${quem.length}`, { timeout: 20_000 }); for (const x of quem) await expect(q(k).getByText(AP[x].nome)).toBeVisible(); expect(await q(k).locator("video").evaluate((v) => v.srcObject.getTracks().length)).toBe(2); } };
const uso = (id) => sql("select user_id, left_at is null dentro, minutes, extract(epoch from coalesce(left_at,now())-joined_at)::float seg from video_usage where meeting_id=$1 order by joined_at", [id]);
const limpo = async () => { await semRecusas(); for (const k of N) expect(erros[k].splice(0), `erro na tela (${k})`).toEqual([]); };
const encerrar = async (k) => { await pg[k].getByTestId("video-end").click(); await pg[k].getByRole("button", { name: "Encerrar reunião" }).click(); };
const voltaram = async (quem) => { for (const k of quem) await expect(pg[k], `${k} volta para a plataforma`).toHaveURL(/\/reunioes$/, { timeout: 15_000 }); };

let r1;
test("1. três aparelhos na mesma sala; sair e voltar sem novo aceite", async () => {
  r1 = await marcar("Encontro dos três"); await Promise.all(N.map((k) => abrir(k, r1))); await juntos(N); expect((await um("select provider from video_meetings where id=$1", [r1])).provider).toBe("daily");
  await pg.bia.getByRole("link", { name: "Sair da sala" }).click(); await voltaram(["bia"]); await abrir("bia", r1, false); await expect(q("bia").getByRole("status")).toContainText("Na sala"); await expect(pg.bia.getByTestId("video-aceitar")).toHaveCount(0); await limpo();
});
test("2. expulsar: sai na hora, volta para a plataforma e não entra mais; os outros continuam", async ({}, info) => {
  const p = pg.casa; await p.getByTestId("video-people-toggle").click(); const l = p.getByTestId("video-person").filter({ hasText: "Bia" }); await expect(l).toBeVisible({ timeout: 15_000 }); await expect(p.getByTestId("video-person")).toHaveCount(2); await p.screenshot({ path: info.outputPath("pessoas.png") });
  await l.getByTestId("video-remove").click(); await l.getByTestId("video-remove-confirm").click(); await voltaram(["bia"]); await expect(pg.bia.getByText("A casa retirou você desta reunião.")).toBeVisible(); await expect(l).toHaveCount(0, { timeout: 15_000 }); await p.getByTestId("video-people-toggle").click();
  await juntos(["casa", "ana"]); await pg.bia.goto(`/reunioes/${r1}`); await expect(pg.bia.getByRole("alert")).toContainText("A casa retirou você"); await expect(pg.bia.getByTestId("video-frame")).toHaveCount(0); await expect(pg.ana.getByTestId("video-people-toggle")).toHaveCount(0); await limpo();
});
test("1b. a casa encerra: todos voltam para a plataforma e os minutos batem com a presença", async () => {
  await sql("update video_meetings set starts_at = now() - interval '1 minute' where id=$1", [r1]); await encerrar("casa"); await voltaram(["casa", "ana"]); await expect(pg.ana.getByText("A reunião foi encerrada.")).toBeVisible();
  await expect.poll(async () => (await uso(r1)).filter((u) => u.dentro).length).toBe(0); const u = await uso(r1); expect(new Set(u.map((x) => x.user_id)).size).toBe(3); for (const x of u) expect(x.minutes).toBe(Math.max(1, Math.ceil(x.seg / 60 - 0.02)));
  const total = u.reduce((a, x) => a + x.minutes, 0); await expect(pg.casa.getByTestId("video-bank")).toContainText(`${(3000 - total).toLocaleString("pt-BR")} de 3.000 minutos`); const h = pg.casa.getByTestId("video-history-row").filter({ hasText: "Encontro dos três" }); await h.getByRole("button", { name: "Ver presença" }).click();
  await expect(h.getByTestId("video-presence-summary")).toContainText(`${total} min no total`); await expect(h.getByTestId("video-presence-row").filter({ hasText: "Bia" })).toContainText("Retirado"); const [d] = await Promise.all([pg.casa.waitForEvent("download"), h.getByTestId("video-presence-csv").click()]); expect(readFileSync(await d.path(), "utf8")).toMatch(/Ana Convidada/); await limpo();
});
test("3. moderador libera e não encerra; coanfitrião encerra", async () => {
  const id = await marcar("Reunião com espera", true), l = pg.casa.getByTestId("video-row").filter({ hasText: "Reunião com espera" }), indicar = async (papel) => { await l.getByLabel("Membro").selectOption(ids.ana); await l.getByLabel("Função").selectOption(papel); await l.getByRole("button", { name: "Indicar" }).click(); await expect(l.getByTestId("video-helper-row")).toHaveCount(1); };
  await l.getByTestId("video-team-toggle").click(); await indicar("moderador"); await Promise.all([abrir("ana", id), abrir("bia", id)]); await juntos(["ana"]); await expect(pg.bia.getByTestId("video-espera")).toBeVisible(); await expect(pg.ana.getByTestId("video-end")).toHaveCount(0);
  await expect(pg.ana.getByTestId("video-waiting-count")).toHaveText("1"); await pg.ana.getByTestId("video-waiting-toggle").click(); await pg.ana.getByTestId("video-waiting-row").getByRole("button", { name: "Liberar" }).click(); await pg.ana.getByTestId("video-waiting-toggle").click(); await juntos(["ana", "bia"]);
  await l.getByRole("button", { name: "Tirar função" }).click(); await expect(l.getByTestId("video-helper-row")).toHaveCount(0); await indicar("coanfitriao"); await abrir("casa", id); await pg.ana.getByRole("link", { name: "Sair da sala" }).click(); await voltaram(["ana"]); await abrir("ana", id, false); await expect(pg.ana.getByTestId("video-end")).toBeVisible(); await expect(q("ana").getByRole("status")).toContainText("Na sala"); await encerrar("ana"); await voltaram(N); await limpo();
});
test("4. espera em grupo: liberar escolhidos, liberar todos e negar", async () => {
  const p = pg.casa, id = await marcar("Espera em grupo", true); await Promise.all(N.map((k) => abrir(k, id))); await expect(p.getByTestId("video-waiting-count")).toHaveText("2"); await p.getByTestId("video-waiting-toggle").click(); await p.getByLabel("Escolher Ana Convidada").check(); await p.getByTestId("video-admit-picked").click(); await juntos(["casa", "ana"]); await expect(pg.bia.getByTestId("video-espera")).toBeVisible();
  await p.getByTestId("video-admit-all").click(); await p.getByTestId("video-waiting-toggle").click(); await juntos(N); await encerrar("casa"); await voltaram(N); const id2 = await marcar("Entrada negada", true); await abrir("casa", id2); await abrir("bia", id2); await expect(p.getByTestId("video-waiting-count")).toHaveText("1"); await p.getByTestId("video-waiting-toggle").click(); await p.getByLabel("Escolher Bia Convidada").check(); await p.getByTestId("video-deny-picked").click();
  await expect(pg.bia.getByRole("alert")).toContainText("A casa não liberou a sua entrada"); await encerrar("casa"); await voltaram(["casa"]); await limpo();
});
test("5. ingresso: quem pagou entra, quem não pagou é recusado, e o reembolso tira da sala na hora", async () => {
  const ev = (await um("insert into events(house_id,title,description,price_cents,seats_total,mode,starts_at,status,duration_min) values ($1,'Ritual à distância','Ritual ao vivo por vídeo para abertura de caminhos.',4000,5,'distancia',now()+interval '5 minutes','publicado',60) returning id", [hid])).id;
  await sql("insert into reservations(event_id,user_id,status) values ($1,$2,'confirmada'),($1,$3,'aguardando_pagamento')", [ev, ids.ana, ids.bia]); await pg.casa.goto(`/casa/${ids.casa}?aba=rituais`); await pg.casa.getByRole("button", { name: "Abrir sala de vídeo da plataforma" }).click(); await expect(pg.casa.getByTestId("ritual-video-room")).toBeVisible(); const id = (await um("select id from video_meetings where event_id=$1", [ev])).id;
  await abrir("ana", id); await abrir("bia", id); await expect(pg.bia.getByRole("alert")).toContainText("Você não faz parte desta reunião."); await abrir("casa", id); await expect(pg.casa.getByTestId("video-waiting-count")).toHaveText("1"); await pg.casa.getByTestId("video-waiting-toggle").click(); await pg.casa.getByTestId("video-admit-all").click(); await pg.casa.getByTestId("video-waiting-toggle").click(); await juntos(["casa", "ana"]);
  await sql("update reservations set status='reembolsada' where event_id=$1 and user_id=$2", [ev, ids.ana]); await voltaram(["ana"]); await pg.ana.goto(`/reunioes/${id}`); await expect(pg.ana.getByRole("alert")).toContainText("Você não faz parte desta reunião."); await encerrar("casa"); await voltaram(["casa"]); await limpo();
});
