# Lançamento: o que está pronto, o que falta e em que ordem — 26/12/2026

Documento de comando da reta final. A divergência item a item entre plataformas continua em `MATRIZ_NIVELAMENTO.md`.

## 1. As cinco categorias
**Produto implementado.** Todos os módulos do Blueprint previstos para a abertura: contas, casas, descoberta, comunidade, serviços, rituais, agenda, proposta no chat, pagamentos, reembolsos, comissões, planos, créditos, equipe, membros, assistente, Conecta, destaque, suporte, moderação, recuperação de acesso, exclusão de conta, vídeo e administração.

**Produto validado.** 38 jornadas no navegador, com login, API, banco e funções reais; Stripe, IA, e-mail e vídeo simulados (seção 2). Repetidas com o banco como está hoje em produção (0230), onde o segundo fator ainda não existe. Com Stripe TEST real: cobrança automática, 20/20.

**Código pronto, ainda não publicado.**
| O quê | Onde entra |
|---|---|
| Correções de tela desta entrega | merge desta PR (a Vercel publica sozinha) |
| 0231 e 0232; 0238 a 0240; 0234, 0235 e 0243 | janela A |
| `purge-files`, `account-recovery`, `support-admin`, `video`, `platform-billing`, `push-notify`, `conecta`, `assistant-chat` | janela B |
| 0241, 0242 e `payments` (inclui o fechamento do reembolso por cancelamento) | janela C |
| 0236 e 0237 | cerca de 30 dias depois da abertura |
| 0233 | nunca |

**Infraestrutura ativada na migração para planos pagos.** Supabase Pro (backup diário e PITR, senha vazada recusada, limites maiores); Vercel Pro (uso comercial); Stripe LIVE com webhooks; teto de gasto de IA.

**Bloqueadores reais da abertura.** Os da seção 4.

## 2. O que funciona, com prova
| Domínio | Provado de ponta a ponta |
|---|---|
| Clientes e casas | cadastro com aceite; conta de recebimento; publicar serviço e ritual; seguir; avaliar e responder; excluir a conta |
| Descoberta e campanhas | casa aparece na busca; destaque pago aparece primeiro na cidade; 6 de 7 dias devolvidos |
| CRM, membros e administração | convite, aceite, mensalidade gerada e paga; equipe atende e perde o acesso na hora; 40 telas da administração |
| Pagamentos e comissões | 15% em ritual, 4% em serviço, chat e mensalidade; livro com bruto, plataforma e casa; pagamento atrasado volta sozinho |
| Reembolsos | cancelamento do cliente e da casa; problema na entrega com decisão; plano, créditos e destaque em 7 dias |
| Planos e créditos | assinatura com CPF; cobrança única com aviso duplicado; franquia antes do pacote; suspensão, bloqueio e volta ao pagar |
| IA | responde fora do horário, vende no chat, passa para a pessoa e não fala por cima |
| Reservas e agenda | última vaga, fila de espera, horário de 15 minutos, proposta de 24 horas |
| Vídeo | casa e membro entram na sala (fornecedor simulado) |
| Segurança | segundo fator, bloqueio por senha errada, contato externo recusado no Grátis, sem envio a terceiros |

Provas: `npm run test:jornadas` 38/38 · unitários 1356/1356 · Connect 128/128 · rotina completa do banco, funções, financeiro e backup 188/188.

## 3. O que falta testar, e só dá com o serviço real
| Teste | Depende de | Aceite |
|---|---|---|
| Vendas, reembolso, disputa e comissão no Stripe TEST (H2) | janela C | toda linha do roteiro com o esperado e confronto sem divergência nova |
| Vídeo com 3 aparelhos e contagem de minutos | proprietário | `ROTEIRO_TESTE_VIDEO.md`; só trava a venda do Plus |
| Mensagem em tempo real entre dois aparelhos | nada: 5 minutos | aparece sem recarregar |
| Resposta da IA real em 20 perguntas típicas | teto de gasto (J9) | nenhuma resposta inventada sobre preço ou regra |
| Uma cobrança real mínima, devolvida | conta LIVE | conciliada nos dois livros |

## 4. Bloqueadores reais
1. Backup real restaurado com sucesso.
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
2. Supabase Pro com PITR; Vercel Pro.
3. Limpeza dos dados de teste.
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

## 7. Pendências menores, que não travam
- fatura devolvida continua com o selo "Paga" (o histórico mostra o reembolso);
- a sugestão do sistema na recuperação de acesso é conservadora demais com três acertos fortes;
- o número de pedidos pendentes no menu só atualiza ao trocar de tela.
