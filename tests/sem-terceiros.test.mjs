// Privacidade: o app não busca imagem nem fonte em servidor de terceiros. Cada pedido desses entregaria a um estranho o IP de quem visita uma rede de casas espirituais (dado sensível)
// e, no caso das iniciais do avatar, o próprio NOME da pessoa. Só o modo demonstração (mockData e os trechos !isRemoteAuth) cita fotos de fora.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const arquivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(`${d}/${e.name}`) : /\.(tsx?|js|css)$/.test(e.name) ? [`${d}/${e.name}`] : []));
const FORA = /dicebear|googleapis\.com\/css|fonts\.gstatic|gravatar|unsplash/;

test("nenhuma tela real pede avatar, capa ou fonte a terceiros", () => {
  assert.doesNotMatch(readFileSync("index.html", "utf8"), FORA);
  const achados = arquivos("src").filter((f) => f !== "src/lib/mockData.ts" && FORA.test(readFileSync(f, "utf8")));
  assert.deepEqual(achados, ["src/components/feed/PostComposer.tsx"]); // foto de exemplo, só na demonstração
  assert.match(readFileSync("src/components/feed/PostComposer.tsx", "utf8"), /\{!isRemoteAuth && \(\s*<Button[\s\S]{0,260}unsplash/);
});
test("as fontes da marca vêm no pacote do app", () => {
  const main = readFileSync("src/main.tsx", "utf8");
  for (const f of ["dm-sans/latin-400", "dm-sans/latin-700", "fraunces/latin-700"]) assert.ok(main.includes(`@fontsource/${f}.css`), f);
});
test("texto de demonstração não aparece no cadastro real", () => {
  assert.doesNotMatch(readFileSync("src/pages/Register.tsx", "utf8"), /presença na demonstração/);
});
