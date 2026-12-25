# Recuperação de desastres na nuvem (P2 sem computador pessoal) — 25/12/2026

**Estado:** IMPLEMENTADA e TESTADA com dados sintéticos no CI (Supabase real local, executor hospedado). **NÃO** executada com dados reais; nada criado na Cloudflare; papel do banco desligado e sem senha. Substitui o ensaio no computador do `BACKUP_HORARIO_RPO.md`.

## Arquitetura
| Peça | Onde | O que faz | O que NÃO tem |
|---|---|---|---|
| Janela do papel | banco (`supabase/ops/backup_janela.sql`) | dá login ao `backup_leitura` por 5 a 60 min; a cópia a encerra assim que lê o banco; se não, vence sozinha | token de GitHub ou Cloudflare |
| Cópia | GitHub Actions, ambiente `backup` | dump + arquivos, cifra com `age`, envia ao R2 | chave privada, `tax_id_key` |
| Restauração de prova | GitHub Actions, ambiente `restauracao` (aprovação obrigatória) | baixa cifrado, corta a rede, decifra, restaura, confere, destrói | credencial do banco; permissão de gravar no backup |
| Vigia | Cloudflare Worker (`infra/vigia`) | dispara a cada hora, mede a idade da cópia, avisa por e-mail, fecha o RPO do dia, pede o ensaio mensal | banco, backup, chaves `age` |
| Segunda vigia | agendador do GitHub, ambiente `vigia` | só confere se a última cópia está em dia | tudo o mais |
| Backup | R2 `ileconecta-backup`, privado, com trava | cópias cifradas | — |
| Evidências | R2 `ileconecta-evidencias`, privado | horários, resultados, relatórios, RPO diário | dado de pessoa |

Nenhuma peça sozinha lê o backup **e** entra no banco. A chave **mestra** `age` não existe em lugar nenhum da nuvem: a do ensaio é outra, trocável.

## Janela do banco: como o acesso termina
| Situação | O que acontece | Quem age |
|---|---|---|
| cópia leu o banco | janela encerrada antes de enviar qualquer coisa | a própria cópia (`encerrar`, que só reduz acesso) |
| falha em qualquer etapa | encerrada na saída; o passo final do workflow repete, inclusive em cancelamento | cópia e workflow |
| executor morre | a senha deixa de valer no prazo; as sessões caem em até ~20 s depois dele | PostgreSQL e a guarda (`pg_cron`) |
| sessão aberta além do prazo, ou mantida pelo pooler sem cliente | derrubada em até ~20 s | guarda |
| sessão que tenta impedir o fechamento (segura a linha do papel ou uma trava) | derrubada antes de o papel ser alterado | `desligar` |
| segunda abertura com janela aberta | recusada; não estende o prazo nem derruba a cópia | `abrir` |
| segunda execução do workflow | espera a primeira; depois encontra o banco fechado, reprova e não altera o conjunto existente | GitHub e banco |

Encerrada pela cópia, nem a conexão guardada pelo pooler sobrevive. Fechada pelo proprietário ou vencida, a entrada direta é barrada na hora e uma conexão guardada pelo pooler pode durar até ~20 s. O pooler bloqueia por até 2 minutos o endereço que erra várias vezes: não insistir com a janela fechada.

A guarda nasce na mesma transação que abre a janela (sem guarda não há janela) e só se remove quando não há janela, login nem sessão. **Limites:** se o executor morrer, a credencial ainda vale até o prazo da janela (8 a 10 min no contínuo; o que você escolher no manual). Se o `pg_cron` parar, novas entradas continuam barradas no prazo, mas uma sessão já aberta só cai com `fechar()` ou por inatividade (2 min). Se a senha for trocada por um invasor, a próxima cópia reprova: tratar como incidente.

## Conjunto selado: como a restauração não mistura execuções
Cada execução tem identificador próprio (data, hora e 16 dígitos sorteados), presente no nome de cada pedaço, dentro da lista de arquivos e no manifesto. O manifesto é o **selo**: só é gravado no fim, com tudo enviado e conferido, e leva o sha256 de cada pedaço cifrado e da lista de arquivos. A restauração escolhe o selo mais novo, usa só os nomes dele e recusa qualquer hash ou identificador diferente. Execução sem selo é avisada e ignorada. A retenção apaga conjuntos inteiros, selo primeiro. Prova: `supabase/verify/verify_conjunto.mjs`.
**Limite:** dump, esquema e complementos são lidos em sequência, em segundos, e não no mesmo instante; os arquivos vêm depois do banco. Uma mudança de estrutura no meio da cópia reprova no ensaio (definições diferentes); não fazer cópia durante migration.

## Por que GitHub Actions
| | GitHub Actions hospedado | VM temporária | Contêiner gerenciado |
|---|---|---|---|
| Custo | US$ 0 (repositório público) | centavos por ensaio | por uso |
| Isolamento | VM nova por job | VM dedicada; firewall do provedor | bom, mas sem Docker privilegiado nos serviços usuais |
| Supabase completo (vários contêineres) | sim, já provado no CI | sim | não sem reescrever a pilha |
| Limite | 6 h por job, 14 GB | livre | varia |
| Descarte | automático | depende de o script terminar: VM órfã fica com os dados | automático |
| Segredo a mais | nenhum | chave do provedor capaz de criar e apagar máquinas | conta de nuvem com permissões |
| Celular | botão e aprovação no app | exige outro painel | exige outro painel |
**VM fica como plano B** (crescimento além de 14 GB ou exigência de não confiar no GitHub).

## Por que o executor do GitHub não é seguro por si só, e o que foi feito
| Risco | Controle | Prova |
|---|---|---|
| log e artifact públicos | sem artifact nem cache; log só com PASS/FAIL sem números; relatório vai ao bucket privado, sem o texto de erro que citaria linhas | testes + CI |
| código de terceiro exfiltrar dado aberto | dado só é aberto **depois** do corte de rede, por usuário sem rede, sudo, Docker, DNS nem metadados da VM; ações fixadas por SHA; dependências travadas, sem scripts | fase `isolar`: se um alvo for alcançado, nada é decifrado |
| restauração chamar a produção (gatilhos, rotinas, `pg_net`) | contêineres sem saída nem DNS externo; rotinas voltam desligadas | idem |
| outra branch ou PR usar os segredos | ambientes restritos à `main`; aprovação na restauração | configuração sua |
| credencial do banco vazada | sem janela não entra; só leitura; TLS; senha de 256 bits | `pilha_real.mjs janela` |
| persistência | VM descartada; antes, chaves e textos apagados e ausência conferida | fase `destruir`, sempre |
| credencial do R2 vazada | dados cifrados; trava impede apagar; a da restauração é recusada se conseguir gravar | fase `baixar` |

## Riscos que permanecem
1. **Chave S3 do Supabase:** lê, grava e apaga **todos** os arquivos e não tem versão só de leitura nem obedece à janela. É hoje a credencial mais perigosa do conjunto. Fica só no ambiente `backup`; os arquivos têm cópia travada; trocar a cada 90 dias.
2. **Dado aberto em VM da Microsoft/GitHub** durante a restauração (minutos). O corte protege contra código, não contra o provedor. Informar GitHub e Cloudflare como operadores na Política (advogado).
3. **Conta GitHub do proprietário:** quem a tomar aprova, altera a `main` e troca segredos. Exige segundo fator forte e proteção da `main`.
4. **Chave do ensaio** (`BACKUP_AGE_KEY`) abre todas as cópias; só serve junto com leitura do R2. Trocável, mas não protege cópias antigas.
5. Pelas três tabelas internas da plataforma, a credencial do banco, **durante a janela**, alcança filas do `pg_net` (`BACKUP_HORARIO_RPO.md`).
6. Cloudflare Worker e GitHub não garantem horário. A meta é medida todo dia, não presumida. Garantia de minutos: Pro + PITR.
7. A prova confirma dados, contas, regras, arquivos e CPF/CNPJ. **Não** recria Edge Functions, segredos, webhooks, configuração do Auth nem Vercel.
8. A senha de cada pessoa é provada pela igualdade do resumo guardado; o login do ensaio usa senha descartável em conta restaurada.

## Suspeita de vazamento
1. **Banco:** `papel_backup_suspender.sql`, inteiro (derruba, bloqueia e retira a leitura). Trocar os segredos das rotinas no cofre.
2. **R2:** apagar o token no painel; criar outro. **Arquivos:** apagar a chave S3 no Supabase.
3. **Chave do ensaio:** gerar outro par, trocar os dois segredos `age`, apagar o token de leitura do R2. As cópias antigas continuam legíveis por quem tiver a chave velha **e** as cópias.
4. **Token da vigia:** revogar no GitHub (só consegue acionar workflows). 5. Guardar as execuções e o `backup_ops.janelas`; avaliar com o advogado a comunicação à ANPD.

## Segredos (nomes; valores nunca em conversa)
| Ambiente do GitHub | Regras | Segredos |
|---|---|---|
| `backup` | só `main`; aprovação sua **até** ligar o contínuo | `BACKUP_DB_URL`, `BACKUP_AGE_RECIPIENT` (as duas públicas), `BACKUP_DEST_ENDPOINT`, `BACKUP_DEST_ACCESS_KEY_ID`, `BACKUP_DEST_SECRET_ACCESS_KEY`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `EVIDENCIA_ACCESS_KEY_ID`, `EVIDENCIA_SECRET_ACCESS_KEY` |
| `restauracao` | só `main`; aprovação sua **sempre** | `BACKUP_DEST_ENDPOINT`, `BACKUP_DEST_ACCESS_KEY_ID` e `BACKUP_DEST_SECRET_ACCESS_KEY` (**só leitura**), `BACKUP_AGE_KEY`, `ENSAIO_TAX_ID_KEY`, `EVIDENCIA_ACCESS_KEY_ID`, `EVIDENCIA_SECRET_ACCESS_KEY` |
| `vigia` (fase contínua) | só `main` | `BACKUP_DEST_ENDPOINT`, `EVIDENCIA_ACCESS_KEY_ID`, `EVIDENCIA_SECRET_ACCESS_KEY` (**só leitura**) |

Tokens do R2: (1) backup, leitura e escrita, só `ileconecta-backup`; (2) restauração, só leitura, só `ileconecta-backup`; (3) evidências, leitura e escrita, só `ileconecta-evidencias`; (4) vigia do GitHub, só leitura, só `ileconecta-evidencias`.
Trava do `ileconecta-backup`: 2 dias em `db/`, `schema/`, `complementos/`, `manifest/`; 30 dias em `storage/`, `storage-versoes/`, `storage-manifest/`.
Cloudflare (Worker): `TOKEN_GITHUB` (granular, só este repositório, só *Actions: leitura e escrita*, com validade), `CHAVE_EMAIL` (Resend, só envio), `AVISO_PARA`; `LIGADA = sim` só ao ligar.

## Roteiro pelo celular
**Fase A — preparar (uma vez, você).** 1. Cloudflare: criar os dois buckets, a trava e os tokens. 2. Página `scripts/backup/gerador/pagina.html`: gerar chaves; mestra no gerenciador de senhas e em cópia fora da internet. 3. Supabase, SQL Editor: copiar a `tax_id_key` para o gerenciador. 4. Supabase, Storage: criar a chave S3. 5. GitHub: criar os ambientes `backup` e `restauracao`, com você como aprovador e só `main`, e colar os segredos.
**Fase B — primeira execução (com autorização).** 1. Claude: baseline e instalação da janela. 2. Você: na página, gerar a senha, colar o comando no SQL Editor (não liga o papel) e o `BACKUP_DB_URL` no GitHub. 3. Abrir: `select backup_ops.abrir(30);`. 4. Actions → *Backup* → *Run workflow* → aprovar. 5. Nada a fechar: a cópia encerra a janela (conferir: `select motivo from backup_ops.janelas order by id desc limit 1;` = `copia_ok`). 6. Em até 90 min: *Restauração de prova* → *Run workflow* → aprovar. 7. Claude: baseline depois e registro.
**Fase C — contínuo (autorização própria, depois da B aprovada).** 1. Publicar a vigia (Cloudflare, importar o repositório, pasta `infra/vigia`) com os segredos dela. 2. `backup_janela_agendar.sql`. 3. Retirar a aprovação do ambiente `backup` (a da restauração fica). 4. `BACKUP_ATIVO = true` e `LIGADA = sim`. 5. Sete dias seguidos dentro do limite para declarar o RPO atendido.
**Rotina:** uma aprovação por mês no celular; e-mail só quando algo sai do normal.

## Critérios
| | Aprova | Reprova |
|---|---|---|
| Restauração (B1–B10) | todos os itens PASS, isolamento provado, ambiente destruído, `aprovado: true` | qualquer FAIL |
| RPO contínuo | 7 dias com maior intervalo ≤ 90 min em `rpo/` | um dia acima: a contagem recomeça |
| RTO de dados | ≤ 60 min | acima |
| Prova em dia | última aprovada há ≤ 35 dias | aviso por e-mail |

## Decisões do proprietário
Prazo para eliminar do backup os arquivos de contas excluídas (LGPD); operadores GitHub e Cloudflare na Política; contratar ou não Pro + PITR antes de cobrança LIVE.
