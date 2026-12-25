# Preparação consolidada da janela de homologação e nivelamento (P2) — 23/12/2026

**Natureza:** leitura, análise e preparação. **Nada hospedado foi alterado** (sem migration, função, secret, cron, webhook, Stripe, Vercel, merge ou deploy). Complementa — não substitui — `PLANO_PROMOCAO_UNICO_0231_0237.md` §6 (sequência canônica), `PLANO_DE_REVERSAO_E_INCIDENTES.md`, `HOMOLOGACAO_API_REAL_LOCAL.md`, `ISOLAMENTO_VERCEL_E_PREVIEWS.md` e `BACKUP_HORARIO_RPO.md`. Atualiza só o que mudou desde a integração das #424 e #425.

> **Fotografia de 23/12/2026.** O estado vigente, o que foi corrigido depois (dependências, 0239/0242, backup) e o roteiro único estão em `FECHAMENTO_TECNICO_2026-12-24.md`. Aqui continuam valendo as dependências (§3.2), a decisão da 0233 (§3.2a) e a reversão por etapa (§3.5).

## 1. Estado confirmado (leitura, 23/12/2026)
| Item | Confirmado |
|---|---|
| `main` | `66dba2dd957842f0fe599331f0da861363ff6b79` (merge da #425); #424 integrada em `712f3ea`; **a árvore da `main` é idêntica à do SHA `9339550` validado** (diff vazio), com os 8 checks verdes |
| #426 | aberta, rascunho, `cd2c0c7`: **só validação de CI, nunca integrar** |
| Produção Vercel | `dpl_ErPVFvfikgBiEBNTkqUkuKtUTqrE` READY, alvo production, SHA `66dba2d`; `https://ileconecta.com.br/version.json` responde `66dba2dd…` (**front = main**) |
| Domínios | `ileconecta.com.br`, `www`, `ile-conecta.vercel.app` e o alias do time apontam ao deployment acima |
| Supabase hospedado | **intacto**: 77 migrations, a última é a 0230; nenhuma 0231–0242 aplicada |
| Funções hospedadas (12) | `payments` v37, `platform-billing` v40, `account-recovery` v10, `purge-files` v15, `support-admin` v18, `video` v16, `conecta` v39, `assistant-chat` v64, `push-notify` v20, `send-email` v7, `stripe-check` v31 e `asaas-sandbox-check` v28 (as duas últimas inertes e **não** estão no repositório; são as únicas com `verify_jwt` ligado; a publicação do repositório usa `--no-verify-jwt`, coerente) |
| Migrations no repositório | 0231 a 0242 presentes, uma por número, sem lacuna nem duplicidade; 0242 é a última; cada uma de 0231–0242 tem `rollback/` correspondente |
| P0 e P1 | **concluídos em 23/12** (merges da #424 e da #425). Próximo passo da sequência canônica: **P2** |

### Divergências entre o documentado e o integrado (corrigidas nesta preparação)
1. `PAINEL_LANCAMENTO.md` ainda dizia `main = d7684bc` e produção `dpl_GFhAcQMM…` → corrigido (seção nova de estado).
2. Plano §6.3 listava P0/P1 como pendentes → marcado como concluído, sem tocar o texto da sequência canônica (o teste `plano-promocao-sequencia` continua exigindo as 5 cópias idênticas).
3. Roadmap parava na linha 174 como "branch" → linha 175 registra a integração e esta preparação.
4. A descrição "181 previews antigos" não bate com a API de hoje (ver §4): o número foi substituído pelo inventário versionado.
5. **Inventário Vercel corrigido nesta revisão:** a primeira versão usou uma leitura da API cujo texto veio truncado pela ferramenta (campos `id`/`target` cortados) e subcontou. Refeito com páginas menores, sem truncamento: **188 deployments, 129 previews, 104 anteriores à #413** (antes: 178/122/98). O CSV passou a ter a coluna explícita `proposta_exclusao` (§4).
6. **Achado novo (introduzido pela #425, já na `main`):** as dependências do backup (`scripts/backup`) têm 26 vulnerabilidades, 18 críticas (§2.2). Correção recomendada abaixo; o workflow do backup está **desligado** (`vars.BACKUP_ATIVO`), então não houve exposição.

## 2. Auditoria de dependências (somente leitura; lockfiles e dependências **não** foram alterados)
Método: `npm audit` em `main`; correções **experimentadas em cópias descartáveis** (`/tmp`) com lint, `tsc`, build de produção e a suíte completa.

### 2.0 Como ler o risco (três camadas distintas; "0 em `--omit=dev`" **não** significa ausência de risco)
| Camada | O que cobre | Situação em 23/12 |
|---|---|---|
| **Desenvolvimento** (máquina de quem programa) | `npm run dev`, eslint, editor | Vite 5.4.21 crítico (servidor de desenvolvimento exposto, agravado por `server.host: "::"`); cross-spawn só no Windows. Risco **real para quem roda `dev` em rede aberta** |
| **CI/build** (GitHub Actions e build da Vercel; `npm ci` instala as dependências de desenvolvimento) | `vite build`, eslint, tsc, postcss/tailwind rodam **com** as variáveis do build; um pacote malicioso ou comprometido executaria ali | Os 12 achados são vulnerabilidades **conhecidas** que exigem entrada controlada pelo atacante (ex.: CSS do próprio projeto) — **exploração improvável** aqui; mas o risco **de cadeia de suprimentos** (pacote comprometido) existe para qualquer dependência de build e não aparece em `npm audit`. Mitigações já presentes: `npm ci` com lockfile, `--ignore-scripts` no backup, `permissions: contents: read` |
| **Runtime** (navegador do usuário; funções Edge) | dependências de produção do app; imports `npm:`/`https:` das funções | `npm audit --omit=dev` = 0 **advisories conhecidos hoje**. É uma afirmação sobre a base de advisories do npm, **não** garantia: não cobre as funções Edge (resolvidas na publicação), serviços de terceiros (Supabase, Vercel, Stripe, LiveKit) nem vulnerabilidades ainda não publicadas |
Além disso: existe um **`bun.lock` obsoleto** (set/2026; vite 5.4.19, cross-spawn 7.0.6) ao lado do `package-lock.json`. A Vercel usa `installCommand: "npm ci"`, então ele **não** entra no build, mas é um segundo inventário desatualizado que ferramentas e quem usa bun leriam. Recomendação (na PR de dependências): remover o `bun.lock` ou mantê-lo sincronizado — decisão sua.

### 2.1 App web (raiz) — 12 achados (2 críticos, 10 moderados), todos em ferramentas de desenvolvimento/build (ver 2.0)

| Pacote (instalado) | Direta? | Severidade | Advisory | Exploração real no projeto | Correção |
|---|---|---|---|---|---|
| **vite 5.4.21** | direta (dev) | **crítica** (+1 alta, 1 baixa, 7 moderadas) | GHSA-p4f5-76q4-ffq7 (servidor de desenvolvimento exposto na rede permite execução remota), GHSA-4w7w-66w2-5vf9, GHSA-9jrq-w75r-8gcw, GHSA-rq7h-c2jc-7f22, GHSA-v6wh-96g9-6wx3, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm, GHSA-fx2h-pf6j-xcff (faixa afetada até 6.4.5) | **só com `npm run dev`**; `vite.config.ts` usa `server.host: "::"` (escuta em todas as interfaces) — risco real para quem roda `dev` em rede aberta. Não afeta o `vite build` da Vercel nem o site publicado | **`vite@^6.4.6`** (corrige a crítica e todas as de `<=6.4.5`) |
| esbuild 0.21.5 (via vite) | transitiva | moderada | GHSA-67mh-4wv8-2f99 (qualquer site lê respostas do servidor de dev) | idem, só em `dev` | resolvida pelo vite 6.4.6 (esbuild 0.25.12) |
| **cross-spawn 7.0.6** (via eslint) | transitiva (dev) | **crítica** (+2 altas) | GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f (injeção de comando/argumentos **no Windows**) | só em máquina Windows ao rodar eslint; CI é Linux | `npm update cross-spawn` → 7.1.2 (sem alterar `package.json`) |
| @typescript-eslint/* (5 pacotes) e typescript-eslint 8.72.2 | direta (dev) + transitivas | moderada | via minimatch | só lint | `typescript-eslint@8.77.0` |
| minimatch 10.2.6 (em typescript-estree) | transitiva | moderada | GHSA-g3hv-75wg-m249 (DoS), GHSA-c859-jr93-m5j4 | só lint | resolvida pelo item acima (minimatch 11.0.22) |
| postcss-selector-parser 6.1.5 (via @tailwindcss/typography) | transitiva (dev), **fixada por `overrides`** | moderada | GHSA-67xj-gfww-g738 (CPU quadrática) | só no build, com CSS do próprio projeto (entrada confiável) | `overrides` → **6.1.6** (e atualizar o teste que fixa a versão, ver abaixo) |
| @tailwindcss/typography 0.5.20 | direta (dev) | moderada | só reflete o item anterior | — | mesma correção; **não** aplicar o `fix` sugerido pelo npm (rebaixa para 0.5.4) |

**Resultado do experimento (cópia descartável):** com `vite ^6.4.6`, override `postcss-selector-parser 6.1.6`, `typescript-eslint 8.77.0` e `cross-spawn` 7.1.2 → `npm audit` = **0 vulnerabilidades**; `eslint` 0 erros (9 avisos que já existiam); `tsc` limpo; `vite build` de produção OK (7,6 s); `npm test` 1256/1257, **a única falha é o teste que fixa deliberadamente `postcss-selector-parser` em 6.1.5** (`lockfile pins the patched Tailwind-compatible selector parser 6.x backport`) e precisa ser atualizado junto com o override. `@vitejs/plugin-react-swc` 3.x já aceita vite 6 (peer `^4 || … || ^8`).

**Não recomendado agora:** `npm audit fix --force` (levaria ao vite 8, salto de 3 majors, e rebaixa o `@tailwindcss/typography`). Vite 6.4.6 é a menor mudança que zera os achados.

**Risco de breaking change (vite 5 → 6):** baixo a moderado — vite 6 muda o Node mínimo (≥18; o projeto usa 22), a API de ambiente e o `resolve.conditions`; o projeto tem `vite.config.ts` com plugins próprios e a guarda de ambiente (`envGuardCore`/branqueamento de `VITE_SUPABASE_*`). **Validação obrigatória na PR de atualização:** (a) os três builds `VERCEL_ENV=preview|production|development` com a contagem de ocorrências da URL/chave (esperado 0/0, 1/1, 0/0); (b) `npm test`, `tsc`, `eslint`; (c) os 4 grupos de testes de interface do GitHub; (d) `vite preview` abrindo o app; (e) conferir o deployment de preview da própria PR. Sugestão de lote: **uma PR só** de dependências (app **e** backup, incluindo `bun.lock` e o teste do selector parser), separada de qualquer migration, **antes** do P7 para não misturar causas.
**Medida imediata sem mexer em dependências:** não rodar `npm run dev` em rede aberta (ou trocar `server.host` para `localhost`), já que a crítica do vite só vale com o servidor de desenvolvimento ligado.

### 2.2 Dependências do backup (`scripts/backup`, introduzidas pela #425) — 26 achados (18 críticos, 3 altos)
| Origem | Detalhe | Caminho de produção? | Correção |
|---|---|---|---|
| `@aws-sdk/client-s3 3.700.0` + 16 pacotes `@aws-sdk/*` | 17 críticos (cadeia do SDK) e `fast-xml-parser` crítico (≤5.12.0) usado para ler respostas XML do S3 | **sim** — é o cliente que o backup usa (dentro do workflow desligado) | **`@aws-sdk/client-s3` fixado em `3.1197.0` (versão exata, sem `^`, sem `latest`)**: zera todos os críticos do caminho de execução |
| `s3rver 3.7.1` (+ busboy, dicer, koa, fast-xml-parser 3.x) | 3 altas, 1 baixa, 1 moderada | **não** — emulador S3 **só dos testes locais** (escuta em `127.0.0.1`, portas 17801–17803) | manter como devDependency; **`npm ci --omit=dev` no workflow** para nunca instalá-lo no job que tem os segredos; o npm sugere "rebaixar" para 2.2.9, o que não deve ser feito |
**Versão recomendada, exata:** `"@aws-sdk/client-s3": "3.1197.0"` em `scripts/backup/package.json`, com o `package-lock.json` regenerado (integridade `sha512-xnWa0OaopKKAbVJ/d8sMuFCbMNhnqq5+IHnDBtUhwLFPg/vc/oFX/ubaVeAyYynQfqwQ24L/Rh+bQzBe96/5Rw==`, igual no registro do npm e no lockfile da cópia de teste) e o `npm ci` do workflow garantindo a mesma árvore. Referência móvel (`latest`, `^`) **não** deve ser usada em nenhum documento nem no `package.json`: uma atualização silenciosa alteraria o caminho que toca nos segredos do backup. **Ressalva de maturidade:** a `3.1197.0` foi publicada em 23/12/2026 às 19:52 UTC, **poucas horas antes** dos testes; na PR de dependências, repetir `npm audit` e `verify_storage_bytes` com a versão exata escolhida e, se a política for esperar maturação, usar a versão estável mais antiga que também zere os críticos do caminho de execução (a ser medida então), sempre **exata**.
**Compatibilidade e validação (cópia descartável, repositório intacto):** engine do pacote `node >=20` (workflow usa Node 22); `verify_storage_bytes` **24/24** (cópia, incremental, append-only, versões, corrupção, restauração, metadados × bytes, CLI de ponta a ponta); autoteste do `backup_horario` **9/9**; `npm audit --omit=dev` em `scripts/backup` = **0**; completo = 5 achados, todos do `s3rver` (emulador só dos testes, `127.0.0.1`). **Nunca** aplicar o "fix" sugerido pelo npm para o s3rver (rebaixar para 2.2.9). **Ajuste necessário no workflow** (na PR de dependências): `npm ci --prefix scripts/backup --omit=dev --ignore-scripts`, e o teste `backup-horario` que hoje exige a linha sem `--omit=dev`. **Não validado:** o SDK novo contra o Supabase Storage/destino reais (continua dependendo das credenciais).

### 2.3 Funções Edge
Importam de `npm:`/`https://`/`jsr:` com versões resolvidas na publicação; **não entram no `npm audit`**. Item de verificação do P7: conferir, no log de cada publicação, as versões resolvidas (`@supabase/supabase-js`, `stripe`) contra o último advisory publicado. Não há evidência de vulnerabilidade aberta; é um ponto de leitura, não um achado.

## 3. Preparação operacional P2

### 3.1 Inventário do hospedado (linha de base da janela)
Supabase `filsjhnfrpnqukedlkhf` (Free, PG17, us-east-1): 77 migrations (última 0230); 38 rotinas ativas; ledger 57 / ledger da plataforma 49 linhas; 9 pagamentos confirmados/estornados; 22 `stripe_events` (28/10–15/11), 0 pendentes; segredo `edge_base_url` **ausente**; funções conforme §1. Pendentes para aplicar: **0231, 0232, 0234, 0235, 0236, 0237, 0238, 0239, 0240, 0241, 0242**. **0233: não aplicar (substituída pela 0241; ver §3.2a).** Os pré/pós-checks do P8 (`supabase/ops/p8_precheck.sql`, `p8_poscheck.sql`) e a conferência H2 (`h2_conferencia.sql`) só leem.

### 3.2 Dependências entre migrations, funções e webhooks
| Item | Depende de | Observação |
|---|---|---|
| 0231, 0232, 0235(*), 0236, 0237, 0238, 0239, 0240 | independentes entre si | (*) 0235 reescreve rotinas que a 0234 criou: **0234 antes da 0235** |
| 0241 | 0234 | cria o isolamento de endereço; exige o segredo `edge_base_url` (formato `^https://[a-z0-9]{10,40}\.supabase\.co$`) **antes de qualquer rotina por URL relativa** |
| 0242 | 0234, 0238, 0241 | recusa aplicar sem a 0241; grava só URL relativa `/functions/v1/payments` |
| `platform-billing` (publicar) | 0234+0235+0243 aplicadas e V1 verde | V1 importa os mesmos módulos que serão publicados |
| `purge-files`, `account-recovery`, `support-admin`, `video` | 0234/0235 (rotinas) | uma por vez, esperando uma rodada |
| `payments` (publicar) | 0242 aplicada | `payments` novo sem a 0242 responde 500 a aviso de estorno; o hospedado v37 funciona com 0241+0242 (provado, 10/10) |
| Endpoints de webhook Stripe | `payments` novo publicado | só então ampliar os eventos e pôr os segredos na lista; nunca antes |
| MFA ligar (`mfa_enforcement`) | 0240 + primeiro TOTP real | ligar antes disso tranca o dono fora das ações de dinheiro/administração |

### 3.2a Destino da migration 0233: **SUBSTITUÍDA pela 0241 — o arquivo permanece, a 0233 nunca é aplicada no hospedado**
**Decisão:** a 0233 fica no repositório (histórico, testes de cadeia e hash) e **não consta, nem constará, como aplicada no Supabase hospedado**. O hospedado terá 0231, 0232, 0234… e **nenhuma 0233** — lacuna intencional.

**O que ela faz e por que a 0241 a substitui.** A 0233 só redefine `health_cron()` (34 linhas, nenhum outro objeto, nada apagado): lê o histórico do `pg_cron` uma vez, só as últimas 24 h. A 0241 **redefine a mesma função** com o mesmo desenho **e** soma o resultado das rotinas de borda. Não há relação com a retenção do histórico (proposta separada e adiada): a decisão de retenção não bloqueia mais nada do P2–P11.

**Provas locais (23/12, três bancos descartáveis):**
| Teste | Resultado |
|---|---|
| 0001–0232 + 0234, 0235, 0238–0242, **sem** 0233 | tudo aplica sem erro; `health_cron()` executa e lê 24 h numa varredura |
| Estado final **com** 0233 (ordem ascendente) × **sem** 0233 | `health_cron()` **idêntica** (mesmo md5; ambas com a marca da 0241, `cron_edge_runs`) — reconstruir o banco do zero a partir dos arquivos, em ordem, é seguro |
| Pontos intermediários (depois da 0240, antes da 0241), com × sem 0233 | `health_cron()` **diferente** — é a única diferença esperada nas conferências de impressão digital dos checkpoints P5 a P7 (ver abaixo) |
| 0233 aplicada **depois** da 0241 | a marca da 0241 **some**: regressão confirmada (a 0233 sobrescreve a versão mais completa) |

**Efeito de não aplicar:** entre o P4 e o P8 a Saúde continua com o custo de hoje (~1,8 s por chamada, a cada 10 min), sem dano; o ganho chega com a 0241.

**Como a 0233 é impedida na prática (não basta escrever "não aplicar").**
1. **O repositório não tem mecanismo automático de aplicação de migrations no hospedado.** Não há `supabase/config.toml`; o CLI só é usado em `deploy-functions` (`supabase functions deploy`); nenhum workflow roda `supabase db push`/`migration up`. As migrations vão **arquivo por arquivo, por decisão explícita** (SQL Editor com os passos de `supabase/rollout/passo-NN.sql` gerados por `scripts/split-rollout.mjs` com lista de arquivos informada à mão, ou ferramenta de migration do Supabase com o arquivo escolhido). Logo **nada aplica a 0233 sozinho**: ela só roda se alguém a escolher.
2. **`supabase db push` NÃO é um caminho válido para este projeto — independentemente da 0233.** O histórico remoto usa versões de data/hora (ex.: `20261206012755` = "0230_admin_consumo_de_video_por_casa"), enquanto os arquivos locais usam o número (`0233_…`). O CLI não casa os dois históricos: trataria as 242 migrations como pendentes/fora de ordem e, com `--include-all`, tentaria reaplicar **tudo**. (Raciocínio a partir do formato de histórico e do comportamento documentado do CLI; **não executado**, pois não há CLI nem acesso de escrita aqui e é proibido.) **Regra:** não adotar `db push`.
3. **Como a lista de passos da promoção é montada:** cada etapa do P4–P8 nomeia as migrations pelo número (0231, 0232 | 0238, 0239, 0240 | 0234, 0235 | 0241, 0242). A 0233 não aparece em nenhuma; se o plano mudar para "aplicar tudo que falta em ordem", ela entraria **antes** da 0234/0241 (ordem ascendente) e seria sobrescrita pela 0241 — inofensivo, mas desnecessário. O perigo real é só **aplicá-la depois da 0241**.
4. **Verificação objetiva (somente leitura), no pós-check do P8 e em qualquer reconstrução:** `select pg_get_functiondef('public.health_cron()'::regprocedure) like '%cron_edge_runs%'` deve ser **true** depois da 0241. Se vier **false**, alguém aplicou a 0233 (ou a 0241 não foi aplicada): interromper e reaplicar a 0241 (idempotente).
5. **Regra permanente:** migrations só em **ordem ascendente**; **nunca** reexecutar a 0233 depois da 0241; **nunca** rodar `0233_rollback.sql` com a 0241 ativa (voltaria à versão da 0157). Reconstrução do zero a partir do repositório: em ordem, de 0001 a 0242, é segura (provado acima).

**Checkpoints de impressão digital (`comparar.mjs banco`, `MAX_MIGRATION=N`).** O harness aplica **todos** os arquivos até N, inclusive a 0233, e não tem opção de excluí-la. Nos checkpoints com N entre 0233 e 0240 (P5–P7) o hospedado não terá a 0233 e o repositório terá a versão antiga de `health_cron()`: a **única diferença esperada** é `funcao|health_cron()`, que **desaparece** no checkpoint pós-0241/0242 (provado). Qualquer outra diferença continua sendo falha. (Tratar a diferença por `nivelamento_aceitas.json` ou por uma opção do harness exigiria mudar arquivos de código/dados — **fica para uma PR própria, não nesta etapa**.)

**Alternativas se, no futuro, se quiser impedir a 0233 por construção (nenhuma executada; todas exigem PR própria e autorização):**
| Alternativa | Como | Risco / custo | Recomendação |
|---|---|---|---|
| A. Manter como está (lista explícita + regra + checagem do item 4) | nenhuma mudança | depende de disciplina humana; mitigada pela checagem objetiva | **adotada agora** |
| B. Neutralizar o corpo da 0233 | trocar a função por um `do $$ … $$` que recusa se `health_cron()` já tiver a marca da 0241 | altera um arquivo versionado (muda o hash em `plano-promocao-hashes` e nos testes de cadeia); evita a regressão mesmo por engano | boa, numa PR de código |
| C. Mover/renomear para `supabase/migrations/superseded/` (ou `.disabled`) | o harness (`readdirSync` sem recursão) passa a ignorá-la | quebra `verify_0233`, `verify_cadeia_*` e `plano-promocao-hashes`, que a referenciam; reduz o harness local a 241 arquivos | só com ajuste dos testes |
| D. `supabase migration repair --status applied 0233` (ou inserir a linha no histórico) | marcaria a 0233 como "aplicada" sem executar | **falsifica o histórico** (o banco não tem o que o histórico afirma) e só faria sentido num fluxo por CLI, que o projeto não usa (item 2) | **não recomendado** |
| E. Remover o arquivo | apaga a 0233 do repositório | perde histórico/rollback documentado; quebra testes | não recomendado |
**Sequência recomendada se B ou C for escolhida:** (1) PR de código separada, com testes ajustados e CI verde; (2) merge; (3) só então o P6. Nada disso é pré-requisito do P2.

**Rollback e a 0233.** Como a 0233 **nunca é aplicada**, **não existe reversão da 0233 a fazer** em nenhuma tabela de rollback do P2–P11. O que acontece na reversão: `0241_rollback.sql` devolve `health_cron()` à definição da 0233 (mais leve que a original da 0157; funcional mesmo sem a 0233 aplicada) — comportamento aceito e já testado.

### 3.3 Sequência exata e critérios (resumo operacional; o detalhe por linha está no plano §6.3)
| Etapa | Ação (somente com autorização) | Aprova se (objetivo) | Interrompe se |
|---|---|---|---|
| **P2** | export de segurança; guardar fonte hospedada de cada função e `comparar.mjs`/`comparar_cron.mjs`; criar `edge_base_url` no cofre | `count(*)` do segredo = 1 e formato válido; 38 rotinas ativas; export com checksum guardado fora do projeto | qualquer divergência na linha de base |
| **P3** (V1) | rodar o validador Stripe TEST da cobrança automática, a partir da `main` | 20/20 e "conta em modo TESTE confirmada" | qualquer FAIL ou conta que não seja TESTE |
| **P4** | 0231 → 0232 | impressão digital do banco = repositório até 0232 | diferença além das 2 funções |
| **P5** | 0238 → 0239 → 0240 (uma por vez) | 57/49 linhas dos livros com checksum idêntico e `mode='desconhecido'`; UPDATE/DELETE/TRUNCATE nos livros recusados; `mfa_enforcement` desligada | contagem ou checksum mudou |
| **P6** | 0234 → 0235 (a 0233 **não** entra) | `comparar_cron` das 38 rotinas igual; `admin_cron_edge_status()` com 6 rotinas | nome/agenda diferente |
| **P7** | publicar `purge-files` → `account-recovery` → `support-admin` → `video` → `platform-billing` | `comparar.mjs` igual ao repositório; 401/403 sem segredo; 0 anomalia nova em 1 rodada | 5xx novo ou anomalia |
| **P8** (janela única) | pré-check → 0241 → 0242 → publicar `payments` → pós-check | todas as linhas do pós-check `ok = true`; nenhum `erro_envio` | qualquer linha falha: reverter na ordem inversa |
| **P9** (H2) | ver §5 | tabela de cenários completa + `h2_conferencia.sql` todo `ok` | lançamento sem `txn_`, duplicado ou de outro modo |
| **P10** | primeiro TOTP, testar acesso e recuperação, só então ligar a chave | dono em aal2 opera; sem aal2 é recusado | dono sem acesso → desligar a chave |
| **P11** | 0236 → 0237 | assessor do Supabase como no G4 | só após ~30 dias de tráfego |
Entre P4 e P8: pelo menos 1 h de rotinas sem anomalia (`cron_edge_anomalies` sem linha nova) e `ledger_divergencias` sem linha nova.

### 3.4 Backup, restauração e verificação de integridade
**Antes do P4 (mínimo):** `pg_dump -Fc` (esquemas `public`, `auth`, `storage`) **cifrado** (`age`), guardado **fora** do projeto, com sha256 do arquivo e contagem de linhas das tabelas críticas (`payments`, livros, `profiles`, `storage.objects`). **Camadas distintas** (não se confundem): dados `public` · Auth (mesmo dump, sensível) · metadados do Storage (mesmo dump) · **bytes** do Storage (cópia à parte, `storage_bytes.mjs`) · fora de qualquer dump: secrets, funções Edge, webhooks Stripe, configuração do Auth, configuração Vercel.
**Restauração (ensaio):** projeto/banco descartável → `pg_restore` (Auth → public → metadados do Storage; ordem e GRANTs em `PLANO_DE_REVERSAO_E_INCIDENTES.md`) → bytes do manifesto desejado → conferência cruzada dos metadados × bytes. Aprova se: contagens iguais às de antes; `storage_bytes` `verificar` sem divergência; login de um usuário de teste funciona; uma função de leitura responde. **Limites reais:** o plano Free **não tem PITR**: o RPO de 1 h do backup horário é "melhor esforço" e só vale depois de configurado e testado; a restauração **hospedada** nunca foi ensaiada; a cópia dos bytes nunca falou com o Storage real.

### 3.5 Reversão por etapa — e quando reverter NÃO é seguro
| Etapa | Reversão | Segura? |
|---|---|---|
| 0231/0232/0236/0237 | `rollback/*` correspondente | sim (definições antigas restauradas; 0237 devolve as políticas) |
| 0233 | **nada a reverter: nunca é aplicada** (§3.2a); `0233_rollback.sql` não faz parte de nenhum plano de reversão e **não** deve ser rodado com a 0241 ativa | — |
| 0234 → 0235 | reverter 0235 e depois 0234 (devolve as 8 rotinas à definição exportada em 19/12) | sim, **se feito na ordem inversa** |
| 0238, 0239, 0240 | arquivam (renomeiam) tabelas novas, **não apagam** divergências nem lançamentos; a imutabilidade deixa de existir | sim; **depois de lançamentos reais com referência Stripe, reverter 0238 não os desfaz** (as colunas aditivas ficam) |
| 0241 | recusa enquanto a 0242 estiver ativa | sim, só depois da 0242 |
| 0242 | arquiva contestações, desativa a rotina diária; **lançamentos do livro ficam (imutáveis)** | **não é um desfazer financeiro**: se já houve estorno/disputa lançado, a correção é por lançamento compensatório, nunca por apagar |
| Publicar função | republicar a fonte guardada no P2 | sim; **exceção:** `payments`/`platform-billing` depois de eventos já processados — o código antigo não reprocessa o que o novo registrou |
| Secret `edge_base_url` | recriar/atualizar | seguro; **apagar** com 0241 ativa faz as rotinas terminarem em `erro_envio` |
| Webhooks Stripe | restaurar a lista de eventos anterior | seguro; eventos perdidos voltam por *Resend*/`stripe events resend` (até 30 dias) e pela conciliação diária |
| Ligar MFA | desligar a chave (`admin_set_mfa_enforcement(false)`) | sim, desde que alguém ainda opere como administrador |
**Não há reversão segura de:** exclusão de previews/deployments; dinheiro realmente cobrado ou estornado na Stripe; e-mails/avisos já enviados.

### 3.6 Critérios de interrupção imediata e recuperação
Interromper e **não avançar** ao primeiro de: `cron_edge_anomalies` com linha nova; `ledger_divergencias` nova não prevista; 5xx novo em função recém-publicada; `erro_envio` em rotina; contagem/checksum dos livros diferente da linha de base; `stripe_events` com `processed_at` nulo por mais de uma rodada; qualquer evento `livemode=true` aparecendo; login/painel do site com erro novo no console. **Recuperação:** reverter só a etapa corrente (§3.5), reconferir a linha de base (`p8_precheck`), registrar o motivo antes de tentar de novo, e só repetir com condição alterada.

### 3.6a Conferência de consistência da sequência P2–P11 (sem dependência contraditória)
| Verificação | Resultado |
|---|---|
| 0234 antes da 0235 (0235 reescreve rotinas criadas pela 0234) | P6 aplica 0234 → 0235 na mesma janela; reversão inversa (0235 → 0234) |
| 0241 exige 0234 | 0234 é P6, 0241 é P8 ✓ |
| 0242 exige 0234, 0238 e 0241 (recusa sem a 0241; `verify_0242`) | 0238 é P5, 0234 é P6, 0241 vem imediatamente antes da 0242 no P8 ✓ |
| `payments` novo exige 0242 (senão 500 em aviso de estorno) | publicação **depois** da 0242 no P8 ✓; `payments` v37 hospedado com 0241+0242 é compatível (10/10) ✓ |
| Funções novas × banco antigo (P7 antes do P8) | `cron_run_finish` só roda com `run_id` (existe só após a 0241): sem a 0241 não é chamada ✓; `mfa_enforced` (0240, P5) e `ledger_divergence_record` (0239, P5) já existem quando as funções que as usam sobem ✓; nenhuma migration exige função nova ✓ |
| `account-recovery` e `platform-billing` abaixo do desenho sem a 0235 | sobem no P7, depois da 0235 (P6) ✓ |
| V1 antes de 0234/0235 e de publicar `platform-billing` | P3 ✓ (V1 importa o código da `main`, que é o que será publicado) |
| 0241 com função antiga | só marca execuções como `sem_conclusao` (sem dano) ✓ — e as funções já são as novas (P7) |
| `edge_base_url` | criado no P2, antes de qualquer rotina por URL relativa (0242, P8); as rotinas da 0234 usam URL por extenso e não dependem dele ✓ |
| MFA (P10) | só depois da 0240 (P5) e do 1º TOTP ✓ |
| 0236/0237 (P11) | independentes; ~30 dias de tráfego ✓ |
| 0233 | removida da sequência e **não aplicada** (§3.2a) — nenhuma etapa a exige; reconstrução em ordem de 0001 a 0242 continua válida ✓ |
**Resultado:** sem dependência circular nem contraditória; as únicas ordens estritas são 0234→0235, 0234→0241→0242, 0238→0242 e 0242→publicar `payments`. O teste `plano-promocao-sequencia` continua exigindo a mesma sequência nos 5 documentos.

### 3.7 O que o proprietário precisa fornecer ou conferir (nomes apenas; nunca valores no chat)
| Onde | Nome | Para quê |
|---|---|---|
| Cofre do Supabase (Vault) | `edge_base_url` (valor = endereço do projeto de produção, sem barra final) | P2/P8; sem ele as rotinas por URL relativa não enviam |
| Segredos de funções (já existentes, **conferir presença**) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PLATFORM_STRIPE_SECRET_KEY`, `PLATFORM_STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `OPENROUTER_API_KEY`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `DAILY_API_KEY`, `DAILY_WEBHOOK_HMAC`, `CONECTA_MODELS` | uso das funções |
| Mudança no P9 | `STRIPE_WEBHOOK_SECRET` passa a conter **os `whsec_` dos endpoints ativos separados por vírgula** (até 5) | endpoints principal e sandbox para `payments` |
| Cofre (conferir presença) | `cron_secret`, `platform_billing_cron_secret`, `recovery_cron_secret`, `video_cron_secret`, `push_webhook_secret`, `tax_id_key`, `vapid_private` | rotinas e avisos |
| GitHub (Actions) | ambiente `stripe-teste` + secret `STRIPE_TEST_SECRET` (chave `sk_test_`) | V1 e H2 |
| GitHub (Actions) | `SUPABASE_ACCESS_TOKEN` (publicação de funções) | P7/P8 |
| GitHub, ambiente `backup` | variável `BACKUP_ATIVO`; secrets `BACKUP_DB_URL`, `BACKUP_AGE_RECIPIENT`, `BACKUP_S3_ENDPOINT/ACCESS_KEY_ID/SECRET_ACCESS_KEY/REGION`, `BACKUP_DEST_ENDPOINT/ACCESS_KEY_ID/SECRET_ACCESS_KEY/REGION`, `BACKUP_RCLONE_REMOTE` (e `BACKUP_DEST_TYPE/PROVIDER` se usar o rclone) | backup horário (desligado) |
| Stripe (Dashboard) | ampliar os eventos dos endpoints (listas exatas no plano §6.4); remover/manter o endpoint sandbox duplicado | P9 |
| Vercel | token com escopo do projeto (`VERCEL_TOKEN`) e as ações do §4 | isolamento |
| Decisões suas | retenção do histórico do cron (**proposta separada e adiada; não bloqueia o P2–P11**); Termos/parecer; preços; cobrança real mínima antes de `payments_enabled`; plano Pro/PITR | lançamento |

## 4. Vercel e previews — inventário de 23/12/2026
Arquivo: `inventario_deployments.csv` (id, alvo, data, estado, SHA, anterior à #413, aliases; sem valores secretos).
| Classe | Quantidade | Observação |
|---|---|---|
| Deployments listados (únicos) | **188** | a API lista de 28/10 a hoje (leitura em páginas de 40, sem truncamento) |
| Produção (alvo production) | 59 | **1 atual** (`dpl_ErPV…`, 4 aliases: os 2 domínios próprios, `ile-conecta.vercel.app` e o alias do time); 58 anteriores (46 deles também criados antes da #413 — **por isso a coluna `anterior_a_413` sozinha NÃO serve de filtro de exclusão**) |
| Previews | **129** | **104** criados **antes** da #413 (18/12 12:38 UTC; podem conter URL e chave de produção no pacote), 25 depois (build com a guarda) |
| Previews antigos com alias ativo | 55 de 104 | aliases `…-git-<branch>-…vercel.app` |
| Aliases no projeto | **424** | 72 apontam a deployments da lista; **352 apontam a deployments que a API não lista mais** (órfãos: respondem erro; sem uso) |
| Alias com *protection bypass* | 1 | existe um segredo de bypass de proteção em um alias antigo (valor não lido); deve ser revogado antes de ativar a proteção, pois contorna-a |
**Sobre os "181":** a contagem de hoje é 129 previews (+59 de produção = 188). Não consigo reconciliar o 181 anterior (o CSV original não foi versionado); pode ter incluído deployments já removidos pela retenção da Vercel ou os de produção antigos. O inventário acima passa a ser a referência.

**Garantias da lista de exclusão (verificadas ao gerar o CSV, com falha automática se violadas):** `proposta_exclusao = 1` exige `alvo = preview` **e** criado antes da #413 **e** sem alias de domínio **e** diferente do deployment atual; resultado: **104 linhas, 0 de produção, 0 com alias de domínio, 0 atual**; os 59 deployments de produção (incl. o atual `dpl_ErPV…`) e os 25 previews recentes têm `proposta_exclusao = 0`. Antes de qualquer exclusão real o script/procedimento deve **reler a API** e recusar um id que, no momento, seja produção ou tenha alias de domínio (a lista pode envelhecer).

**Sequência segura (nada executado; cada passo com autorização):** (0) `isolamento.mjs verificar` (leitura) · (1) revogar o bypass do alias antigo · (2) restringir `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` ao alvo production (`aplicar --passo=1`, com snapshot) · (3) ativar Vercel Authentication *Standard Protection* (`aplicar --passo=2`) e **provar em UM preview antigo** que pede login (se alcançar os antigos, parar aqui) · (4) só se não alcançar: excluir em lotes de 20 **somente as linhas com `proposta_exclusao = 1`** (os **104 previews anteriores à #413, identificados um a um no CSV**) conferindo produção READY a cada lote · (5) limpar aliases órfãos. Riscos, reversão e o que não tem volta: `ISOLAMENTO_VERCEL_E_PREVIEWS.md`.

## 5. Homologação e pagamentos — V1 × H2 (distintas; **nenhuma executada**)
| | **V1** — cobrança automática da PLATAFORMA (`platform-billing`, conta da plataforma) | **H2** — Connect (`payments`, conta conectada) |
|---|---|---|
| Comprovável **localmente** (já feito) | idempotência, 1 PaymentIntent, 1 baixa, retomada após queda: autoteste 20/20, Stripe **simulado**; `platform-billing` × banco | estorno parcial/total, comissão, disputa, conciliação, vários segredos com assinatura HMAC real, 38/38 `verify_edge_x_banco`, `payments` v37 × banco 10/10 |
| Exige **Stripe TEST** | cartão salvo de teste, PaymentIntent real em modo TESTE, queda simulada no meio | cobrança direta na conta conectada de teste; estorno parcial com e sem devolução de comissão; cartão de disputa de teste; *Resend* de evento; rotina de conciliação |
| Exige **Supabase hospedado** | não (o validador não toca no banco) | sim: P8 concluído (0241+0242+`payments`), endpoint Connect TEST ampliado, `h2_conferencia.sql` |
| Quando | depois do P1 (feito) e **antes** de 0234/0235 e de publicar `platform-billing` (P3) | só depois do P8 (P9) |
| Pré-requisito do proprietário | `sk_test_` no ambiente `stripe-teste` | idem + endpoints ampliados + lista de segredos |
Preservado: **Connect** (cobrança direta, comissão, estornos, disputas, endpoint → `payments`) ≠ **platform-billing** (assinatura/uso da casa pela plataforma, endpoint → `platform-billing`). Nenhuma cobrança foi criada, nenhum webhook alterado, nenhuma chamada financeira feita nesta etapa. Roteiros: `VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md` (V1) e `HOMOLOGACAO_API_REAL_LOCAL.md` (H2).

## 6. Bloqueios reais
**Para a homologação (próxima janela):** (a) autorização do proprietário para P2–P8; (b) `edge_base_url` no cofre; (c) `stripe-teste` + `STRIPE_TEST_SECRET`; (d) lista de segredos de webhook e eventos dos endpoints (só no P9). **Para o lançamento público:** P4–P9 executados e verdes; MFA real testado; backup com destino real e restauração hospedada ensaiada (Free sem PITR); isolamento Vercel aplicado; atualização das dependências de desenvolvimento (§2) e do backup (§2.2); cobrança real mínima antes de `payments_enabled`; decisões jurídicas e de preço; teste de vídeo em 3 dispositivos.
