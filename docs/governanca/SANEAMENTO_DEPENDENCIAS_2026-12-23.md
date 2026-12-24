# Saneamento de dependências — 23/12/2026 (PR isolada; sem funcionalidade nova)

Base: `main` `66dba2d`. Origem: o `npm ci` do build de produção reportava 12 vulnerabilidades (2 críticas); a #425 trouxe para o backup mais 26 (18 críticas). Análise por camada e experimento prévio: `PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §2 (PR #427).

> **Complemento de 24/12/2026 (PR #429):** removidas 8 dependências que nada importava (`tailwindcss-animate` — era a #5, de outubro —, `@google/generative-ai`, `@hookform/resolvers`, `@tanstack/react-query`, `@tanstack/react-query-devtools`, `leaflet`, `react-leaflet`, `react-dropzone`: 55 pacotes a menos); `pg` declarado (versão exata, só desenvolvimento); a auditoria do CI passou a reprovar também crítica/alta de build e do backup; o CI usa Node 22.

## 1. O que mudou (e só isso)
| Arquivo | Mudança | Por quê |
|---|---|---|
| `package.json` | `vite` `^5.4.1` → **`6.4.6`**; `typescript-eslint` `^8.0.1` → **`8.77.0`**; override `postcss-selector-parser` `6.1.5` → **`6.1.6`** | vite ≤ 6.4.5 tem a crítica GHSA-p4f5-76q4-ffq7 e 8 outras; `typescript-eslint`/`minimatch` moderados; seletor com CPU quadrática (GHSA-67xj-gfww-g738). Versões **exatas**: correção de segurança não deve flutuar |
| `package-lock.json` | regenerado; `cross-spawn` 7.0.6 → **7.1.2** (só no lockfile: eslint aceita `^7.0.6`); esbuild 0.21.5 → 0.25.12 (via vite 6) | critica GHSA-ghv9-86vm-4v8m e duas altas (injeção no Windows) |
| `tests/security-floor.test.mjs` | espera 6.1.6 (era 6.1.5) | o teste fixa a versão do seletor de propósito |
| `scripts/backup/package.json` + `package-lock.json` | `@aws-sdk/client-s3` `3.700.0` → **`3.1197.0`** (exata) | 17 críticas na cadeia do SDK e `fast-xml-parser` ≤ 5.12.0 |
| `.github/workflows/backup-horario.yml` | `npm ci --prefix scripts/backup` **`--omit=dev`** `--ignore-scripts` | o job que tem os segredos não instala o emulador de testes (`s3rver`) |
| `tests/backup-horario.test.mjs` | exige o `--omit=dev` | trava a regressão |
| `bun.lock` | **removido** | ver §3 |
| `tests/lockfile-unico.test.mjs` | novo: só `package-lock.json`; `installCommand: "npm ci"`; versões exatas do vite, typescript-eslint e SDK | trava a decisão |
| `docs/REPOSITORY_AUDIT.md` | registra a decisão do gerenciador | item que estava pendente |
Nenhum código de produto, migration, função Edge ou configuração hospedada mudou.

## 2. Validação executada (local, Node 22.23.5 / npm 10.9.9)
| Verificação | Resultado |
|---|---|
| `npm audit` completo | **0** (antes: 12; 2 críticas) |
| `npm audit --omit=dev` | **0** |
| `npm test` | **1259/1259** (eram 1257; +2 do `lockfile-unico`) |
| `eslint` | 0 erros, 9 avisos (os mesmos de antes) |
| `tsc -p tsconfig.app.json` | limpo |
| `vite build` produção | OK (~8 s) |
| **Isolamento Preview/Development/Production** (build real com URL e chave de teste no ambiente) | `preview`: referência 0 / chave 0; `production`: 1 / 1; `development`: 0 / 0 — **idêntico ao comportamento anterior** |
| `vite` (desenvolvimento) e `vite preview` | respondem 200 (com `--host 127.0.0.1`: este sandbox não suporta IPv6, e `server.host: "::"` não foi alterado) |
| `verify_storage_bytes` | 24/24 (SDK 3.1197.0) |
| Autoteste do backup / `verify_backup_horario` / `backup_restore_local` | 9/9 / 11/11 / 20/20 |
| Autoteste do validador V1 | 20/20 |
| Workflow do backup executável | todos os `.yml` do repositório fazem *parse*; o passo foi **simulado em cópia limpa**: `npm ci --prefix scripts/backup --omit=dev --ignore-scripts` instala sem `s3rver`, o autoteste passa e `storage_bytes.mjs` importa normalmente |
| Interface (4 grupos Playwright) | **não rodou localmente** (sem navegador/host de download no sandbox); roda no GitHub (`ui-tests.yml`, 4 *shards*) — resultado na PR |
| Auditoria do diff | só os arquivos da tabela §1; o lockfile do app mudou apenas vite/esbuild/typescript-eslint/minimatch/cross-spawn/seletor (conferido pacote a pacote); todos os `resolved` em `registry.npmjs.org` |
Observação (preexistente, fora do escopo): os scripts `supabase/verify/*` usam o pacote `pg`, que **não** está declarado em `package.json`; **resolvido em 24/12:** declarado e executado no CI (`validacao-integrada`).

## 3. Decisão sobre o `bun.lock`: **removido**
- **Não é lido por nada:** a Vercel usa `installCommand: "npm ci"`; todos os workflows usam `npm ci`; nenhum script menciona bun.
- **Estava obsoleto e divergente:** última alteração em set/2026 (commit inicial); vite 5.4.19 contra 5.4.21 do `package-lock.json`; qualquer pessoa que rodasse `bun install` obteria **outra árvore de dependências**, sem as correções.
- **Origem de pacotes menos confiável:** 421 entradas apontam para `registry.npmmirror.com` (espelho de terceiros), nenhuma para o registro oficial; o `package-lock.json` usa 100% `registry.npmjs.org`.
- **Sincronizar seria pior:** exigiria manter dois lockfiles, e o Bun resolve de forma diferente (sem `overrides` equivalentes garantidos), criando um segundo caminho a auditar. Um único gerenciador é a opção tecnicamente superior.
- **Garantia:** `tests/lockfile-unico.test.mjs` falha se `bun.lock`, `bun.lockb`, `yarn.lock` ou `pnpm-lock.yaml` voltarem. **Reversão:** `git revert` do commit restaura o arquivo.

## 4. AWS SDK `@aws-sdk/client-s3` 3.1197.0
- **Versão exata e integridade:** `3.1197.0`; `integrity` `sha512-xnWa0OaopKKAbVJ/d8sMuFCbMNhnqq5+IHnDBtUhwLFPg/vc/oFX/ubaVeAyYynQfqwQ24L/Rh+bQzBe96/5Rw==` **idêntica** no lockfile e no registro do npm (`npm view … dist.integrity`); tarball em `registry.npmjs.org`.
- **Assinaturas do registro (`npm audit signatures`) e *provenance*:** **não verificadas** — o host de transparência do Sigstore (`tuf-repo-cdn.sigstore.dev`) é bloqueado neste ambiente. A integridade confere, mas a assinatura não foi checada: repetir `npm audit signatures` num ambiente com acesso, antes de ligar o backup.
- **"Publicada recentemente":** a AWS publica uma versão por dia útil (3.1186.0 em 07/12 … 3.1197.0 em 23/12 19:52 UTC); a recência é a cadência normal, não anomalia. Não há motivo técnico para trocar.
- **Alternativa exata (reserva):** `3.1190.0` (14/12): instalada isoladamente, `npm audit` = 0. Usar só se surgir problema na 3.1197.0.
- **Compatibilidade:** `engines.node >=20` (workflow em Node 22); `verify_storage_bytes` 24/24; cliente importado sem `s3rver`.
- **Advisories:** `npm audit --omit=dev` em `scripts/backup` = **0**; completo = 5 (todos do `s3rver`, emulador só de testes).
- **Pendente (credenciais):** nenhum teste contra o Supabase Storage ou o destino reais foi feito — nem tentado.

## 5. Vulnerabilidades e riscos restantes, por camada
| Camada | Restante | Avaliação |
|---|---|---|
| **Desenvolvimento** (app) | nenhum advisory conhecido (0); `server.host: "::"` continua expondo o servidor de desenvolvimento em todas as interfaces | não é vulnerabilidade de pacote, é **configuração**; recomendado `localhost` — mudança de comportamento do dev, deixada de fora desta PR (não relacionada) |
| **Desenvolvimento** (backup) | 5 advisories do `s3rver` 3.7.1 (3 altas: `busboy`, `dicer`, `s3rver`; 1 baixa `koa`; 1 moderada `fast-xml-parser` 3.x) | só em ensaios locais (`127.0.0.1`); o npm sugere "rebaixar" para 2.2.9, o que **não** deve ser feito |
| **CI/build** | 0 advisories conhecidos; risco de **cadeia de suprimentos** persiste (qualquer pacote de build executa com as variáveis do build); `--ignore-scripts` só no backup | mitigações: `npm ci` com lockfile único, `permissions: contents: read`, backup sem dev deps; assinatura de pacotes não verificada aqui |
| **Runtime** (navegador / funções Edge) | 0 advisories conhecidos nas dependências de produção do app | **não é prova de ausência de risco**: não cobre as funções Edge (imports `npm:`/`https:` resolvidos na publicação), serviços de terceiros, nem falhas ainda não publicadas |
| **Backup em execução** | SDK 3.1197.0 sem advisory conhecido; destino/Storage reais não testados | pendente de credenciais |
