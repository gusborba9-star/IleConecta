# Pacote operacional P2 — preparação hospedada (23/12/2026)

**Estado: preparado; NADA executado no hospedado.** Este pacote é só o P2 da sequência canônica (`PLANO_PROMOCAO_UNICO_0231_0237.md` §6.3); o raciocínio geral, dependências e reversões estão em `PREPARACAO_P2_JANELA_HOMOLOGACAO.md`. Aqui: o que precisa estar pronto, como conferir e quando parar. O P2 **não aplica migration, não publica função, não mexe em Stripe, Vercel nem cron**; o único ato que altera o hospedado é **criar um segredo no cofre** (passo P2.6), que exige autorização específica.

## 1. Estado confirmado (leituras de 23/12/2026)
| Item | Estado | Evidência |
|---|---|---|
| `main` | `66dba2dd957842f0fe599331f0da861363ff6b79` | `git`/API; árvore idêntica à do SHA `9339550` (8 checks verdes) |
| Produção Vercel | `dpl_ErPVFvfikgBiEBNTkqUkuKtUTqrE` READY, SHA `66dba2d`, 4 aliases de domínio nele | `list_deployments`; `ileconecta.com.br/version.json` = `66dba2d…` |
| PRs abertas relevantes | **#429** (fechamento integrado: substitui #427 e #428; sem merge) e **#426** (só CI; nunca integrar). As antigas foram classificadas em `FECHAMENTO_TECNICO_2026-12-24.md` §2 | API de PRs e de checks (24/12/2026) |
| Banco hospedado | 77 migrations, última `0230_admin_consumo_de_video_por_casa`; nada de 0231–0242 | `p2_baseline.sql` rodado em leitura (todas as linhas `ok`) |
| Funções Edge hospedadas | `payments` v37, `platform-billing` v40, `account-recovery` v10, `purge-files` v15, `support-admin` v18, `video` v16, `conecta` v39, `assistant-chat` v64, `push-notify` v20, `send-email` v7 (+ `stripe-check`, `asaas-sandbox-check` inertes) | `list_edge_functions` |

## 2. Migrations e sequência exata (arquivos, hash e ordem)
Hash = 16 primeiros hex do sha256 do arquivo na `main` (conferir antes de aplicar; qualquer divergência = **PARE**). Aplicação sempre **um arquivo por vez**, na ordem da tabela, inteiro e sozinho (SQL Editor com os passos de `supabase/rollout/`, ou ferramenta de migration do Supabase com o arquivo escolhido). **Esta é a lista branca: nenhum outro arquivo pode ser aplicado.** Montagem e conferência automáticas: `PROMOCAO_DO_BANCO.md`.
| Etapa | Arquivo | sha256 (16) | Reversão | Exige antes |
|---|---|---|---|---|
| P4 | `0231_casa_excluida_some_da_rede.sql` | `094aadf7ee74f6ac` | `rollback/0231_rollback.sql` | P2, P3 |
| P4 | `0232_indicacao_limite_mensal_sem_corrida.sql` | `cacb85feb25a5447` | `rollback/0232_rollback.sql` | 0231 |
| P5 | `0238_livros_razao_imutaveis.sql` | `f592aebaeae61c4d` | `rollback/0238_rollback.sql` (arquiva) | P4 estável |
| P5 | `0239_conciliacao_de_estornos.sql` | `4479c7336e7c654c` | `rollback/0239_rollback.sql` | 0238 |
| P5 | `0240_mfa_aal2.sql` | `3d1511096d4dfce1` | `rollback/0240_rollback.sql` (arquiva) | 0239 |
| P6 | `0234_rotinas_de_funcoes_robustas.sql` | `1e1cddc11af2c21a` | `rollback/0234_rollback.sql` | V1 verde (P3) |
| P6 | `0235_rotinas_sem_efeito_duplicado.sql` | `1e9ee41d2d66b95e` | `rollback/0235_rollback.sql` | 0234 |
| P6 | `0243_tarifas_completas_da_plataforma.sql` | `93928e01d5019298` | `rollback/0243_rollback.sql` | 0238; antes de publicar `platform-billing` |
| P6 | `0244_tempo_real_sem_sinal_ao_visitante.sql` | `0f27e0e665762bb5` | `rollback/0244_rollback.sql` | nenhuma |
| P6 | `0245_denuncia_e_retirada_de_conteudo.sql` | `b80002c897326323` | `rollback/0245_rollback.sql` (arquiva) | nenhuma |
| P6 | `0246_extrato_da_casa.sql` | `71b93ce330a2904a` | `rollback/0246_rollback.sql` | nenhuma |
| P6 | `0247_lacunas_do_blueprint.sql` | `36c6ed3f56170bbc` | `rollback/0247_rollback.sql` (arquiva) | nenhuma |
| P6 | `0248_meus_dados_completos.sql` | `0b0a1356b68e8bb9` | `rollback/0248_rollback.sql` | 0245, 0247 |
| P6 | `0249_exclusao_completa_e_guarda_do_documento.sql` | `4bce85cdcba5b48c` | `rollback/0249_rollback.sql` | 0247 |
| P6 | `0250_visibilidade_da_casa_mais_rapida.sql` | `3031031c1e841067` | `rollback/0250_rollback.sql` | — |
| P6 | `0251_orcamento_da_ia.sql` | `e3a9d5199f7b0e3c` | `rollback/0251_rollback.sql` | — |
| P6 | `0252_pagamento_atrasado_no_livro.sql` | `f1de587d1e2eba5c` | `rollback/0252_rollback.sql` | — |
| P6 | `0253_conversas_integras_e_lembretes.sql` | `29157f96ef06ca2d` | `rollback/0253_rollback.sql` | — |
| P6 | `0254_medicao_do_piloto_da_ia.sql` | `7b8fdd08531a5cbd` | `rollback/0254_rollback.sql` | — |
| P6 | `0255_casa_do_pagamento_sem_esperar_a_0242.sql` | `9a271860f976044b` | `rollback/0255_rollback.sql` (só junto da 0252) | — |
| P8 | `0241_rotinas_resultado_por_execucao.sql` | `bbe936baa60a82be` | `rollback/0241_rollback.sql` (recusa com a 0242 ativa) | 0234 + segredo `edge_base_url` |
| P8 | `0242_connect_fechamento_financeiro.sql` | `dc2163d8f7c85722` | `rollback/0242_rollback.sql` (não desfaz lançamentos) | 0234, 0238, 0241 |
| P8 | `0256_aviso_no_celular_espera_15s.sql` | `0fe585576b397aed` | `rollback/0256_rollback.sql` | — |
| P8 | `0257_contestacao_avisa_e_aparece.sql` | `acc2b83e2b51f77d` | `rollback/0257_rollback.sql` (antes da 0242) | 0242 |
| P8 | `0258_segundo_fator_fila_e_historico.sql` | `6ad2394167e68461` | `rollback/0258_rollback.sql` (antes da 0240) | 0240 |
| P8 | `0259_segundo_fator_opcional_para_casas.sql` | `4bb9a6e85f9120b0` | `rollback/0259_rollback.sql` (antes, voltar `payments` e `platform-billing`) | 0240 |
| P8 | `0260_minutos_de_video_explicados.sql` | `6aff5210f4e18b12` | `rollback/0260_rollback.sql` | 0206 |
| P8 | `0261_uma_conversa_por_par.sql` | `9c3e17f1cfdd8560` | `rollback/0261_rollback.sql` | 0253 |
| P8 | `0262_aceite_na_sala_de_espera.sql` | `9d689730cc159df1` | `rollback/0262_rollback.sql` | 0225 |
| P11 | `0236_indices_de_chaves_estrangeiras.sql` / `0237_politicas_de_leitura_unicas.sql` | `dd45822a6537ec1d` / `56c6e83489e8bdb9` | `rollback/0236…`, `0237…` | ~30 dias de tráfego |
**Fora da lista, nunca aplicada: `0233_saude_cron_leve.sql` (`f5e5ca2b3ba779fb`).** Veja §7.
Sequência completa (canônica, idêntica nos 5 documentos): P0 ✔ → P1 ✔ → **P2** → P3 (V1) → P4 → P5 → P6 → P7 (funções) → P8 (0241 → 0242 → `payments`) → P9 (H2) → P10 (MFA) → P11.

## 3. Procedimento de exportação de segurança (P2.3) e evidências a guardar
O "export de segurança" do plano antigo (schema `public` + 4 tabelas) **não é backup nem ponto de restauração**. Para o P2 vale o padrão mais forte abaixo; o plano Free **não** tem backup gerenciado nem PITR, então este arquivo é a única rede de proteção anterior às migrations.
**Quem executa:** você (credencial do banco), ou eu mediante autorização e uma credencial de **leitura** que você forneça por canal seguro (nunca no chat). É uma leitura do hospedado: a autorização é específica porque o dump toca dados de produção, inclusive `auth`.
**Comandos (no seu computador, `postgresql-client-17` e `age`; `$DB_URL` = *connection string* do **pooler em modo sessão, papel `backup_leitura`**; nunca colar o valor em lugar nenhum).** Um papel só de leitura comum não serve (não vê as rotinas nem passa pela RLS); o `backup_leitura` tem `BYPASSRLS` e `pg_read_all_data` e serve (`BACKUP_HORARIO_RPO.md`).
1. `pg_dump -Fc --no-owner --schema=public --schema=auth --schema=storage -f db.dump "$DB_URL"` — dados e estrutura (Auth e metadados do Storage incluídos; **sensível**).
2. `psql -X -q -At -v ON_ERROR_STOP=1 -f scripts/backup/complementos.sql -d "$DB_URL" > complementos.sql` — **obrigatório**: 7 gatilhos em `auth.users`, 24 políticas do Storage, Realtime, privilégios padrão, 38 rotinas e histórico, que o dump não leva.
3. `pg_dump -s --schema=public --schema=storage -f esquema.sql "$DB_URL"` — estrutura e permissões em texto, para conferência.
4. `pg_restore -l db.dump > lista.txt` — o índice precisa listar `public`, `auth` e `storage`; `sha256sum` de todos.
5. Cifrar com `age -r <chave pública age1…>` antes de sair da sua máquina; a chave **privada** fica fora do GitHub.
**Caminho recomendado (dispensa os passos 1 a 5):** configurar o ambiente `backup` e rodar o workflow `backup-horario` uma vez à mão: faz 1, 2, 3 e 5, copia os arquivos do Storage e confere hashes.
**Evidências a guardar (por data, fora do projeto):** (a) os 3 arquivos (dump cifrado) + `sha256` de cada; (b) tamanho e horário; (c) contagem de linhas de `payments`, `profiles`, `houses`, `ledger_entries` (57), `platform_ledger_entries` (49), `stripe_events`, `storage.objects` — a saída do `p2_baseline.sql` cobre livros e eventos; (d) saída completa do `p2_baseline.sql`; (e) fonte de cada função hospedada (`get_edge_function`) e `comparar.mjs`/`comparar_cron.mjs` guardados; (f) exportação das 38 rotinas (`cron.job`); (g) **nomes** (nunca valores) dos segredos do cofre e dos segredos de funções; (h) lista de endpoints de webhook da Stripe (leitura) e variáveis da Vercel (só nomes/alvos); (i) o log do ensaio de restauração (§8).
**Complemento obrigatório não coberto por dump:** segredos, funções Edge, webhooks, configuração do Auth e da Vercel **não** estão no dump — por isso (e)–(h).

## 4. Tabela de pré-condições
| Item | Estado atual comprovado | Evidência | Pendência | Ação necessária | Exige autorização específica? |
|---|---|---|---|---|---|
| `main`, deploy, produção | `5b28bbf` (merge da #434); produção READY no mesmo SHA; login e painel conferidos pelo proprietário em 24/12 | git/API, `version.json` | nenhuma | reconferir no início do P2 | não (leitura) |
| **PR única de fechamento #429** | **integrada** em 24/12 (`ab07036`) | git/API | nenhuma | — | não |
| Correções do workflow de backup (#430) | **integradas** em 24/12 (`d94059b`) | git/API | nenhuma | — | não |
| Baseline do banco | 77 migrations, última 0230; 38 rotinas; livros 57/49; 0 eventos pendentes; 3 extensões; `health_cron` antiga | `p2_baseline.sql` (leitura, 23/12) | repetir no dia | rodar no início e no fim do P2 | não (leitura) |
| Segredo `edge_base_url` | **ausente** | `p2_baseline.sql` → `ausente` | criar | passo P2.6 (§5) | **sim** (altera o cofre) |
| Segredos do cofre das rotinas (5) | presentes | `p2_baseline.sql` | — | só conferir | não |
| Segredos de funções (16 nomes, §3.7 da PREPARACAO) | não listáveis por mim (valores não são legíveis) | — | conferir presença no painel | você confere por nome | não (você) |
| Export de segurança | **não feito** | — | gerar §3 | executar §3 | **sim** (dump do hospedado) |
| Destino externo do backup (Backblaze B2, `BACKUP_B2.md`) | não configurado (sem evidência) | ambiente `backup` não verificável (API do GitHub 403 neste ambiente) | criar bucket privado com trava de retenção + credencial restrita a ele (listar, ler, gravar, apagar) | você cria | **sim** (credencial) |
| Chave `age` | sem evidência de existência | — | gerar par; guardar a privada fora do GitHub | página `scripts/backup/gerador/pagina.html`, no celular; a mestra nunca vai ao GitHub | **sim** (cadastrar a pública como segredo) |
| URL do banco (pooler, modo sessão, papel `backup_leitura`) | papel criado em 25/12, **desligado e sem senha** | — | criar papel e senha; montar a URL | `supabase/ops/papel_backup_leitura.sql` | **sim** |
| Segredos do ambiente `backup` + variável `BACKUP_ATIVO` | **não verificáveis** (403) | — | cadastrar (nomes no `BACKUP_HORARIO_RPO.md`) | você cadastra; rodar o workflow à mão uma vez | **sim** |
| Restauração na **pilha real do Supabase** (local, dados sintéticos) | **provada de ponta a ponta**: Auth, RLS, MFA, Storage e arquivos | workflow `validacao-integrada`, job `pilha` | — | — | não |
| Restauração **hospedada** | **nunca ensaiada**; bytes do Storage nunca copiados do real | — | ensaio em projeto/banco descartável | executar §8 | **sim** (credenciais) |
| PITR / backup gerenciado | **não existe** (plano Free) | `PLANO_DE_REVERSAO_E_INCIDENTES.md` | decisão de plano | sua decisão (Pro + PITR) | **sim** (despesa) |
| `SUPABASE_ACCESS_TOKEN` (publicar funções) | não verificável (403) | — | conferir no GitHub | você confere | não (conferência) |
| Ambiente `stripe-teste` + `STRIPE_TEST_SECRET` | não verificável (403) | — | criar/conferir (P3) | você cria | **sim** |
| Endpoints Stripe | 3 endpoints TEST, nenhum LIVE; nenhum recebe `refund.*`/`charge.dispute.*` | leitura de 23/12 | reler no dia do P2; ampliar só no P9 | só leitura agora | leitura: não; alterar: **sim** |
| Fontes das funções hospedadas | versões conhecidas; fontes **não guardadas** ainda | `list_edge_functions` | salvar fonte de cada uma | `get_edge_function` por função, no P2.4 | não (leitura) |
| 0233 nunca aplicada | regra e verificação documentadas | `PREPARACAO_P2…` §3.2a; provas locais | seguir §7 | cumprir a lista branca | não |
| Vercel (isolamento/previews) | **fora do P2**; inventário pronto | `inventario_deployments.csv` | executar depois, com autorização | `isolamento.mjs` | **sim** |

## 5. `edge_base_url` — onde, como e como validar
- **Onde:** **cofre (Vault) do Supabase de produção** (projeto `filsjhnfrpnqukedlkhf`), segredo de nome exato **`edge_base_url`**. **Não** é segredo da Vercel, do GitHub nem de função: a migration 0241 lê `vault.decrypted_secrets where name = 'edge_base_url'` (`cron_call_edge`).
- **Valor:** o endereço do próprio projeto: `https://filsjhnfrpnqukedlkhf.supabase.co` (sem barra no final, sem caminho). É um identificador público do projeto, não uma credencial; o formato aceito é `^https://[a-z0-9]{10,40}\.supabase\.co$`. Em outro projeto (homologação), vai o endereço **daquele** projeto — é isso que impede o banco de homologação de chamar produção.
- **Como criar (P2.6, com autorização):** no SQL Editor: `select vault.create_secret('https://filsjhnfrpnqukedlkhf.supabase.co', 'edge_base_url', 'Endereço-base das funções Edge deste projeto (0241)');` (ou Dashboard → Vault → *Add secret*). Criar **uma única** vez.
- **Como validar (somente leitura):** rodar `supabase/ops/p2_baseline.sql`: a linha do segredo deve ter `ok = true` e `detalhe = válido`; **todas** as demais linhas continuam `ok`. Conferir também que o valor é exatamente o do projeto (`select decrypted_secret = 'https://filsjhnfrpnqukedlkhf.supabase.co' from vault.decrypted_secrets where name = 'edge_base_url'` → `true`). O `p8_precheck.sql` repete essa verificação no P8.
- **Efeito:** nenhum antes da 0241/0242 (as rotinas da 0234 usam URL por extenso). **Se estiver errado:** a 0241 faria as rotinas terminarem em `erro_envio` — por isso a conferência é obrigatória **antes** do P8.
- **Reversão:** `delete from vault.secrets where name = 'edge_base_url';` (antes da 0241) ou corrigir o valor; **com a 0241 ativa, apagar o segredo quebra as rotinas por URL relativa**.

## 6. Execução do P2 e critérios de interrupção
| Passo | Ação | Aprova se | PARE se |
|---|---|---|---|
| P2.0 | autorização específica registrada; conferir `main` = SHA esperado e produção READY; sem deploy em andamento | confere | divergência de SHA/deploy |
| P2.1 | `p2_baseline.sql` (antes) e guardar a saída | todas as linhas `ok`; `edge_base_url = ausente`; 38 rotinas; livros 57/49 | qualquer linha `ok = false` |
| P2.2 | conferir hash de cada arquivo da lista branca (§2) contra a `main` | todos iguais | diferença |
| P2.3 | export de segurança (§3) + `sha256` + cifragem | arquivos presentes, `pg_restore -l` lista `public`/`auth`/`storage`, hash registrado | dump incompleto ou sem hash |
| P2.4 | salvar fonte de cada função hospedada e `comparar.mjs`/`comparar_cron.mjs` | arquivos guardados fora do projeto | função sem fonte guardada |
| P2.5 | exportar `cron.job` (38) e nomes de segredos | 38 linhas | número diferente |
| P2.6 | criar `edge_base_url` (§5) — **única alteração hospedada** | `p2_baseline.sql` → `válido` e todas as linhas `ok` | `INVÁLIDO/duplicado` → corrigir antes de seguir |
| P2.7 | ensaio de restauração do dump **num Supabase local descartável** pelo workflow *Restauração de prova (nuvem)* (`RECUPERACAO_DE_DESASTRES_NUVEM.md`; §8) | relatório com `aprovado: true` (B1–B10) | qualquer critério exigido falha |
| P2.8 | repetir `p2_baseline.sql` | mesmas linhas `ok` | mudou algo |
**Interrupção imediata:** divergência de SHA; `p2_baseline` com linha reprovada; dump que não restaura; segredo inválido/duplicado; qualquer erro novo em produção durante a janela. **Recuperação:** como o P2 só lê (exceto o segredo), reverter = apagar/corrigir o segredo e repetir a partir do P2.1.

## 7. Procedimento explícito: a migration 0233 nunca é aplicada
1. **Lista branca (§2) é a única autoridade.** Cada etapa nomeia os arquivos; `0233_saude_cron_leve.sql` **não aparece**. Antes de aplicar qualquer arquivo, conferir nome e hash na tabela: fora dela = **PARE**.
2. **Nada aplica sozinho:** sem `supabase/config.toml` e sem `db push` em workflow; `supabase db push` é proibido (histórico remoto por data/hora × arquivos por número). Quem montar os passos de `supabase/rollout/` usa `scripts/split-rollout.mjs` **com lista explícita de arquivos**, nunca "todos os pendentes".
3. **Ordem sempre ascendente.** Reconstruir do zero de 0001 a 0242 é seguro (a 0241 vem depois e prevalece); o perigo é só aplicar a 0233 **depois** da 0241.
4. **Verificação (somente leitura), em todo checkpoint depois da 0241 e no pós-check do P8:** `select position('cron_edge_runs' in pg_get_functiondef('public.health_cron()'::regprocedure)) > 0;` deve ser **true**. `false` = alguém aplicou a 0233 (ou a 0241 não está aplicada): **PARE**, reaplicar a 0241.
5. **Nunca** rodar `rollback/0233_rollback.sql` com a 0241 ativa. Não há reversão da 0233 porque ela nunca é aplicada.
6. **Fingerprint:** nos checkpoints P5–P7 a única diferença esperada entre repositório e hospedado é `funcao|health_cron()`; some depois da 0241.
7. **A lacuna é intencional:** o histórico do hospedado terá 0232 e depois 0234. Não "consertar" com `migration repair` (falsificaria o histórico).

## 8. Critérios objetivos: backup **válido e recuperável**
Um backup só é declarado **válido** quando **todos** os itens forem comprovados com evidência guardada:
| # | Critério | Como se prova |
|---|---|---|
| B1 | Dump criado sem erro e **não vazio** | arquivo existe; tamanho > 0; `pg_restore -l` lista `public`, `auth`, `storage` |
| B2 | Integridade do arquivo | `sha256` calculado na origem e **idêntico** no destino/cópia |
| B3 | Cifrado e decifrável | decifra com a chave **privada** (guardada fora do GitHub) e o hash do conteúdo confere |
| B4 | Restaura em banco **descartável** sem erro fatal | `pg_restore` na ordem Auth → `public` → metadados do Storage; permissões reaplicadas do arquivo de esquema |
| B5 | Contagens iguais | tabelas críticas (`payments`, `profiles`, `houses`, `stripe_events`, `storage.objects`) iguais às da evidência (c) |
| B6 | Livros imutáveis e íntegros | `ledger_entries` = 57 e `platform_ledger_entries` = 49, com o mesmo checksum |
| B7 | Estrutura equivalente | `comparar.mjs banco` entre o restaurado e o repositório até a 0230: sem diferenças além das aceitas |
| B8 | Login de um usuário de teste e uma leitura protegida por RLS funcionam no restaurado | verificação manual no descartável |
| B9 | **Bytes do Storage** (só quando houver credencial): `storage_bytes` `verificar` sem divergência e `conferirMetadados` com 0 faltando | manifesto sha256 + conferência cruzada |
| B10 | Recuperabilidade no tempo: tempo total do ensaio registrado (RTO observado) e idade do dump (RPO observado) | log do ensaio |
**Alcance da declaração:** B1–B8 + B10 aprovados = backup do **banco** válido. O backup **completo** só é válido com B9 também; sem ele, os arquivos do Storage **não** estão protegidos e o registro precisa dizer isso.
**Estado em 24/12/2026 — provado na pilha REAL do Supabase (Postgres 17, Auth, API, Storage, pg_cron), local e descartável, com dados sintéticos; nada sobre o banco de produção:**
| Critério | Prova (workflow `validacao-integrada`, job `pilha`, a cada PR) |
|---|---|
| B1–B3 | backup feito pelo script de produção, cifrado, baixado, decifrado e com hash igual ao manifesto |
| B4–B6 | restaurado num projeto novo **como `postgres`, sem superusuário**; conteúdo de todas as tabelas idêntico; livro imutável |
| B7 | estrutura, permissões, políticas, gatilhos (inclusive em `auth.users`), rotinas, Realtime e privilégios padrão idênticos aos da origem, que foi montada com as migrations do repositório |
| B8 | login com a mesma senha, o mesmo aplicativo autenticador, RLS com JWT real, conta nova criada depois da restauração |
| B9 | arquivos reenviados pela API S3 real do Supabase; mesmos bytes, donos, tipos e datas (o **destino** externo ainda é emulado) |
| B10 | tempo medido, mas com dados sintéticos: **não vale** como RTO |

Falta: executar com o dump, o destino e os arquivos **reais**. Até lá o backup é **"procedimento provado"**, não **"backup válido"**. Sem PITR (plano Pro), RPO ≤ 1 h para dados financeiros **não é garantido**.
