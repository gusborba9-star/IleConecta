// Executa o index.ts REAL de qualquer Edge Function no Deno, na bancada das jornadas.
// Só o ambiente muda: porta fixa, e as chamadas aos fornecedores (Stripe, OpenRouter, Resend, vídeo) vão para o simulador local. Qualquer outro destino externo é recusado.
const real = globalThis.fetch.bind(globalThis);
const SIM = Deno.env.get("SIMULADOR_URL")!;
const LK = Deno.env.get("LIVEKIT_LOCAL");
const DAILY = Deno.env.get("DAILY_LOCAL");
const DE: Record<string, string> = { "https://api.stripe.com": "/stripe", "https://openrouter.ai": "/ia", "https://api.resend.com": "/email", "https://api.daily.co": "/video" };
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (DAILY && url.startsWith("https://api.daily.co/")) return real(DAILY + url.slice("https://api.daily.co".length), init); // Daily simulado do teste de vídeo
  for (const [de, para] of Object.entries(DE)) if (url.startsWith(de)) return real(SIM + para + url.slice(de.length), input instanceof Request ? new Request(SIM + para + url.slice(de.length), input) : init);
  // Teste de vídeo (tests/video): o domínio da bancada leva ao servidor LiveKit de verdade que roda nesta máquina.
  if (LK && url.startsWith("https://bancada.livekit.cloud/")) return real(LK + url.slice("https://bancada.livekit.cloud".length), init);
  if (!/^https?:\/\/127\.0\.0\.1[:/]/.test(url)) return Promise.reject(new Error(`bancada: destino externo recusado (${new URL(url).host})`));
  return real(input as never, init);
}) as typeof fetch;
const serve = Deno.serve.bind(Deno) as (o: unknown, h: unknown) => unknown;
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(Deno as any).serve = (handler: unknown) => serve({ port: Number(Deno.env.get("PORT")), hostname: "127.0.0.1", onListen: () => console.log("READY") }, handler);
await import(Deno.env.get("INDEX_URL")!);
