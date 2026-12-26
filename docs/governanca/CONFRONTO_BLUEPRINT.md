# Confronto final com o Blueprint — 26/12/2026

Cada requisito do `BLUEPRINT_DEFINITIVO.md` contra o que o código faz. Não substitui `LANCAMENTO.md` (o que falta para abrir).

**Estados.** *Validado*: percorrido no navegador com login, API, banco e funções reais. *Implementado*: no código, com teste de tela, banco ou unidade, sem jornada completa. *Parcial*: falta uma parte. *Ausente*: não existe.
**Limite de toda linha "validado".** Stripe, IA, e-mail e vídeo são simulados nas jornadas. A exceção é a cobrança da plataforma às casas, aprovada com o Stripe TEST real (20/20). Nada aqui prova um fornecedor externo em produção.
**J01 a J09** = arquivos de `tests/jornadas/`.

## 1. Impeditivos: encontrados e corrigidos neste pacote
| § | Requisito | Estado antes | Evidência | Lacuna | Correção | Aceite |
|---|---|---|---|---|---|---|
| 16 | Denúncia, remoção e revisão de conteúdo ilícito | **parcial**: só chat, Momentos e avaliações | não havia botão nem função para publicação, comentário, serviço, ritual ou página | conteúdo ilegal não podia ser denunciado nem retirado pela administração | denúncia em todo conteúdo público; fila da administração; retirada com motivo; contestação da casa em 7 dias; imagem de criança sem autorização sai na hora (0245) | J08: denunciar → retirar → casa lê o motivo → contesta → volta ao ar |
| 19.6 | Casa vê vendas, bruto, comissão, tarifa, líquido, reembolsos e extrato | **ausente** | a tela Recebimentos só tinha a conta Stripe | a casa vendia sem ver o que ficou com cada parte | "Vendas e extrato" por mês, com planilha (0246) | J08: valores iguais aos do livro-razão, antes e depois da devolução |
| 3.2 | Comprovante do cliente | **ausente**, embora a tela o citasse | nenhuma rota de comprovante | o cliente não tinha prova do pagamento | `/comprovante/:id`, para imprimir ou salvar | J08: dados certos; outra pessoa não abre; diz quando foi devolvido |
| 7.1 e 10 | Abrir um ritual por link | **quebrado, e está no ar** | `/rituais/:id` só conhecia dados de demonstração | "Entrar para reservar" (criado na #446) e o ritual citado em Momentos (anterior) davam "Ritual não encontrado" | o link abre o cartão certo na página da casa | J08: link → cartão com "Reservar vaga" |

## 2. Ajustes menores
### Corrigidos neste pacote
| § | Requisito | Estado antes | Correção | Aceite |
|---|---|---|---|---|
| 24 | Verificação de casa | ausente: o selo existia sem ferramenta | tela Verificação, com motivo e registro na auditoria | J08 |
| 15 | Recusa de convite de equipe | ausente | botão Recusar; o link morre e a casa é avisada | J08 |
| 7.2 | Busca por serviço; filtro presencial ou a distância e por estado | parcial | busca e filtros em Descobrir e Explorar | J08 |
| 12 | Cancelamento pela casa explica a devolução | texto omisso | a tela diz que o cliente recebe tudo | J08: devolução integral |
| 27 | Contraste mínimo 4,5:1 | botões vermelhos e contadores com 3,2:1 no tema escuro e na administração | cor própria para fundo vermelho | `tests/ui/dinheiro-e-denuncia.spec.mjs` |

### Fechados na segunda parte (migration 0247)
| § | Requisito | Estado antes | O que existe agora | Aceite |
|---|---|---|---|---|
| 14 | Tarefas no CRM | ausente | tarefa com prazo, pessoa e responsável em Pessoas da casa; entra na central de pendências e na história da pessoa; a equipe vê e conclui só as suas | J09; `verify_0247` |
| 13 | Transferir a conversa | parcial | botão "Passar" para a titular ou alguém da equipe que responde; quem recebe é avisado | J09 |
| 16 | Salvar publicação | ausente | Salvar e a tela Salvos, na conta da pessoa; a casa não fica sabendo | J09 |
| 19.5 | Aviso de atraso ao cliente | parcial | um aviso por pedido, sem mexer no pedido nem no dinheiro | J09 |
| 18.5 | Descarte do CPF/CNPJ após 5 anos | ausente | rotina diária; nunca descarta com plano pago, dívida ou fatura mais nova que 5 anos | `verify_0247` |
| 16 | Abrir publicação antiga por link ou aviso | **quebrado**: só as 50 mais novas abriam | busca a publicação pedida | `tests/ui/lacunas-blueprint.spec.mjs` |

### Fechado depois das publicações (migration 0248)
| § | Requisito | Estado antes | O que existe agora | Aceite |
|---|---|---|---|---|
| 26 | Acesso do titular aos próprios dados | **parcial**: a cópia parou na 0134, sem mensalidades, vínculos, curtidas, salvos, denúncias, acessos e conteúdo da casa | cópia completa, sem dado de terceiros; anotação interna da casa e sinais antifraude ficam para pedido no Suporte | `verify_0248`, com trava para toda tabela nova ligada a uma pessoa |

### Decisão do proprietário
| § | Requisito | Estado | Por quê |
|---|---|---|---|
| 15 | Equipe com acesso a financeiro, planos, configurações e edição de ofertas | **parcial, de propósito** | a regra registrada na 0063 é que dinheiro, plano, perfil da casa e equipe nunca vão para colaborador; o Blueprint lista essas permissões. Conversas, pedidos, publicação, agenda, membros e números já são delegáveis |

## 3. Matriz por domínio
| § | Domínio | Estado | Evidência | Lacuna |
|---|---|---|---|---|
| 3.1 | Ambiente público | validado | J07: visitante busca, abre a casa e volta a ela ao se cadastrar | — |
| 3.2 | Ambiente do cliente | validado | J01, J03, J08 | — |
| 3.3 | Ambiente da casa | validado | J01, J02, J05 (todas as telas) | — |
| 3.4, 24 | Administração | validado | J03, J05, J07, J08; auditoria de quem fez | — |
| 4 | Contas e isolamento entre casas | validado | J01, J02; verificações de RLS da rotina completa | — |
| 5 | Capacidades por plano, configuração e permissão | validado | J02, J04, J06; o banco decide | — |
| 6 | Eventos e avisos sem repetição | validado | J01 a J04; tempo real no Supabase real local | — |
| 7 | Perfil público e descoberta | validado | J07, J08 | — |
| 8 | Catálogo, item privado e condições aceitas | validado | J01, J07 | — |
| 9 | Agenda única, sem dois no mesmo horário | validado | J03; concorrência no banco | — |
| 10 | Rituais: vagas, fila, cancelamento, início e fim | validado | J01, J03 | — |
| 11 | Assistente completa, só encaminhando, desligada | validado com IA simulada | J02, J07 | qualidade da resposta real não provada |
| 12 | Checkout, reserva de 15 minutos, casos críticos | validado com Stripe simulado | J03; Connect 128/128 | H2 com Stripe TEST real |
| 13 | Atendimento e passagem para a pessoa | validado | J02, J07, J09 | — |
| 14 | CRM: pessoas, segmentos, linha do tempo, pendências | validado | J02, J05, J09 | — |
| 15 | Equipe | validado | J02, J08, J09 | decisão do §2 |
| 16 | Comunidade, Momentos e moderação | validado | J03, J04, J07 a J09 | — |
| 17 | Destaque e impulsionamento | validado | J02, J07 | — |
| 18 | Planos, vagas extras, créditos e inadimplência | validado; cobrança também no Stripe TEST real | J02, J04, J06; V1 20/20 | — |
| 19 | Comissões 15% e 4%, livro, reembolsos | validado com Stripe simulado | J01 a J03, J08; Connect 128/128 | H2 |
| 20 | Membros e mensalidades | validado | J02 | — |
| 21 | Notificações | validado no app | J01 a J08 | entrega de push e e-mail reais |
| 22 | Avaliações | validado | J01 | — |
| 23 | Suporte e ocorrências | validado | J03 | — |
| 25 | Arquitetura e donos dos dados | implementado | rotina completa | — |
| 26 | Segurança e LGPD | validado localmente | J04 e J10; verificações do banco; a exclusão varre todas as colunas de pessoa (0249); arquivo de conta excluída sai do backup em até 40 dias | backup real; segundo fator do dono |
| 27 | Celular, computador e acessibilidade | validado | J05; axe claro e escuro; 320 px; texto a 200% | — |
| 28.1 | Indicadores da casa | implementado | verificações do banco; telas na J05 | visitas e alcance prontos e **desligados**, à espera do texto na Política |
| 28.2 e 28.3 | Indicadores centrais e inteligência | implementado | verificações do banco; telas na J05 | dependem de volume real |
| 32 | Critérios de conclusão | 25 de 25 atendidos no código | linhas acima | valem em produção depois das janelas A, B e C |

## 4. Melhorias futuras
Plus (nome, preço e teste com 3 aparelhos); desconto no Pix (pronto e desligado); cobrança extrajudicial (aceita, não construída); moderação por IA (fase 3).

## 5. Decisões de projeto que merecem registro
- **Denúncia não derruba conteúdo sozinha.** Um grupo organizado poderia calar um terreiro denunciando em massa. Só a administração retira. A exceção é imagem de criança sem autorização.
- **Quem denuncia nunca é identificado** para quem publicou.
- **Sem a 0247 os botões novos não aparecem**; nada mais muda.
- **Sem a 0245 e a 0246 nada para.** A denúncia vira chamado no Suporte e o extrato lê o livro que a casa já podia ler, sem o nome do cliente. O selo e a recusa de convite só passam a funcionar com a 0245.
