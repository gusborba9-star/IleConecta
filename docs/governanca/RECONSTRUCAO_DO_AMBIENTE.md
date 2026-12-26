# Reconstruir o Ilê Conecta do zero — 26/12/2026

O que cada cópia traz e o que precisa ser refeito à mão. Serve para um desastre (projeto Supabase perdido) e para a prova de restauração. **Estado:** dados, contas, regras e arquivos são provados no CI com dado sintético; o restante desta lista **não** é provado por ensaio. Nada foi executado com dado real.

## 1. Quem guarda o quê
| Elemento | Backup do Supabase Pro | Cópia no Backblaze B2 | Repositório |
|---|---|---|---|
| Tabelas, funções, RLS, livros | sim, diário, 7 dias | sim, até de hora em hora; 48 h e depois 1 por dia, 30 dias | estrutura (migrations) |
| Contas e senhas (resumo), segundo fator | sim | sim; sessões não: todos entram de novo | — |
| Rotinas, gatilhos do login, políticas dos arquivos, tempo real | no próprio projeto, sim | sim (`complementos.sql`); rotinas voltam **desligadas** | migrations |
| **Arquivos** (fotos, músicas, documentos) | **não** | **sim**, um a um, conferidos | — |
| Edge Functions | não | não | **sim** |
| Segredos do cofre e das funções | cofre: só no próprio projeto | não, de propósito | só os nomes (abaixo) |
| Configuração do login, e-mail, chaves do projeto | não em projeto novo | não | lista abaixo |
| Site | — | — | sim; a Vercel publica do repositório |
| Webhooks (Stripe, Daily) | não | não | lista abaixo |

As duas camadas falham por motivos diferentes: a do Supabase some com o projeto ou a conta; a do B2 não depende dela, mas é mais lenta de usar. Uma não substitui a outra.

## 2. Qual usar
| Situação | Caminho | Perda possível |
|---|---|---|
| Erro humano no banco, projeto de pé | backup diário do Pro, no painel | até 24 h |
| O mesmo, com cópia do B2 mais nova | restaurar o B2 em ambiente isolado e trazer só o que falta | até a última cópia |
| Arquivo apagado | B2, sempre | nenhuma até ~30 dias depois de apagado |
| Projeto ou conta Supabase perdidos | projeto novo + B2 + esta lista | até a última cópia |

## 3. Passos, em ordem
1. Projeto Supabase novo, mesma região e versão do PostgreSQL (17).
2. Banco e arquivos: `BACKUP_HORARIO_RPO.md`, seção Restauração.
3. **Cofre** (SQL Editor; valores do gerenciador de senhas ou novos): `cron_secret`, `platform_billing_cron_secret`, `push_webhook_secret`, `recovery_cron_secret`, `video_cron_secret`, `vapid_private`, `tax_id_key`, `edge_base_url`. **`tax_id_key` tem de ser a antiga**: sem ela, os CPF/CNPJ guardados não abrem. Trocar `vapid_private` desliga os avisos no celular até cada pessoa autorizar de novo.
4. **Funções:** publicar as 10 do repositório e cadastrar os segredos delas:

| Segredo | Funções | De onde vem |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | todas | o projeto cria sozinho |
| `APP_URL` | `payments`, `platform-billing` | `https://ileconecta.com.br` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `payments` | Stripe, conta das vendas |
| `PLATFORM_STRIPE_SECRET_KEY`, `PLATFORM_STRIPE_WEBHOOK_SECRET` | `platform-billing`, `support-admin` | Stripe, conta da plataforma |
| `OPENROUTER_API_KEY`, `CONECTA_MODELS` | `assistant-chat`, `conecta` | OpenRouter |
| `RESEND_API_KEY` | `send-email` | Resend |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `DAILY_API_KEY`, `DAILY_WEBHOOK_HMAC` | `video` | LiveKit e Daily |

5. **Login (Authentication):** Site URL `https://ileconecta.com.br`; endereços de retorno do domínio e do `www`; SMTP do Resend; modelos de e-mail em português; gancho de cadastro (`enable-auth-hook.yml`); aplicativo autenticador ligado; senha vazada recusada (Pro).
6. **Webhooks:** Stripe (as duas contas) e Daily para o endereço novo das funções.
7. **Vercel:** trocar `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`, só em produção, e publicar de novo.
8. `promocao_estado.sql` com tudo `ok`; entrar com a conta do dono; abrir uma foto; conferir um CPF/CNPJ.
9. **Por último**, ligar as rotinas: `select cron.alter_job(jobid, active := true) from cron.job;`

## 4. Exclusões de conta depois de uma restauração
A cópia pode trazer de volta alguém que já tinha saído. O pedido volta junto, como pendente e vencido, e a rotina de exclusão, ligada no passo 9, o executa de novo (`verify_0249`: repetir é seguro). **Limite:** pedido feito **depois** da cópia usada não existe nela. Por isso, usar sempre a cópia mais nova que abrir; se for preciso uma antiga, comparar `account_deletion_requests` com a mais nova legível antes de reabrir o site.

## 5. Tempo
Meta para dados e arquivos: 60 minutos. Os passos 3 a 8 dependem de você e dos fornecedores: contar com meio dia. Só um ensaio real mede isso.
