// Monta pagina.html (um arquivo só, sem rede). Uso: node scripts/backup/gerador/construir.mjs <pasta com age-encryption@0.4.0 instalado>
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const aqui = new URL(".", import.meta.url).pathname;
const r = await build({ entryPoints: [aqui + "gerador.js"], bundle: true, minify: true, format: "iife", target: "es2020", write: false, nodePaths: [process.argv[2] + "/node_modules"], legalComments: "none" });
const js = r.outputFiles[0].text.replace(/<\/script/gi, "<\\/script").trim(), h = createHash("sha256").update(js).digest("base64");
writeFileSync(aqui + "pagina.html", `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${h}'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><meta name="referrer" content="no-referrer"><title>Chaves do backup</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:0 auto;padding:16px}h1{font-size:1.4rem}h2{font-size:1.15rem;margin-top:2rem}h3{font-size:1rem;margin:1rem 0 0}p{margin:.25rem 0}textarea,input{box-sizing:border-box;width:100%;font:14px/1.4 ui-monospace,monospace;padding:8px}button{min-height:44px;padding:0 16px;font:inherit;margin:8px 0}section{border-top:1px solid #8886;padding-bottom:8px}</style></head><body>
<h1>Chaves do backup</h1><p>Tudo é gerado neste aparelho e a página não consegue enviar nada. Feche-a ao terminar: ela não guarda nada.</p><p>As três chaves são um conjunto. Se a página recarregar antes de você guardar as três, gere de novo e troque todas.</p>
<h2>1. Chaves de criptografia</h2><button id="gerar-chaves">Gerar chaves</button><div id="saida-chaves"></div>
<h2>2. Senha do papel backup_leitura</h2><label for="host">Endereço do Session pooler (Supabase, botão Connect)</label><input id="host" placeholder="aws-0-us-east-1.pooler.supabase.com" autocapitalize="off" autocomplete="off" spellcheck="false"><button id="gerar-senha">Gerar senha</button><div id="saida-senha" role="status"></div>
<script>${js}</script></body></html>
`);
