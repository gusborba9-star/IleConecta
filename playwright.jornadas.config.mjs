// Jornadas ponta a ponta: app real no navegador + login, API, banco e funções reais (tests/jornadas/pilha.mjs). Só fornecedores externos são simulados.
import { defineConfig, devices } from "@playwright/test";
import { createHmac } from "node:crypto";
const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), h = `${b({ alg: "HS256", typ: "JWT" })}.${b({ role: "anon", iss: "bancada", iat: 1700000000, exp: 4000000000 })}`;
const ANON = `${h}.${createHmac("sha256", "segredo-local-da-bancada-das-jornadas-0123456789").update(h).digest("base64url")}`;
export default defineConfig({
  testDir: "./tests/jornadas", testMatch: "**/*.spec.mjs", workers: 1, fullyParallel: false, forbidOnly: Boolean(process.env.CI), retries: 0, timeout: 60_000, expect: { timeout: 12_000 },
  reporter: process.env.CI ? "list" : "line",
  use: { actionTimeout: 12_000, baseURL: "http://127.0.0.1:4175", locale: "pt-BR", timezoneId: "America/Sao_Paulo", trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Pixel 7"], locale: "pt-BR", ...(process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {}) },
  webServer: [
    { command: "node tests/jornadas/pilha.mjs", url: "http://127.0.0.1:54339/", reuseExistingServer: !process.env.CI, timeout: 240_000, stderr: "pipe" },
    { command: "npm run dev -- --host 127.0.0.1 --port 4175 --strictPort", url: "http://127.0.0.1:4175", env: { VITE_SUPABASE_URL: "http://127.0.0.1:54331", VITE_SUPABASE_ANON_KEY: ANON }, reuseExistingServer: !process.env.CI, timeout: 120_000 },
  ],
});
