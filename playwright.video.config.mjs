// Vídeo com 3 aparelhos: servidor LiveKit verdadeiro, três navegadores separados. Manual (precisa do binário do LiveKit). Uso, com o PostgreSQL local de pé:
// LIVEKIT_BIN=... JORNADA_BIN=... DENO_BIN=... npx playwright test -c playwright.video.config.mjs --trace off
import jornadas from "./playwright.jornadas.config.mjs";
const [, app] = jornadas.webServer;
export default { ...jornadas, testDir: "./tests/video", timeout: 120_000, webServer: [{ command: "node tests/video/servidor.mjs", url: "http://127.0.0.1:24339/", reuseExistingServer: false, timeout: 240_000, stderr: "pipe", stdout: "pipe" }, { ...app, command: "npx vite build --outDir node_modules/.video-dist --emptyOutDir --logLevel error && npx vite preview --outDir node_modules/.video-dist --host 127.0.0.1 --port 4175 --strictPort" }] }; // versão compilada, como em produção (no modo de desenvolvimento o React monta a sala duas vezes)
