# Lançamento: o que está pronto, o que falta e em que ordem — 26/12/2026

Documento de comando da reta final. O confronto requisito a requisito está em `CONFRONTO_BLUEPRINT.md`. A divergência item a item entre plataformas continua em `MATRIZ_NIVELAMENTO.md`.

## 0. Plano por objetivos (vigente desde 26/12/2026)
Estados: **código** pronto · **CI** testado, com fornecedores simulados · **externo** testado com o fornecedor real em teste · **no ar** publicado · **provado** em produção.
| Objetivo | Feito | Falta | Depende de |
|---|---|---|---|
| 1. Produto | 25 de 25 critérios do Blueprint: código e CI; site no ar | pôr no ar as partes que esperam o banco e as funções | objetivo 4 |
| 2. Segurança | isolamento entre casas, RLS, exclusão de conta e auditoria: código e CI | segundo fator do dono; senha vazada recusada (Pro); varredura de segredos | janelas; dono |
| 3. Backup | **cópia real, restauração 53 de 53 e cópia automática no ar (29/12)**; 7 dias de medição | ~~prova descartável → buckets → cópia real → restauração comprovada~~ (feitos) → ~~cópia automática~~ (feita) | nada; medição até 06/01 |
| 4. Nivelamento | 23 migrations e 9 funções prontas; estados entre janelas ensaiados | janelas A, B e C; ajustes no GitHub e na Vercel | objetivo 3 |
| 5. Financeiro | os dois defeitos (reembolso pendente e cartão automático): corrigidos em código e CI; cobrança automática: externo, 20/20; venda, comissão, reembolso e disputa: externo, 68/68 | publicado nas janelas B e C; H2 no publicado aprovado em 29/12 (0257 aplicada); cobrança real mínima | objetivo 4 |
| 6. Lançamento | desempenho remedido e no ar; custos projetados (`CUSTOS_E_MARGEM.md`); orçamento da IA em código e CI | Pro, Stripe LIVE, textos jurídicos, teto de IA | dono; advogado |

**Caminho crítico:** ~~conta B2 → restauração comprovada → janela A → B → C~~ (feitos em 28 e 29/12) → H2 (Stripe TEST) → Pro e LIVE → abertura.

**Sequência executável dos objetivos 3, 4 e 5:** `ROTEIRO_OPERACIONAL_3_4_5.md`.

## 1. As cinco categorias
**Produto implementado.** Todos os módulos do Blueprint previstos para a abertura: contas, casas, descoberta, comunidade, serviços, rituais, agenda, proposta no chat, pagamentos, reembolsos, comissões, planos, créditos, equipe, membros, assistente, Conecta, destaque, suporte, moderação, recuperação de acesso, exclusão de conta, vídeo e administração.

**Produto validado.** 76 jornadas no navegador, com login, API, banco e funções reais; Stripe, IA, e-mail e vídeo simulados (seção 2). Repetidas com o banco como está hoje em produção (0230), onde o segundo fator ainda não existe. Com Stripe TEST real: cobrança automática, 20/20; venda, comissão, reembolso, disputa e conciliação, 68/68.

**Código pronto e onde ele está.**
| O quê | Onde entra |
|---|---|
| 0231 e 0232; 0238 a 0240; 0234, 0235, 0243, 0244 a 0255 | janela A: **aplicada em 28/12** |
| `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing` (inclui guardar o cartão mesmo se a casa fechar a página do provedor), `push-notify`, `conecta`, `assistant-chat` | janela B: **publicadas em 28/12** |
| 0241, 0242 e `payments` (inclui o fechamento do reembolso por cancelamento) | janela C: **no ar desde 29/12** |
| 0236 e 0237 | cerca de 30 dias depois da abertura |
| 0233 | nunca |

**Infraestrutura ativada na migração para planos pagos.** Supabase Pro (backup diário e PITR, senha vazada recusada, limites maiores); Vercel Pro (uso comercial); Stripe LIVE com webhooks; teto de gasto de IA.

**Bloqueadores reais da abertura.** Os da seção 4.

## 2. O que funciona, com prova
| Domínio | Provado de ponta a ponta |
|---|---|
| Clientes e casas | cadastro com aceite; conta de recebimento; publicar serviço e ritual; seguir; avaliar e responder; excluir a conta |
| Descoberta e campanhas | visitante sem conta busca, abre a casa e volta para ela ao se cadastrar; impulsionamento de serviço com selo e resultado; destaque lotado com fila e aviso; destaque pago aparece primeiro na cidade; 6 de 7 dias devolvidos |
| CRM, membros e administração | convite, aceite, mensalidade gerada e paga; equipe atende e perde o acesso na hora; 42 telas da administração; selo de casa verificada; recusa de convite |
| Pagamentos e comissões | 15% em ritual, 4% em serviço, chat e mensalidade; livro com bruto, plataforma e casa; pagamento atrasado volta sozinho |
| Extrato e comprovante | casa e cliente veem a mesma venda, com os valores do livro, antes e depois da devolução |
| CRM da casa | tarefa com prazo e responsável; conversa passada entre titular e equipe; aviso de atraso ao cliente |
| Reembolsos | cancelamento do cliente e da casa; problema na entrega com decisão; plano, créditos e destaque em 7 dias |
| Planos e créditos | assinatura com CPF; subida proporcional; vaga extra e redução; descida agendada e desfeita; cartão automático com recusa e nova tentativa, uma cobrança só; cancelamento no vencimento e na hora; cobrança única com aviso duplicado; franquia antes do pacote; suspensão, bloqueio e volta ao pagar |
| IA | com a venda desligada, só apresenta e encaminha; responde fora do horário, vende no chat, passa para a pessoa e não fala por cima |
| Reservas e agenda | última vaga, fila de espera, horário de 15 minutos, proposta de 24 horas |
| Vídeo | casa e membro entram na sala (fornecedor simulado) |
| Tempo real | mensagem e aviso chegam na hora a quem deve e a mais ninguém (servidor real do Supabase, no CI) |
| Moderação | promessa garantida: orientação, advertência, contestação, só aquele anúncio sai e volta ao corrigir; publicação e comentário denunciados saem com motivo e a casa contesta |
| Segurança | segundo fator, bloqueio por senha errada, contato externo recusado no Grátis, sem envio a terceiros |

Provas: `npm run test:jornadas` 62/62 · unitários 1377/1377 · Connect 128/128 · rotina completa do banco, funções, financeiro e backup 192/192.

## 3. O que falta testar, e só dá com o serviço real
| Teste | Depende de | Aceite |
|---|---|---|
| Vendas, reembolso, disputa e comissão no Stripe TEST (H2) | janela C | toda linha do roteiro com o esperado e confronto sem divergência nova |
| Vídeo com 3 aparelhos e contagem de minutos | proprietário | `ROTEIRO_TESTE_VIDEO.md`; só trava a venda do Plus |
| Resposta da IA real em 20 perguntas típicas | teto de gasto (J9) | nenhuma resposta inventada sobre preço ou regra |
| Uma cobrança real mínima, devolvida | conta LIVE | conciliada nos dois livros |

## 4. Bloqueadores reais
1. Backup real restaurado com sucesso. **Feito em 28/12/2026.**
2. Janelas A, B e C executadas.
3. H2 aprovada.
4. Conta Stripe LIVE no nome do operador definitivo (PF ou CNPJ) e webhooks.
5. Supabase Pro e Vercel Pro.
6. Termos, Política e preços aprovados (`docs/legal/ABERTURA_JURIDICA.md`: J1 a J6, J9, J10).
7. Conta do dono com segundo fator.

## 5. Cronograma integrado
D0 = dia em que a conta de backup existir. Prazos de trabalho, não promessa: dependem das suas janelas.
| Quando | Operação (caminho crítico) | Em paralelo |
|---|---|---|
| agora | conta B2 | advogado; decisões J1 a J9; Vercel Authentication; varredura de segredos; checks obrigatórios |
| D0 a D1 | prova sintética, backup real, restauração | abertura do CNPJ, se for o caso; conta Stripe LIVE |
| D2 | janela A | minutas viram texto final |
| D3 | janela B | teste de vídeo com 3 aparelhos |
| D4 | janela C | teto de IA; 20 perguntas à assistente |
| D5 a D6 | H2 e segundo fator do dono | material de divulgação |
| D7 a D8 | **transição única** (abaixo) | — |
| D9 | abertura para casas convidadas | acompanhamento diário |
| D9 + 30 | 0236 e 0237 | desconto no Pix, Plus |

**Caminho crítico:** conta B2 → restauração provada → A → B → C → H2 → transição. O advogado e a conta LIVE correm em paralelo e podem virar o gargalo se começarem tarde.

### Transição única (um dia, nesta ordem; qualquer falha para e volta)
1. Backup novo e restauração conferida.
2. Supabase Pro (sem PITR na abertura, ver `BACKUP_HORARIO_RPO.md`); Vercel Pro.
3. Limpeza: `supabase/launch/limpeza_dados_de_teste.sql` e depois `limpeza_contas_de_teste.sql`, cada uma com simulação antes.
4. Chaves e webhooks LIVE.
5. Termos, Política e preços finais.
6. Cobrança real mínima, devolvida e conciliada.
7. Abertura.

## 6. Critérios de aceite da abertura
- jornadas e checks do CI verdes no commit publicado;
- `promocao_estado.sql` e `p8_poscheck.sql` com tudo `ok`;
- as 10 funções iguais ao repositório;
- restauração `aprovado: true` com menos de 24 horas;
- H2 e cobrança real sem divergência no livro;
- 7 dias sem rotina estourando o tempo, contados da janela A;
- Termos aceitos na versão final por uma conta nova.

## 7. Decisões que ficam abertas, sem travar
- **Visitas e alcance da página da casa** (Blueprint §28.1): prontos e desligados; dependem do texto na Política (`RASCUNHO_POLITICA_VISITAS_E_INTENCOES.md`).
- **Plus:** nome, preço e minutos.
- **Desconto no Pix:** pronto e desligado.
