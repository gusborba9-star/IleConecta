// Prova ponta a ponta da guarda de ambiente (PR #413). Antes: VITE_SUPABASE_URL=https://filsjhnfrpnqukedlkhf.supabase.co VITE_SUPABASE_ANON_KEY=x npx vite build --outDir /tmp/dist-guard
// Resultado esperado: 0 requisições ao Supabase em localhost/preview/domínio parecido; requisições só nos endereços oficiais. Requer o pacote playwright (global).
import { chromium } from "playwright";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root="/tmp/dist-guard";
const srv=http.createServer((q,r)=>{let p=path.join(root,decodeURIComponent(q.url.split("?")[0]));if(!fs.existsSync(p)||fs.statSync(p).isDirectory())p=path.join(root,"index.html");const ext=path.extname(p);r.setHeader("content-type",{".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml",".json":"application/json"}[ext]||"application/octet-stream");fs.createReadStream(p).pipe(r)}).listen(5599);
async function run(label, host){
  const b=await chromium.launch({args:["--host-resolver-rules=MAP * 127.0.0.1"]});
  const pg=await b.newPage(); const hits=[];
  pg.on("request",rq=>{if(rq.url().includes("supabase.co"))hits.push(rq.method()+" "+rq.url().slice(0,80))});
  await pg.route("**/*supabase.co/**",rt=>rt.abort());
  const errs=[]; pg.on("pageerror",e=>errs.push(e.message.slice(0,100)));
  for(const route of ["/","/descobrir","/entrar"]){ await pg.goto(`http://${host}:5599${route}`,{waitUntil:"networkidle"}).catch(()=>{}); }
  const body=(await pg.textContent("body")).length;
  console.log(label,host,"requisições ao Supabase:",hits.length,"| erros de página:",errs.length,"| texto:",body, hits[0]||"");
  await b.close();
}
await run("NEGADO","localhost");
await run("NEGADO","ileconecta.com.br.evil.com");
await run("NEGADO","ile-conecta-git-x.vercel.app");
await run("OFICIAL","ileconecta.com.br");
await run("OFICIAL","www.ileconecta.com.br");
srv.close();
