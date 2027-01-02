import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const casa = readFileSync(new URL("../api/casa.js", import.meta.url), "utf8");

test("endereço oficial e imagem de prévia são do próprio site (sem resto de outra plataforma nem foto de banco de imagens)", () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/ileconecta\.com\.br\/" \/>/);
  assert.match(html, /property="og:url" content="https:\/\/ileconecta\.com\.br\/"/);
  assert.doesNotMatch(html, /onspace|unsplash/);
  assert.match(html, /property="og:image" content="https:\/\/ileconecta\.com\.br\/og\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/ileconecta\.com\.br\/og\.png"/);
  assert.ok(existsSync(new URL("../public/og.png", import.meta.url)));
  assert.match(casa, /DEFAULT_IMAGE = "https:\/\/ileconecta\.com\.br\/og\.png"/);
});

test("a cor da barra do navegador é a da marca e igual nos três lugares que a definem", () => {
  const ler = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const meta = html.match(/name="theme-color" content="(#[0-9a-f]{6})"/)?.[1];
  assert.equal(meta, "#14543f");
  assert.equal(JSON.parse(ler("public/manifest.webmanifest")).theme_color, meta);
  assert.ok(ler("src/lib/theme.ts").includes(`"#1b1411" : "${meta}"`));
});

test("a marca aparece antes do JavaScript, dentro do #root, com o mesmo fundo do app nos dois temas", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  const fundos = [...css.matchAll(/--background: ([^;]+);/g)].map((m) => m[1]);
  assert.match(html, /<div id="root">\s*<div id="abertura" role="status"/);
  assert.ok(html.includes(`#abertura { position: fixed; inset: 0; display: grid; place-items: center; background: hsl(${fundos[0]})`));
  assert.ok(html.includes(`.dark #abertura { background: hsl(${fundos[1]})`));
  assert.match(html, /<noscript>/);
});
