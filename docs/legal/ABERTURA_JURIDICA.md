# Termos, Política, preços e retenção para a abertura — 26/12/2026

Só a M1 foi publicada (versão `2026-12-rascunho-24`, prazo de 40 dias aprovado pelo proprietário em 28/12); o resto não. A versão `2026-11-rascunho-23` já tinha sido revisada em rodadas com o advogado; a M1 ainda não passou por ele. Conferi cada promessa dos textos contra o que o sistema faz (jornadas ponta a ponta, `tests/jornadas/`).

## 1. O que o sistema já cumpre, provado
| Promessa no texto | Prova |
|---|---|
| Cancelar antes do início devolve tudo, inclusive a comissão, sem pedir | jornada 1; ritual cancelado pela casa: jornada 3 |
| Depois do início, relato em até 30 dias, com decisão da administração | jornada 3 |
| 15% em ritual coletivo; 4% em serviço, venda pela assistente e mensalidade de membro | jornadas 1 e 2 (livro-razão) |
| Arrependimento de 7 dias: plano integral; créditos não usados; dias de destaque não iniciados | jornada 2 (R$ 299,90; R$ 19,90; 6 de 7 dias) |
| Fatura vencida: aviso, tolerância, suspensão, bloqueio total e volta automática ao pagar | jornada 4 |
| Exclusão da conta em 7 dias, com anonimização e retenção dos registros financeiros | jornada 3 |
| Proposta no chat vale 24 h e não reserva | jornada 3 |
| No Grátis, contato externo em conteúdo público é recusado | jornada 4 |
| CPF/CNPJ criptografado, pedido só ao contratar | jornadas 2 e 4 |

**Corrigido agora:** o app enviava o nome de quem não tem foto, com o IP de quem visita, a um serviço externo de avatares, e buscava fontes e uma imagem em outros dois. A Política não citava nenhum. Passou a ser tudo local, e um teste impede a volta.

## 2. O que falta nos textos (minutas prontas)
**M1. Cópias de segurança: PUBLICADA em 28/12, com 40 dias** (seção "Quanto tempo guardamos"). Informativa: não subiu a versão mínima, para não pedir dois aceites seguidos; o novo aceite vem com a versão final (J4)
> Cópias de segurança: para recuperar a plataforma em caso de falha ou ataque, guardamos cópias cifradas em provedor contratado, com acesso restrito. Um dado excluído pode permanecer nessas cópias até elas vencerem, em até 40 dias, sem uso para qualquer outra finalidade. Se uma cópia for restaurada, as exclusões já atendidas são refeitas.

**M2. Quem trata dados em nosso nome** (nova seção; hoje a IA é citada sem nome e vários provedores não aparecem)
| Provedor | Para quê | Dados |
|---|---|---|
| Supabase | banco, login e arquivos | todos os da conta |
| Vercel | hospedagem do site | conexão (IP) |
| Stripe | pagamentos | pagador, valor, cartão (nunca passa por nós) |
| OpenRouter e o modelo de IA em uso | respostas da assistente e da Conecta | a conversa enviada à assistente |
| Resend | e-mails | e-mail e conteúdo do aviso |
| Daily e LiveKit | vídeo | nome de exibição, conexão, áudio e vídeo ao vivo |
| Backblaze (quando o backup for ligado) | cópias de segurança cifradas | todos, cifrados |

**M3. Encarregado e canal** (seção "Seus direitos")
> Encarregado pelo tratamento de dados: [NOME]. Canal: [E-MAIL]. Respondemos em até [PRAZO] dias.

**M4. Idade mínima** (Termos do cliente; hoje só o vídeo trata disso)
> Para criar conta e contratar é preciso ter 18 anos ou mais. Menores participam apenas representados ou assistidos pelo responsável legal.

**M5. Lei aplicável e foro** (os dois Termos)
> Aplica-se a lei brasileira. Fica eleito o foro do domicílio do consumidor nas relações de consumo e o de [CIDADE/UF] nas demais.

Todas mudam direito ou dado tratado, portanto sobem a versão mínima: aviso na Home e novo aceite só na próxima contratação, como já implementado.

## 3. Decisões que dependem do proprietário
| # | Decisão | Minha recomendação | Trava a abertura? |
|---|---|---|---|
| J1 | Pessoa física ou CNPJ como operador | CNPJ antes de cobrar de verdade | **sim** (conta Stripe real, notas e Termos) |
| J2 | Encarregado, e-mail do canal e prazo de resposta | endereço no próprio domínio; 15 dias | **sim** |
| J3 | Prazo das cópias de segurança (M1) | **DECIDIDO em 28/12: 40 dias** (30 de trava, 7 para o provedor apagar e folga); levar ao advogado junto com M2 a M5 | não mais |
| J4 | Aprovar M1 a M5 com o advogado e trocar "rascunho" pela versão final | uma versão única, publicada na véspera | **sim** |
| J5 | Base da transferência internacional para dado religioso | ver pergunta 1 ao advogado | **sim** |
| J6 | Preços: confirmar Essencial 89,90, Profissional 179,90, Premium 299,90; vaga extra 29,90/39,90; créditos 19,90/49,90/89,90; destaque 29,90 (cidade) e 39,90 (estado) por dia; impulsionar 19,90 e 29,90 por dia | manter; todos foram cobrados certo nas jornadas | **sim** (confirmação) |
| J7 | Plus: preço decidido (R$ 499 por mês, 24/11); nome e minutos de vídeo | abrir sem vender o Plus; vídeo depois do teste com 3 aparelhos | não |
| J8 | Desconto de 5% no Pix | desligado na abertura; ligar no 2º mês | não |
| J9 | Teto mensal de gasto com IA no OpenRouter | temporário para o piloto: US$ 30 na chave (`PILOTO_IA_30_DIAS.md`); definitivo depois dos dados | **sim** |
| J10 | Limpar contas e pedidos de teste | na janela de abertura, depois do backup | **sim** |

## 4. Mensagem pronta para o advogado
> Dr., estamos na reta final do Ilê Conecta. Separei por ponto.
>
> **1. Transferência internacional.** *O que já temos:* a Política informa que usamos provedores fora do Brasil, com base na execução do contrato (LGPD, art. 33, IX). *O que pretendo:* listar os provedores pelo nome. *Dúvida:* como tratamos convicção religiosa, essa base basta ou precisamos de consentimento específico ou das cláusulas-padrão da Resolução CD/ANPD 19/2024 com cada provedor?
>
> **2. Cópias de segurança.** *O que já temos:* exclusão em 7 dias e retenção de 5 anos dos registros financeiros. *O que pretendo:* cópias diárias cifradas, que não podem ser apagadas antes de vencer (proteção contra ataque), por até 40 dias. Nesse prazo nem nós conseguimos apagar uma cópia. *Dúvida:* o texto M1 é suficiente para quem pediu exclusão?
>
> **3. Encarregado.** *O que já temos:* pedidos pelo suporte do app. *O que pretendo:* publicar nome e e-mail. *Dúvida:* posso ser eu mesmo o encarregado no início?
>
> **4. Idade.** *O que já temos:* regra de 18 anos só para consulta por vídeo. *O que pretendo:* 18 anos para criar conta e contratar (texto M4). *Dúvida:* basta a declaração no cadastro?
>
> **5. Foro e lei.** *O que já temos:* os Termos não trazem. *O que pretendo:* o texto M5. *Dúvida:* alguma ressalva?
>
> **6. Operador.** *O que já temos:* operação em nome de pessoa física. *O que pretendo:* passar para CNPJ. *Dúvida:* quem já aceitou os Termos precisa aceitar de novo na troca?
>
> **7. Guarda do CPF/CNPJ.** *O que já temos:* o documento de quem paga plano fica cifrado e só serve à cobrança. A Política diz "5 anos". *O que pretendo:* apagar em 31 de dezembro do quinto ano depois do último movimento financeiro, contando do ano seguinte, como no prazo tributário (CTN, art. 173, I). Não apaga com plano pago ativo, cobrança aberta, reembolso não concluído, contestação ou chamado aberto; quando o caso termina, a contagem vale. *Dúvida:* o critério está certo e a Política deve trocar "5 anos" por "até o fim do quinto ano seguinte"?
>
> **8. Fornecedores das cópias.** *O que já temos:* a lista de provedores ainda não cita quem guarda as cópias. *O que pretendo:* incluir a Backblaze (guarda, cifrado) e o GitHub (executa a cópia). *Dúvida:* muda algo na resposta do ponto 1?
