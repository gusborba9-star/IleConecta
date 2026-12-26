# Isolamento Vercel (Development / Preview / Production) e contenção dos previews antigos — 23/12/2026

**Estado:** procedimento **preparado e testado** (`scripts/vercel/isolamento.mjs`, `tests/vercel-isolamento.test.mjs` 8/8 com a API da Vercel simulada). **Nada foi aplicado** na Vercel; qualquer passo exige autorização explícita.

> **Números vigentes em 26/12/2026:** 107 deployments (30 de produção, 77 previews); 41 sem a guarda. A Vercel elimina os antigos no plano Hobby, então `inventario_deployments.csv` está defasado: reler antes de usar.
>
> **Números de 24/12 (histórico, `inventario_deployments.csv`):** 197 deployments = 59 de produção (1 atual) + 138 previews (104 sem a guarda da #413, 34 com). Também **46 deployments antigos de produção** são anteriores à guarda e públicos: não são propostos para exclusão (servem de retorno); quem os contém é o passo 2 (Vercel Authentication). Deployment atual de produção: `dpl_ErPVFvfikgBiEBNTkqUkuKtUTqrE`. Regerar antes de qualquer exclusão: `scripts/vercel/inventario.mjs`. Os "181" citados abaixo são a contagem de 18/12.

## 1. A "divergência": o que está documentado, o que foi observado, o que de fato vale
| Camada | Documentado | Observado em 23/12/2026 | Conclusão |
|---|---|---|---|
| Configuração hospedada (Vercel) | passo 1 da contenção: restringir `VITE_SUPABASE_*` ao alvo production (**não aplicado**) | `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com alvos **production, preview e development** (leitura somente-leitura) | coerente com o "não aplicado"; **a configuração hospedada ainda NÃO isola** |
| Construção (camada 1b, `vite.config.ts` + `envGuardCore`) | Preview/Development com a URL de produção saem com as variáveis em branco | **executado hoje**: build com `VERCEL_ENV=preview` → 0 ocorrências da referência do projeto e 0 da chave no pacote; `development` → 0 e 0; `production` → 1 e 1 | funciona para builds **novos** (depois da #413) |
| Execução (camada 1, guarda de host) | só os domínios de produção usam o backend de produção | coberta por `tests/env-guard.test.mjs` | vale para o código que a contém |
| Proteção de acesso | passo 2: ativar Vercel Authentication nos previews (**não aplicado**) | `ssoProtection` e `passwordProtection` **desativadas**; plano Hobby | previews e URLs de deployment são **públicos** |
**Onde estava a imprecisão:** a descrição anterior da PR dizia "Preview/Dev sem URL/chave de produção". Isso é verdade para o **pacote gerado** pelas builds novas, **não** para a **configuração hospedada**, que ainda entrega as variáveis a esses alvos. Os documentos já diziam que a camada 2 não estava aplicada; a frase da PR é que foi imprecisa e foi corrigida.

## 2. Risco real dos 181 previews antigos
- São deployments **anteriores à #413**: a URL do projeto e a chave **publicável** (`sb_publishable_…`, pública por desenho, a mesma do site de produção) estão **dentro do pacote**, e eles são **públicos** (sem Vercel Authentication).
- O que isso permite: qualquer pessoa com a URL de um desses previews abre o app antigo apontando para o **backend de produção** — o mesmo que ela já alcança pelo site de produção, porém com **código antigo** (correções de segurança e de regras posteriores ausentes no cliente). A barreira real é a RLS e as funções do banco (auditadas), não a chave.
- Não é vazamento de segredo; é **superfície desnecessária** (código antigo exposto e testes acidentais gravando em produção). Prioridade: média; passo de baixo custo.

## 3. Procedimento seguro (cada passo = autorização; `plano` e `verificar` não alteram nada)
0. `node scripts/vercel/isolamento.mjs plano` e `VERCEL_TOKEN=… node scripts/vercel/isolamento.mjs verificar` (somente leitura; mostra nomes, alvos e **host**, nunca valores; termina com código 3 enquanto não estiver isolado).
1. **Variáveis só em production:** `AUTORIZADO_PELO_PROPRIETARIO=sim VERCEL_TOKEN=… node scripts/vercel/isolamento.mjs aplicar --passo=1 --confirmo --arquivo=vercel-envs-antes.json`. Recusa se o estado não for exatamente o esperado; grava snapshot; afeta só builds **futuros** (deployments existentes e a produção atual não mudam; a produção continua com as variáveis). Efeito nos Previews novos: modo demonstração, que a guarda de build já produz.
2. **Vercel Authentication (Standard Protection, `all_except_custom_domains`):** `… aplicar --passo=2 --confirmo`. Segundo a documentação da Vercel, vale para deployments **existentes e futuros**, está disponível no plano Hobby e **não protege os domínios de produção** (`ileconecta.com.br`, `www`, `ile-conecta.vercel.app`). **Confirmar em UM preview antigo:** abrir sem login deve pedir login da Vercel (401/redirecionamento) — é a leitura que decide o passo 3.
3. **Só se o passo 2 não alcançar os antigos:** excluir os 104 propostos (irreversível). Regras: usar o inventário (`inventario_deployments.csv`); só as linhas com `proposta_exclusao = 1`; **nunca** o deployment atual de produção (coluna `atual_producao`) nem deployments que sejam alvo de domínio de produção; lotes de 20 e, depois de cada lote, conferir que a produção segue `READY` e o site abre; guardar a lista excluída.
4. Limpar os aliases órfãos (apontam para deployments que respondem 404) — depois do passo 3.
**Reversão:** passo 1 → `reverter --arquivo=vercel-envs-antes.json --confirmo` (devolve os 3 alvos); passo 2 → desativar a Vercel Authentication (**reexpõe todos os deployments**); passo 3 não tem reversão (por isso vem por último).

## 4. Riscos de cada passo
| Passo | Risco | Mitigação |
|---|---|---|
| 1 | build de Preview/Development fica sem backend (esperado) | a guarda já fazia o mesmo; produção não é tocada; reverter por snapshot |
| 2 | URLs `*.vercel.app` de **deployment** (não os domínios) deixam de abrir sem login: links antigos de preview compartilhados deixam de funcionar para quem não é do time (Hobby aceita **um** usuário externo) | produção usa domínios próprios; CI usa servidor local; bots de pré-visualização social usam o domínio de produção |
| 3 | exclusão irreversível; excluir o deployment errado | inventário + exclusões de produção/aliases; lotes pequenos; conferência após cada lote |
**Fora do alcance técnico deste procedimento:** a separação por **projeto Supabase de homologação** (camada 2 completa) continua sendo decisão sua; sem ela, Preview/Development só têm modo demonstração, não um backend de teste.
