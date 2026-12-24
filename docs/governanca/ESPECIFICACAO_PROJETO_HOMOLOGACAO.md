# Especificação do projeto Supabase de homologação — para decisão do proprietário

Status: **proposta guardada para o pré-lançamento; nada criado, alterado ou contratado** (18/12/2026). Em 19/12/2026 o proprietário decidiu construir e validar tudo localmente, sem novo projeto nem Pro durante a construção: ver `DIRETRIZ_CONSTRUCAO_LOCAL.md`. Levantamento feito só por leitura.

## 1. Inventário real da organização (conferido em 18/12/2026)
| Projeto | Ref | Região | Plano da organização | Estado | Uso |
|---|---|---|---|---|---|
| **IleConecta** | `filsjhnfrpnqukedlkhf` | us-east-1 | Free (organização "MINDLY") | ACTIVE_HEALTHY, Postgres 17.11 | **PRODUÇÃO do Ilê Conecta** (153 tabelas, 674 funções, 11 funções de borda, 38 rotinas pg_cron) |
| bortys-teste | `hexapzvbhqqlpuglbjla` | sa-east-1 | Free (mesma organização) | ACTIVE_HEALTHY, Postgres 17.12 | **Outro produto (Bortys)**: 129 tabelas (tenants, memberships, outbox…), 358 funções, 8 usuários, 33 MB |
Confirmações: (a) o projeto de produção é `IleConecta` / `filsjhnfrpnqukedlkhf`, o mesmo das variáveis da Vercel e dos webhooks; (b) **não existe projeto adequado para homologação**: `bortys-teste` pertence a outro produto, tem esquema próprio e dados; usá-lo misturaria produtos e quebraria o isolamento (as migrations do Ilê Conecta colidiriam com o esquema existente). Não foi tocado além de leituras de contagem. (c) O projeto de produção não tem ramificações (branches) do Supabase.

## 2. Restrição que decide o desenho
O plano Free da Supabase permite **2 projetos ativos por organização** ([preços](https://supabase.com/pricing.md)), e a organização já tem 2. Portanto **um terceiro projeto não pode ser criado na organização atual sem uma destas ações**, todas dependentes de você:
| Opção | O que é | Custo (preços públicos conferidos em 17/12/2026) | Prós | Contras |
|---|---|---|---|---|
| **A. Organização Pro + projeto de homologação** | subir a organização para Pro e criar o segundo projeto do Ilê Conecta | Pro a partir de US$ 25/mês, com US$ 10 de crédito de computação (cobre 1 Micro); cada projeto adicional paga a computação Micro (~US$ 10/mês) | Resolve também requisitos de lançamento (sem pausa por inatividade, proteção de senhas vazadas, backups diários); isolamento total do banco | Custo recorrente; o plano vale para a organização inteira (inclui `bortys-teste`) |
| **B. Segunda organização Free só do Ilê Conecta** | nova organização com 2 vagas Free; homologação lá | US$ 0 | Isolamento total sem custo; não mexe na organização atual | Free pausa após 1 semana sem atividade (precisa de rotina de uso); sem backups diários; sem proteção de senhas vazadas (a homologação não precisa disso); administração em duas organizações |
| **C. Ramificação (branch) do projeto de produção** | Supabase Branching | US$ 0,01344 por ramificação-hora (exige Pro) | Esquema espelhado automaticamente | **Está no projeto de produção**: não é isolamento de infraestrutura; exige Pro de qualquer forma; descartada pela regra de não confundir ambientes |
| D. Liberar vaga pausando/excluindo `bortys-teste` | — | US$ 0 | — | Afeta outro produto; **não recomendado** e fora do meu escopo |
**Recomendação:** **B para ensaiar já, sem custo** (organização nova, exclusiva do Ilê Conecta); **migrar para A quando o plano Pro for contratado para o lançamento**, passando então a homologação para a organização Pro (ou mantendo a organização B). Em ambos os casos o projeto de produção permanece intocado, e nenhum projeto principal novo é criado: é um segundo projeto, só de homologação.
Alternativa sem projeto hospedado (já operacional): Postgres local com o ensaio automatizado (seção 6). Ela prova o banco; **não** prova Auth real, funções de borda, Realtime, Storage nem pg_cron.

## 3. Especificação do projeto de homologação
| Item | Valor proposto |
|---|---|
| Nome | `IleConecta-HOMOLOGACAO` (prefixo fixo, nunca igual ao de produção) |
| Organização | Opção B: nova organização `IleConecta Homologacao` (Free). Opção A: organização atual após upgrade |
| Região | us-east-1, a mesma da produção (latência e comportamento iguais; evita diferenças de região nos ensaios) |
| Plano/computação | Free (B) ou Pro com Micro (A) |
| Banco | Postgres 17 (mesma versão major da produção; registrar a menor no fingerprint do ensaio) |
| Extensões | As da produção: `pg_cron`, `pg_net`, `supabase_vault`, `pgcrypto`, `uuid-ossp`, `btree_gist`, `pg_trgm`, `pg_stat_statements` (conferir a lista real da produção antes de criar; `unaccent`, `citext` só se as migrations pedirem) |
| Segredos | **Todos novos e distintos** (Vault `cron_secret`, VAPID, chaves de provedores em modo teste, `RESEND_API_KEY` ausente ou de sandbox, `OPENROUTER_API_KEY` com teto baixo próprio, `DAILY_API_KEY` de teste, Stripe em modo teste com endpoint e segredo de webhook próprios). Nenhum segredo copiado de produção |
| Auth | Confirmação de e-mail desligada para contas `.invalid` de teste ou criação por API administrativa; SMTP desligado/bloqueado; sem provedores sociais reais |
| Cron | Criado pelas migrations, mas **desligado** até a URL das funções apontar para a homologação (conferir `cron.job` sem host de produção) |
| Funções de borda | As 11 publicadas a partir da main, para o projeto de homologação (workflow manual com alvo explícito, protegido pela trava) |
| Dados | Só sintéticos (`supabase/homologacao/seed_sintetico.sql` e ampliações); proibido copiar dado de produção |
| Vercel | Variáveis `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` com alvo **preview** (e development) apontando para a homologação; alvo **production** inalterado |
| Domínio | Preview da Vercel (`*.vercel.app`); sem domínio próprio |
| Custos | Opção B: US$ 0 + custo de IA no ensaio (teto na OpenRouter); Opção A: ver tabela acima |
| Dependências | (1) sua decisão A/B; (2) conta/organização; (3) chaves de teste dos provedores; (4) Vercel: edição das variáveis por alvo; (5) GitHub: segredos do workflow de funções para a homologação (separados dos de produção) |

## 4. Como a homologação nunca será confundida com produção
1. **Nome e ref:** `IleConecta-HOMOLOGACAO`; o ref de produção é conhecido (`filsjhnfrpnqukedlkhf`) e está embutido nas travas.
2. **Trava de código** (`scripts/homologacao/guarda.mjs`): nenhuma ferramenta conecta sem `url`+`ref` coerentes e confirmação `HOMOLOGACAO:<ref>`; qualquer menção ao ref de produção recusa.
3. **Guarda no site (#413):** mesmo errada, a variável de Preview/Development não alcança a produção; na homologação, o ref é diferente e a guarda libera.
4. **Marca no próprio banco:** `platform_settings.environment = "homologacao"` (e `"producao"` em produção) e faixa visível "AMBIENTE DE HOMOLOGAÇÃO — dados fictícios" no site de Preview. Scripts de banco começam checando essa chave e abortam se não for a esperada.
5. **Credenciais separadas:** segredos e chaves de API de cada ambiente em cofres distintos; GitHub Environments `homologacao` e `producao`, com aprovação manual obrigatória no `producao`.
6. **Verificação cruzada:** relatório de nivelamento lista os hosts de cada variável por alvo; CI falha se uma build de Preview contiver o host de produção; e-mails e pagamentos da homologação só em sandbox.
7. **Checagem do SQL:** todo SQL de ensaio é rodado com o ref visível no cabeçalho do próprio comando e conferido contra `get_project` antes do primeiro passo.

## 5. Reconstrução do banco de homologação (do zero, repetível)
1. `node scripts/homologacao/manifesto.mjs` → registrar total e hash do conjunto (hoje 232 migrations, 0001–0233).
2. Conferir `get_project` do alvo (nome, ref, região) e a trava `guarda.mjs` com a confirmação `HOMOLOGACAO:<ref>`.
3. Extensões e Vault (passo único): extensões listadas acima e `cron_secret` novo.
4. Aplicar as migrations **0001–0230** na ordem, em passos pequenos gerados por `scripts/split-rollout.mjs` (até 110 linhas, reexecutáveis); registrar cada passo concluído.
5. Marcar `platform_settings.environment = 'homologacao'`.
6. Seed sintético (`seed_sintetico.sql`, reexecutável).
7. Fingerprint do alvo (`supabase/verify/fingerprint.sql`) e `node scripts/nivelamento/comparar.mjs banco <arquivo>` com `MAX_MIGRATION=230`: **critério de pronto = 0 diferenças** (a única aceita está em `supabase/verify/nivelamento_aceitas.json`).
8. Publicar funções de borda (alvo homologação) e comparar arquivo a arquivo (`comparar.mjs funcao`).
9. Variáveis por alvo na Vercel e smoke do Preview (login com conta sintética, listagem pública).
Para reconstruir: apagar o conteúdo do banco da homologação (só ela) e repetir 3–9. Etapas 1, 2, 7 e 8 são automatizáveis; 3–6 e 9 exigem credenciais, então ficam sob supervisão.

## 6. Ensaio das migrations 0231 e 0232
Já automatizado no Postgres local (`node scripts/homologacao/ensaio_0231_0232.mjs`, 18/12/2026, **ENSAIO OK**):
1. Base 0001–0230 + seed sintético → fingerprint F0 (3.070 objetos).
2. Aplica 0231 e 0232 → fingerprint F1: **muda exatamente 2 funções** (`house_is_hidden`, `referral_on_first_login`), nada mais.
3. Comportamento: casa de conta excluída oculta; casa ativa visível; `verify_0231` 20/20 e `verify_0232` 27/27 (corrida do limite mensal antes/depois, recuperação de erro, concessões sem duplicar, programa desligado).
4. Rollback das duas → F2 **idêntico** a F0.
Na homologação, a mesma sequência com dados representativos: (a) base restaurada do passo 5.7; (b) duas casas com conta ativa e uma com conta excluída; (c) 6 indicações pendentes concorrentes para um limite mensal de 3 (corrida); (d) indicação com erro forçado e retentativa no login seguinte; (e) aplicação passo a passo; (f) mesmas validações do ensaio local, agora com Auth e cron reais; (g) rollback e fingerprint; (h) reaplicação e fingerprint final igual ao de F1.
A **0233** (substituída pela 0241 em 23/12/2026; não será aplicada no hospedado) pode entrar no ensaio **apenas em ordem ascendente, antes da 0241**; reconstruir de 0001 a 0242 é seguro (`PREPARACAO_P2_JANELA_HOMOLOGACAO.md` §3.2a).

## 7. Caminho completo até produção e o que é automatizável
| # | Etapa | Automatizável? | Autorização |
|---|---|---|---|
| 1 | PR com migration, rollback, verificação local, ensaio local e linha "apenas versionado" na matriz | Sim | Merge de PR validado: já delegado |
| 2 | Criar a organização/projeto de homologação, chaves, variáveis por alvo | Não | **Específica** (você) |
| 3 | Reconstruir a homologação (seção 5) e comparar fingerprints | Sim, após 2 | Delegada (só homologação) |
| 4 | Ensaiar a migration/função na homologação com dados sintéticos | Sim | Delegada (só homologação) |
| 5 | Pacote de promoção (SHA, export de segurança, estado anterior, sequência, checagens, rollback, riscos) | Sim (geração) | — |
| 6 | Export de segurança da produção conferido | Parcial (você exporta, eu confiro integridade) | Você |
| 7 | Aplicar em produção, passo a passo, e conferir | Executável por mim, nunca automático | **Específica por migration/função** |
| 8 | Fingerprint pós-aplicação e atualização da matriz/Roadmap | Sim | Delegada |
| 9 | Publicar função de borda em produção | Executável por mim, nunca automático | **Específica** |
| 10 | Pagamentos reais, limpeza de dados de teste, planos pagos, exclusões | Não | **Específica** |
Regra: nenhum workflow aplica nada em produção sozinho; só `workflow_dispatch` manual a partir da main, com Environment `producao` exigindo aprovação.
