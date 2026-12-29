# Plano de reversão e resposta a incidentes (Fase 6, 17/11/2026)

Documento operacional. Escrito em linguagem simples para o proprietário; os detalhes técnicos ficam com o executor (Claude).

## 1. Princípios
1. **Primeiro estancar, depois investigar.** Se algo grave está acontecendo, a primeira ação é reduzir o dano (interruptor de emergência ou voltar a versão anterior). A causa se investiga depois.
2. **Reverter é sempre preferível a consertar às pressas** quando a versão anterior funcionava.
3. **Banco de dados só anda para frente.** Não existe "desfazer" automático de migration; a correção é uma nova migration escrita e verificada (ver 4.3). Por isso mudanças arriscadas no banco são feitas com cópia prévia dos dados afetados e verificação em simulação com reversão antes de valer.
4. **Dinheiro já cobrado não some sozinho.** Pagamento feito no Stripe só é desfeito por reembolso (decisão do proprietário).
5. **Todo incidente vira registro** e, se foi falha nossa, um teste que impede a repetição.

## 2. Níveis de gravidade
| Nível | O que é | Meta de resposta |
|---|---|---|
| **P1** | Site fora; pagamento cobrando errado; dados vazando ou perdidos; segurança comprometida | Estancar em minutos |
| **P2** | Uma função importante quebrada (pagamento não inicia, assistente não responde, agenda não salva) | Corrigir ou reverter em até 1 hora |
| **P3** | Erro visual, texto errado, falha rara sem perda | Corrigir na rotina normal |

## 3. Os primeiros 5 minutos
1. **Confirmar** o que está acontecendo (Administração > Visão geral > Saúde da plataforma mostra erros da última hora, rotinas agendadas e alertas).
2. **Estancar**, conforme o caso:
   - Custo ou falha da IA → ligar **Interruptor de emergência: Assistente**.
   - Cobrança ou pagamento errado → ligar **Interruptor de emergência: Pagamentos** (bloqueia novos pagamentos e a cobrança automática de cartões salvos; reembolsos e webhooks continuam).
   - Versão nova do site com defeito → reverter o site (4.1).
3. Os usuários passam a ver o aviso "estamos em manutenção, voltamos em breve" (sem enxurrada de reclamações).
4. **Avisar o executor** (Claude) descrevendo o que viu. O alerta de manutenção ligada há mais de 1 hora lembra de desligar.

O proprietário pode ligar o interruptor sozinho, a qualquer hora, pelo celular. Não precisa esperar diagnóstico.

## 4. Como reverter cada camada
### 4.1 Site (Vercel) — segundos
- Cada publicação anterior fica guardada. Voltar é promover a versão anterior marcada como candidata a reversão (Vercel > Deployments > "Instant Rollback", ou o executor faz pela integração).
- Não mexe no banco nem nas funções. Depois da reversão, o executor corrige o código por pull request normal (com CI) e publica a correção.
- Atenção: se a versão ruim dependia de uma mudança de banco já aplicada, o site anterior continua funcionando porque as migrations são feitas compatíveis (primeiro o banco, depois o código).

### 4.2 Funções do servidor (pagamentos, cobrança da plataforma, assistente, suporte, Conecta, push)
- **Caminho normal (~10 min):** desfazer o pull request ruim no GitHub (revert), e disparar o fluxo "Deploy de funções" (roda os testes antes). Uma função por vez.
- **Caminho de emergência (~2 min):** o executor reimplanta o código da versão anterior da função direto no Supabase, tirando os arquivos do histórico do GitHub, e em seguida registra o revert no repositório para o código não divergir.
- Enquanto isso, o interruptor de emergência mantém os usuários protegidos.

### 4.3 Banco de dados (Supabase) — só para frente
- **Migration ruim:** o executor escreve uma migration corretiva (idempotente), testa no banco local e na produção em simulação com reversão, aplica e confere o resultado. Dados alterados por engano são restaurados a partir da cópia prévia tirada antes de qualquer mudança arriscada.
- **Dados apagados/corrompidos:** depende de backup. **Plano Free não tem backup baixável.** Ao migrar para o **Supabase Pro** passam a existir backups diários; recuperação por ponto no tempo (PITR) é um adicional pago. Recomendação: contratar o Pro antes do lançamento e avaliar o PITR. *(O plano atual não é verificável pelo executor; confirmar no painel.)*
- Nunca mexer em dados de produção sem simulação com reversão antes.

### 4.4 Stripe
- Pagamentos já feitos só se revertem por reembolso (fluxo existente no painel administrativo). A decisão de reembolsar é do proprietário.
- Cobranças duplicadas ou erradas: ligar interruptor de Pagamentos, listar casos pelo registro de pagamentos, o executor prepara a lista e o proprietário aprova os reembolsos.
- Limite conhecido: páginas de pagamento do Stripe abertas antes do interruptor ainda podem ser pagas; o pagamento é registrado normalmente pelo webhook.

### 4.5 Chaves e acessos
- **Chave vazada ou conta suspeita:** a rotação é feita pelo proprietário nos painéis (Stripe, OpenRouter, Supabase, GitHub, Vercel); o executor atualiza os segredos nas funções e reimplanta. Nunca enviar chaves pelo chat.
- Ligar a verificação em duas etapas (MFA) na conta do proprietário e nos painéis é pendência registrada.

## 5. Quem faz o quê
| Ação | Proprietário | Claude |
|---|---|---|
| Ligar/desligar interruptor de emergência | Pode, a qualquer hora | Pode orientar e conferir |
| Diagnosticar causa (logs, banco, deploys) | — | Faz |
| Reverter site / função | Pode pelo painel Vercel | Faz |
| Migration corretiva e verificação | — | Faz |
| Aprovar reembolsos e comunicação oficial aos usuários | Decide | Prepara lista e texto |
| Painéis externos (Stripe, OpenRouter, Supabase plano, domínio, rotação de chaves, MFA) | Faz | Orienta passo a passo |
| Registro do incidente e teste de regressão | Lê | Escreve |

## 6. Cenários
| Cenário | Sinais | Ação |
|---|---|---|
| **Publicação ruim do site** | Tela branca, erros do app em alta na Saúde | Reverter o site (4.1); corrigir por PR |
| **Assistente falhando ou caro** | "Falhas da IA" em alta; gasto no OpenRouter | Interruptor Assistente; checar provedor/limite; reativar depois do teste |
| **Pagamentos/webhooks falhando** | Erros em funções de pagamento; Stripe mostra webhooks falhando | Interruptor Pagamentos; conferir assinatura/segredo do webhook; reprocessar eventos pela conferência (sync) |
| **Banco lento ou no limite** | Conexões altas, tamanho perto do limite do plano | Pausar tarefas pesadas, rever consultas/índices, avaliar plano Pro |
| **Migration com efeito indevido** | Dados estranhos após passo de banco | Parar novos passos; migration corretiva (4.3); restaurar da cópia prévia |
| **Chave vazada / conta comprometida** | Aviso do provedor, uso incomum | Rotacionar chaves (4.5), revisar auditoria administrativa, reimplantar funções |
| **Provedor fora (Supabase, Vercel, Stripe, OpenRouter)** | Página de status do provedor | Interruptor correspondente; aguardar; comunicar se longo |

## 7. Comunicação com os usuários
- Aviso automático pelo interruptor (faixa "manutenção"), com mensagem opcional editável.
- Manutenção deve ser curta (meta ≈ 1 hora). Vencimentos e tolerâncias **não** são congelados (decisão do proprietário).
- Em incidente com impacto financeiro ou de dados, o texto aos usuários e a eventual notificação legal (LGPD) são decididos pelo proprietário com o advogado.

## 8. Depois do incidente
1. Registrar: o que aconteceu, quando, impacto, causa, o que fez voltar, o que muda.
2. Escrever teste que reproduz a falha antes da correção.
3. Atualizar ROADMAP/Blueprint se alterou regra ou arquitetura.

## 9. Lacunas e pendências
- Backup real: depende do Supabase Pro (e PITR opcional).
- Monitor externo de disponibilidade (ex.: verificação de a cada minuto) e avisos por e-mail do Stripe, Supabase e Vercel: ações do proprietário nos painéis.
- MFA na conta do proprietário e nos painéis.
- Domínio próprio (`ileconecta.com.br`) ainda não configurado: reversão de DNS fica documentada quando houver.
- Simulação de reversão de ponta a ponta em produção real só no pré-lançamento (não faz parte desta fase).


> **Procedimento vigente de restauração: `BACKUP_HORARIO_RPO.md`, seção "Restauração"** (24/12/2026, provado na pilha real). O que segue é o registro da prova anterior.

## Backup e restauração — prova em banco descartável (20/12/2026)
`node scripts/backup/backup_restore_local.mjs` (PostgreSQL local, dados sintéticos; nada toca o Supabase hospedado): `pg_dump -Fc` → restauração em banco novo → comparação. 19/19 verificações: estrutura completa idêntica (tabelas, funções, políticas, gatilhos, índices, CHECKs), contagem de linhas idêntica em todas as tabelas, livros-razão (57 e 49 linhas) com checksum idêntico e ainda imutáveis, Auth (usuários), buckets e políticas do Storage, rotinas (`cron.job`), manifesto de hashes das 10 funções de borda.
Achados do ensaio (viram o roteiro de restauração):
- **Ordem:** Auth antes do schema `public` (`profiles.id` aponta para `auth.users`).
- **Permissões não voltam** só com o dump sem privilégios: salvar e reaplicar os GRANTs do schema (`pg_dump -s`, linhas GRANT/REVOKE/ALTER DEFAULT PRIVILEGES).
- **Políticas do Storage** vivem no schema da plataforma: restaurar as entradas de política à parte (ou reaplicar das migrations).
- **Extensões** (pg_cron, pg_net, vault) pertencem ao projeto de destino: fora da restauração.
- **Segredos:** valores nunca vêm do backup; recriar pelos NOMES (`cron_edge_calls.secret_name`, `PLATFORM_STRIPE_*`, `STRIPE_*`).
- **Edge Functions:** reproduzíveis do repositório (workflow cobre as 10); a prova compara manifesto de hashes, não a publicação hospedada.
Medidas locais (referência, não promessa): backup 0,2 s, restauração 1 s (1,5 MiB).
**Limites reais (não testáveis sem produção):** arquivos do Storage (objetos) não estão no dump do banco; backup/PITR do Supabase hospedado depende do plano Pro (o projeto é Free: sem backup diário garantido nem PITR); logo **RPO ≤ 1 h para dados financeiros NÃO é atingível hoje no hospedado** (precisa PITR). RTO ≤ 4 h é plausível pelo ensaio (restauração em segundos + recriação de segredos e funções por roteiro), mas só se confirma com um ensaio no hospedado.

## Backup: quatro coisas DIFERENTES, e o que é preciso para RPO de 1 hora (23/12/2026)
**Não confundir (cada uma tem cópia, prova de restauração e dono próprios):**
| O quê | Onde mora | Entra no `pg_dump`? | Prova local | Como proteger no hospedado |
|---|---|---|---|---|
| **1. Dados do PostgreSQL** (schema `public`: casas, pagamentos, livros-razão, rotinas) | banco | sim | 20/20: estrutura, contagem, checksum dos livros (57/49), políticas, gatilhos | dump lógico periódico (abaixo) ou backup do plano pago |
| **2. Auth** (usuários, fatores MFA, sessões) | schema `auth` do mesmo banco | sim, **dados sensíveis** (hash de senha, segredos TOTP): só criptografado, só em destino privado | usuários restaurados com checksum idêntico | mesmo dump; exige criptografia antes de sair do runner. **Configuração do Auth** (provedores, MFA/TOTP habilitado, e-mail/SMTP, URLs) NÃO está no dump: exportar à parte (Dashboard/API de gerenciamento) |
| **3. Metadados do Storage** (`storage.buckets`, `storage.objects`, políticas) | banco | sim (as linhas) | 25 linhas de objeto restauradas com checksum idêntico | mesmo dump. **Sem os bytes, a linha aponta para nada** |
| **4. Bytes dos arquivos** (as fotos/arquivos em si) | serviço de Storage do Supabase, **fora** do PostgreSQL | **NÃO** | não testável localmente (não há serviço de Storage no ambiente descartável) | cópia incremental própria pela API S3 compatível do Storage para um bucket externo (ex.: `rclone sync`, a cada hora; só acrescenta/atualiza) |
Também NÃO estão em nenhum backup do banco: **segredos** (recriar pelos nomes), **Edge Functions** (reproduzíveis do repositório; salvar a fonte hospedada antes de cada publicação), **configuração de webhooks da Stripe**, **configuração de Vercel/domínio**.

**RPO de 1 hora no plano Free — o mínimo que existe, e o que ele NÃO garante.** O Supabase Free não tem PITR nem backup diário baixável. O mínimo possível é um **dump lógico a cada hora, enviado para fora do Supabase**:
1. Workflow agendado (`cron: "17 * * * *"`) que roda `pg_dump -Fc --no-owner` do banco inteiro (inclui `auth` e metadados do `storage`) usando a *connection string do pooler em modo sessão* (a conexão direta do Supabase é só IPv6 e os runners do GitHub são IPv4) guardada em um segredo do repositório (`SUPABASE_DB_URL_BACKUP`, usuário de leitura dedicado).
2. **Criptografar antes de sair do runner** (`age`/`gpg` com chave pública; a privada fica só com o proprietário) e enviar a um bucket **privado e externo** (R2/B2/S3) com versionamento: horário por 48 h, diário por 30 dias.
3. Cópia horária dos bytes (item 4 da tabela) para outro bucket externo, também só-acrescenta.
4. **Alarme de atraso:** o próprio workflow grava o horário do último sucesso; se passar de 90 min sem backup, avisar o proprietário (e-mail/push) — sem isso um agendamento perdido passa despercebido.
5. **Ensaio de restauração mensal** com `scripts/backup/backup_restore_local.mjs` como roteiro (restaurar o dump mais recente em um banco descartável e comparar contagens e checksums dos livros).
**Limites honestos:** agendamentos do GitHub Actions podem atrasar ou ser pulados (não há garantia de hora); projetos Free são pausados por inatividade; o dump é "fotografia a cada hora", logo a perda possível é de até ~1 h **mais** o atraso — **é RPO "melhor esforço", não garantido.** Para RPO garantido de minutos é preciso o **plano pago com PITR** (decisão e custo do proprietário). Recomendação do CTO: para qualquer cobrança LIVE, contratar PITR; o dump horário externo fica como segunda camada independente do provedor.
O workflow `backup-horario.yml` e o script `scripts/backup/backup_horario.mjs` **já existem, desligados** (variável `BACKUP_ATIVO`), provados de ponta a ponta em banco descartável (`verify_backup_horario`, 11/11; `tests/backup-horario.test.mjs`). Passo a passo das ações do proprietário e limites: `BACKUP_HORARIO_RPO.md`. Nada foi executado no hospedado.

## Promoção 0231–0242: sequência, reversão por etapa e entregas pendentes da Stripe (23/12/2026)
**Sequência canônica (igual nos 4 documentos):** P0 merge #424 → P1 merge #425 → P1b merge da PR única de fechamento #429 → P2 preparação (export, fontes salvas, segredo `edge_base_url`) → P3 validador Stripe TEST da cobrança automática (V1) → P4 migrations 0231+0232 → P5 migrations 0238+0239+0240 → P6 migrations 0234+0235+0243 → P7 funções `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing` → P8 JANELA ÚNICA sem espera de rotina: migration 0241 → migration 0242 → publicar `payments` → P9 homologação Stripe TEST Connect (H2) → P10 segundo fator (MFA) → P11 migrations 0236+0237.
Detalhe, pré-checks e confirmações de cada etapa: `PLANO_PROMOCAO_UNICO_0231_0237.md` §6.3.
| Etapa | Como reverter | Observação |
|---|---|---|
| P0/P1 merges | *Instant Rollback* da Vercel para o deploy anterior | o código das funções só muda quando publicado (P7/P8) |
| P4–P6 migrations | `rollback/NNNN_rollback.sql` na ordem inversa (0255, 0254, 0253, 0252, 0251, 0250, 0249, 0248, 0247, 0246, 0245, 0244, 0243, 0235, 0234; 0240, 0239, 0238; 0232, 0231) | arquivam o histórico em `*_arquivo_NNNN`; reaplicar restaura; schema volta ao de 0230 |
| P7 funções | republicar a fonte salva em P2 (ordem inversa) | uma por vez |
| P8 janela | ordem inversa: republicar `payments` anterior → `0242_rollback` → `0241_rollback` | **nunca reverter a 0241 com a 0242 aplicada** (a rotina relativa quebraria; o `0241_rollback.sql` recusa — provado em `verify_rollback_0238_0242`) |
| P9 H2 | desativar `payments-reconcile`; reverter 0242 se houver lançamento errado | o livro é imutável: erro se corrige com lançamento compensatório, nunca com edição |
**Entregas pendentes da Stripe (evento de estorno/contestação que respondeu erro):** monitorar `stripe_events` com `processed_at` nulo (esperado vazio 30 min após P8), as entregas com falha do endpoint na Stripe e o último ciclo de `payment_reconcile_state` (< 26 h). Recuperar nesta ordem: reenvio pela Stripe (Dashboard até 15 dias; `stripe events resend` até 30; lista `GET /v1/events?delivery_success=false`) → conciliação diária (primeiro ciclo olha 3 dias para trás, depois contíguo até 30) → consulta manual na API e conciliação por cobrança. Em modo TESTE a Stripe só repete 3 vezes em poucas horas; em LIVE, até 3 dias. Detalhe: `PLANO_PROMOCAO_UNICO_0231_0237.md` §6.4.
