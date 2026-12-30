# Roteiro do P2 e do P3 pelo celular — 25/12/2026

**Estado: preparado; nada executado.** Cada bloco marcado com 🔒 altera algo hospedado e só começa com a autorização do proprietário. Valores nunca vão para a conversa. Motivos e riscos: `RECUPERACAO_DE_DESASTRES_NUVEM.md` e `VALIDACAO_STRIPE_TESTE_IDEMPOTENCIA.md`.
Os dois são independentes. O P3 é o mais curto: 1 segredo.

## P3 — V1 (cobrança automática em Stripe TEST)
1. 🔒 Stripe: criar uma **área restrita (sandbox) nova, só para o V1**, no Brasil, e **não cadastrar nenhum webhook nela**. Desenvolvedores → Chaves de API → copiar a `sk_test_…` dela.
   **Nenhuma das duas contas de teste atuais serve:** as duas têm webhook ativo apontando para funções de produção (`checkout.session.*`, `payment_intent.succeeded`, `charge.refunded`). O validador recusa qualquer conta com destino de eventos ativo, seja qual for o evento.
2. 🔒 GitHub: Settings → Environments → criar `stripe-teste` (só a branch `main`, você como revisor) → segredo `STRIPE_TEST_SECRET`.
3. Actions → *Stripe TESTE* → *Run workflow* → **conferir**. Só lê. Esperado: "Isolamento confirmado" e "pronta para validar".
4. Mesmo workflow → **validar** (3 a 6 min). Esperado: **20/20**. Os clientes de teste são apagados no fim; **limpar** só é preciso se a execução for interrompida.

| Resultado | O que fazer |
|---|---|
| 20/20 | P3 concluído; libera o P6 depois do P4 e do P5 |
| "ABORTADO: a conta tem … destino(s) de eventos ativo(s)" | a chave é de uma conta com webhook: usar a da área restrita nova. Não desligar os webhooks das contas atuais |
| "não foi possível comprovar o isolamento" | nada foi criado; me mandar a mensagem (não contém a chave) |
| erro ao criar o pagamento | a área restrita nova pode exigir cadastro para aceitar cartão de teste: parar e me avisar |
| qualquer FAIL A–G | parar; não seguir para o P6 |

## P2 — backup real e restauração comprovada
### Fase A: preparar (uma vez)
| # | Onde | Fazer | Guarda em |
|---|---|---|---|
| A1 🔒 | Backblaze B2 | segundo fator na conta; bucket privado `ileconectabackup2026`, Object Lock ligado, sem retenção padrão | — |
| A2 🔒 | B2, chaves | duas, só desse bucket: *Read and Write* e *Read Only* | direto nos segredos |
| A3 🔒 | GitHub, Environments | `backup` e `restauracao`: só `main`, você como aprovador; em cada um, `BACKUP_DEST_ACCESS_KEY_ID` e `BACKUP_DEST_SECRET_ACCESS_KEY` | — |
| A4 🔒 | GitHub, Actions | *Conferir segredos do P2* → `balde`: aplica as regras de limpeza. Claude dispara, você aprova | — |
| A5 | página de chaves, no celular | gerar os dois pares; a **mestra** no gerenciador e em cópia fora da internet | gerenciador + papel |
| A6 | Supabase, SQL Editor | copiar a chave do CPF/CNPJ (só leitura): `select decrypted_secret from vault.decrypted_secrets where name = 'tax_id_key';` | gerenciador |
| A7 🔒 | Supabase, Storage, S3 | criar a chave de acesso | direto nos segredos |

**Ambiente `backup` (6):** `BACKUP_DEST_ACCESS_KEY_ID`, `BACKUP_DEST_SECRET_ACCESS_KEY` (*Read and Write*), `BACKUP_AGE_RECIPIENT` (as duas públicas), `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` (A7), `BACKUP_DB_URL` (só na fase B).
**Ambiente `restauracao` (4):** `BACKUP_DEST_ACCESS_KEY_ID`, `BACKUP_DEST_SECRET_ACCESS_KEY` (*Read Only*), `BACKUP_AGE_KEY` (privada **do ensaio**, nunca a mestra), `ENSAIO_TAX_ID_KEY` (A6).
Os segredos `EVIDENCIA_*` e o segundo bucket ficam para a fase C (cópia de hora em hora).

### Fase B: primeira execução
| # | Quem | Fazer | Só avança se |
|---|---|---|---|
| B1 | Claude | `p2_baseline.sql` | tudo `ok` |
| B2 🔒 | Claude | instalar a janela (`backup_janela.sql`) | conferência do próprio arquivo |
| B3 🔒 | você | na página, gerar a senha; colar o comando no SQL Editor (não liga o papel) e o `BACKUP_DB_URL` no GitHub | — |
| B4 | você | Actions → **Conferir segredos do P2** → `backup` e depois `restauracao`. Não abre a janela nem acessa o banco | "Tudo certo" nos dois; o final da chave do ensaio é um dos dois mostrados no `backup` |
| B5 🔒 | você | `select backup_ops.abrir(30);` e em seguida Actions → *Backup* → *Run workflow* → aprovar | execução verde |
| B6 | Claude | conferir o fechamento da janela e a linha de base | motivo `copia_ok`; papel sem login; nada mudou |
| B7 🔒 | você | em até 90 min: Actions → *Restauração de prova* → aprovar | `aprovado: true`, todos os itens PASS |
| B8 🔒 | Claude | criar `edge_base_url` no cofre (`PACOTE_OPERACIONAL_P2.md` §5) | `p2_baseline.sql` mostra `válido` |

**Concluído quando:** B7 aprovado e B8 válido. Só então o P4 pode ser autorizado. Antes de cada migration, uma cópia nova.
**Se algo falhar:** a janela fecha sozinha; nada precisa ser desfeito no banco. Suspeita de vazamento: `papel_backup_suspender.sql`.

### Fase C: cópia automática (de 3 em 3 horas no Free; de hora em hora no Pro)
| # | Quem | Fazer | Só avança se |
|---|---|---|---|
| C1 🔒 | você | B2: bucket privado `ileconectaevidencias2026` (sem Object Lock, sem mexer em ciclo de vida) e uma chave *Read and Write* só dele | — |
| C2 🔒 | você | GitHub, ambientes `backup` **e** `restauracao`: `EVIDENCIA_ACCESS_KEY_ID` e `EVIDENCIA_SECRET_ACCESS_KEY` (a chave de C1) | *Conferir segredos do P2* verde nos dois |
| C3 | Claude | uma cópia manual, para provar que a evidência é gravada | "evidência da cópia gravada" |
| C4 🔒 | você | GitHub: token granular, só `IleConecta`, só *Actions: Read and write*, 90 dias. Resend: chave *Sending access* | — |
| C5 🔒 | você | Cloudflare (plano grátis): conta com segundo fator e o conector no Claude, que publica `infra/vigia` conferindo a assinatura de cada arquivo; cinco *Secrets* e, só em C7, `LIGADA` | nomes conferidos |
| C6 🔒 | Claude | `backup_janela_agendar.sql` no banco | duas rotinas ativas |
| C7 🔒 | você | GitHub: tirar a aprovação do ambiente `backup` (a de `restauracao` fica) e criar a variável **do repositório** `BACKUP_ATIVO` = `true` | — |
| C8 | Claude | acompanhar as primeiras cópias e os 7 dias de medição | `rpo/` dentro do limite |

**Feito em 29/12/2026:** C1 a C7; C8 em medição. A publicação é pelo conector, sem dar à Cloudflare acesso ao GitHub: **toda mudança em `infra/vigia` precisa ser publicada de novo** (e o ritmo, também no banco).
A ordem importa: ligar a vigia antes de C2 geraria avisos falsos. **Desligar:** `LIGADA` = `nao`, `BACKUP_ATIVO` = `false` e os três comandos no fim de `backup_janela_agendar.sql`. A primeira cópia automática termina vermelha se a anterior for antiga: é o alarme de atraso, e a cópia vale.
