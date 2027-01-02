# Lançamento: o que está pronto, o que falta e em que ordem — 02/01/2027

Documento de comando da reta final. O confronto requisito a requisito está em `CONFRONTO_BLUEPRINT.md`. A divergência item a item entre plataformas continua em `MATRIZ_NIVELAMENTO.md`.

## 0. Plano por objetivos (vigente desde 26/12/2026)
Estados: **código** pronto · **CI** testado, com fornecedores simulados · **externo** testado com o fornecedor real em teste · **no ar** publicado · **provado** em produção.
| Objetivo | Feito | Falta | Depende de |
|---|---|---|---|
| 1. Produto | 25 de 25 critérios do Blueprint: código e CI; site no ar | nada de construção; ~~pôr no ar as partes que esperavam o banco e as funções~~ (feito) | — |
| 2. Segurança | isolamento entre casas, RLS, exclusão de conta e auditoria: código e CI | ~~segundo fator do dono~~ (pronto no painel, 1 aplicativo cadastrado; segundo aparelho e exigência ficam para **depois da operação real**, decisão do dono); senha vazada recusada (Pro); varredura de segredos | dono |
| 3. Backup | **cópia real, restauração 53 de 53 e cópia automática no ar (29/12)**; 7 dias de medição | ~~prova descartável → buckets → cópia real → restauração comprovada~~ (feitos) → ~~cópia automática~~ (feita) | nada; medição até 06/01 |
| 4. Nivelamento | **janelas A, B e C feitas (28 e 29/12)**: banco, 10 funções e site iguais ao repositório | ajustes no GitHub e na Vercel (`MATRIZ_NIVELAMENTO.md` §2.1) | dono |
| 5. Financeiro | os dois defeitos (reembolso pendente e cartão automático): corrigidos em código e CI; cobrança automática: externo, 20/20; venda, comissão, reembolso e disputa: externo, 68/68 | ~~publicar; H2~~ (feitos em 29/12, com a 0257); cobrança real mínima | conta LIVE |
| 6. Lançamento | desempenho remedido e no ar; custos projetados (`CUSTOS_E_MARGEM.md`); orçamento da IA em código e CI | Pro, Stripe LIVE, textos jurídicos; ~~teto de IA~~ (US$ 30 por mês, feito em 29/12) | dono; advogado |

**Caminho crítico:** ~~conta B2 → restauração comprovada → janela A → B → C → H2 (Stripe TEST)~~ (feitos em 28 e 29/12) → textos e preços finais → **última etapa, tudo junto: CNPJ, Pro e LIVE** → abertura.

**Decisão do dono (02/01/2027):** CNPJ, Supabase Pro e Vercel Pro são a **última etapa do projeto**, porque geram custo mesmo sem cliente. Nada que gere mensalidade entra antes disso.

**Sequência executável dos objetivos 3, 4 e 5:** `ROTEIRO_OPERACIONAL_3_4_5.md`.

## 1. As cinco categorias
**Produto implementado.** Todos os módulos do Blueprint previstos para a abertura: contas, casas, descoberta, comunidade, serviços, rituais, agenda, proposta no chat, pagamentos, reembolsos, comissões, planos, créditos, equipe, membros, assistente, Conecta, destaque, suporte, moderação, recuperação de acesso, exclusão de conta, vídeo e administração.

**Produto validado.** Jornadas no navegador (12 arquivos), com login, API, banco e funções reais; Stripe, IA, e-mail e vídeo simulados (seção 2). Com Stripe TEST real: cobrança automática, 20/20; venda, comissão, reembolso, disputa e conciliação, 68/68.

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
| Segurança | segundo fator completo (dois aplicativos, exigência, aparelho perdido, troca de senha), bloqueio por senha errada, contato externo recusado no Grátis, sem envio a terceiros |

Provas: jornadas, unitários e telas nos 10 checks do GitHub a cada PR · Connect 128/128 · rotina completa do banco, funções, financeiro e backup 192/192.

## 3. O que falta testar, e só dá com o serviço real
| Teste | Depende de | Aceite |
|---|---|---|
| Vídeo com 3 aparelhos e contagem de minutos | **passou em simulação** em 02/01/2027 (servidor LiveKit real, três navegadores); com 2 aparelhos reais o proprietário já testou | `ROTEIRO_TESTE_VIDEO.md`; aplicar a 0262 antes de vender o Plus; eco, 4G e iPhone só com aparelho de verdade |
| ~~Resposta da IA real em 20 perguntas típicas~~ **feita em 02/01/2027** (ROADMAP 216) | — | nenhuma resposta inventada sobre preço ou regra |
| Uma cobrança real mínima, devolvida | conta LIVE | conciliada nos dois livros |

## 4. Bloqueadores reais
1. Backup real restaurado com sucesso. **Feito em 28/12/2026.**
2. Janelas A, B e C executadas. **Feito em 28 e 29/12/2026.**
3. H2 aprovada. **Feito em 29/12/2026** (cancelamento e abertura de contestação).
4. (última etapa) Conta Stripe LIVE no nome do operador definitivo e webhooks. A conta real existe no CPF; a abertura do CNPJ começou em 29/12 (falta o contador confirmar as atividades).
5. (última etapa) Supabase Pro e Vercel Pro.
6. Termos, Política e preços aprovados (`docs/legal/ABERTURA_JURIDICA.md`: J1 a J6, J9, J10).
7. ~~Conta do dono com segundo fator (dois aplicativos e exigência ligada).~~ **Não bloqueia mais** (decisão do dono, 30/12/2026 e 02/01/2027): fica para depois da operação real; a função já está no painel.

## 5. Cronograma integrado
Prazos de trabalho, não promessa. Feitos: conta B2, prova, backup real, restauração, janelas A, B e C, H2, cópia automática e teto de IA (28 e 29/12).
| Quando | Operação (caminho crítico) | Em paralelo |
|---|---|---|
| agora, sem custo fixo | advogado (Termos, Política, marca); preços finais | vídeo com 3 aparelhos |
| até 06/01 | 7 dias de cópia automática dentro de 3h30 | contestação de teste vence em 06/01 |
| última etapa, com textos e preços prontos | CNPJ e conta LIVE; depois a **transição única** (abaixo) | material de divulgação |
| dia seguinte | abertura para casas convidadas | acompanhamento diário |
| 30 dias depois | 0236 e 0237 | desconto no Pix, Plus; segundo aparelho do dono e exigência, quando ele quiser |

**O que separa o projeto da última etapa:** textos do advogado e preços finais.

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
- **Plus:** preço decidido, R$ 499 por mês; o campo fica vazio até o teste de vídeo com 3 aparelhos, porque preencher já vende. Nome e minutos (3.000) podem mudar até lá.
- **Desconto no Pix:** pronto e desligado.
