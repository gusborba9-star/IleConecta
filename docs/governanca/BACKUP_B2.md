# Backup no Backblaze B2 — 25/12/2026

**Estado: IMPLEMENTADO e TESTADO com B2 emulado e dados sintéticos. NÃO HOMOLOGADO contra uma conta B2 real.** Nenhuma conta, bucket, chave ou segredo foi criado; nenhum backup ou restauração real foi executado.
Código: `scripts/backup/b2.mjs` (regras), `destino.mjs` (gravação), `storage_bytes.mjs` (arquivos), `nuvem/` (restauração, evidência, conferência), `infra/vigia/b2.js`. Emulador, só para testes: `scripts/backup/emulador_b2.mjs`.

## O que o B2 faz de diferente, e a resposta
| No B2 | Risco | Resposta |
|---|---|---|
| apagar pelo nome só **esconde**; a versão fica | quem grava também consegue esconder tudo | a restauração baixa pela **versão anotada no selo**, não pelo "arquivo atual" |
| gravar no mesmo nome cria outra versão | lixo por cima passaria por cópia | idem; e cada backup acusa o que foi escondido, sobreposto ou tem data futura (execução vermelha e aviso da vigia) |
| apagar de verdade exige `deleteFiles` | chave vazada destruiria as cópias | **nenhuma** chave do sistema tem `deleteFiles` nem `bypassGovernance`; chave que tenha é recusada antes de copiar |
| a trava vale por versão e, em *compliance*, ninguém a retira antes | prazo errado não tem conserto | teto de 30 dias no código e na conferência do bucket |
| regra do bucket pode esconder por idade | backup parado perderia a última cópia | regra desse tipo é recusada; só se apaga o que a limpeza escondeu depois de uma cópia nova |
| limite diário responde 403, como falta de permissão | "só leitura" seria aprovado por engano | as permissões são lidas da própria chave; o limite tem mensagem própria |

## Prazos
| Pasta | Trava | Limpeza |
|---|---|---|
| `db/`, `schema/`, `complementos/`, `manifest/`: primeiro conjunto do dia | 30 dias | escondido aos 30 dias; o bucket apaga 7 dias depois |
| as mesmas, demais conjuntos | 2 dias | escondido às 48 h; o bucket apaga 7 dias depois |
| `storage/`, `storage-versoes/`, `storage-manifest/` | 30 dias; a de `storage/` e `storage-versoes/` é renovada quando faltam menos de 20, enquanto o arquivo existir na origem | nunca apagado pelo sistema |

Os 7 dias são o prazo para desfazer uma limpeza indevida. Arquivo de conta excluída deixa de ser renovado: 30 dias depois, no máximo, pode ser eliminado pelo dono da conta. O prazo e a forma continuam decisão do proprietário (LGPD).

## Configuração que o código exige (`b2.mjs` confere e recusa o que faltar)
**Bucket `ileconecta-backup`:** privado; Object Lock ligado, sem retenção padrão; quatro regras de ciclo de vida, uma para cada prefixo `db/`, `schema/`, `complementos/`, `manifest/`: esconder = vazio, apagar = 7 dias depois de escondido. Nenhuma regra em `storage*` nem para o bucket inteiro.
**Bucket `ileconecta-evidencias`:** privado; regra só em `estado/`, apagar 7 dias depois de escondido (esse caminho é regravado a toda hora).

| Chave | Bucket | Permissões |
|---|---|---|
| 1. cópia | backup | `listBuckets,readBucketRetentions,listFiles,readFiles,writeFiles,readFileRetentions,writeFileRetentions` |
| 2. restauração | backup | `listFiles,readFiles` |
| 3. evidências | evidências | `listBuckets,listFiles,readFiles,writeFiles` |
| 4. segunda vigia (contínuo) | evidências | `listFiles,readFiles` |

**Criação sem erro manual, inclusive pelo celular:** `scripts/backup/nuvem/criar_b2.mjs`. O painel do B2 só oferece três tipos prontos de chave; o script cria os buckets, as regras e as chaves com as permissões exatas, confere cada uma no próprio B2 e mostra um valor por vez, com o nome do segredo e o ambiente do GitHub. Bucket que já exista e esteja diferente: para, sem alterar.

### Roteiro pelo celular (exige autorização; nada disto foi executado)
Precisa de um terminal no navegador. O Google Cloud Shell serve: é gratuito, pede só uma conta Google e já traz Node.js. Se pedir cartão ou faturamento, **parar**. O script recusa rodar no GitHub.
1. B2: criar a conta e ligar o segundo fator. Se pedir cartão, **parar**. Em *Application Keys*, gerar a chave mestra.
2. Terminal: `git clone https://github.com/gusborba9-star/IleConecta && cd IleConecta && npm ci --prefix scripts/backup --omit=dev --ignore-scripts`
3. `node scripts/backup/nuvem/criar_b2.mjs provar` — bucket descartável, só dado sintético. Responde os itens 1 a 4 e 7 da lista abaixo. O resultado não tem segredo: pode ser colado na conversa.
4. Só com a prova aprovada: `node scripts/backup/nuvem/criar_b2.mjs criar` — cadastrar cada valor no GitHub antes do Enter; a tela é apagada em seguida.
5. No B2, gerar **outra** chave mestra: isso invalida a que foi digitada. Fechar o terminal.
6. Actions → *Conferir segredos do P2*.

Troca anual: `criar_b2.mjs chaves`; a cópia avisa 30 dias antes do vencimento.

Os nomes dos segredos do GitHub não mudaram. A região sai do endereço. A vigia passa a precisar também de `EVIDENCIA_ENDPOINT`, `EVIDENCIA_ACCESS_KEY_ID` e `EVIDENCIA_SECRET_ACCESS_KEY` (chave 3 ou outra igual).

## Quando algo dá errado
| Situação | O que acontece |
|---|---|
| destino, chave ou bucket fora do padrão, ou limite diário atingido | reprova **antes** de ler o banco e fecha a janela |
| 429, 503 ou queda de rede | nova tentativa com espera; depois reprova |
| resposta perdida depois de gravar | versão repetida e idêntica; inofensiva |
| queda antes do selo | conjunto incompleto, avisado e ignorado |
| arquivo que sumiu do destino | copiado de novo na próxima execução |
| selo mais novo forjado ou estragado | restauração recusa; escolher um anterior em *Restauração de prova* → `conjunto` |
| conjunto forjado com a chave da cópia | o selo não bate com o registrado nas evidências (outra chave, outro bucket): **REPROVADA** |
| vigia sem acesso ao B2 | aciona a cópia na hora certa e avisa a cada 6 h que está sem visão |

## Só uma conta B2 real responde
1. Object Lock e as chaves funcionam na conta gratuita, sem cartão.
2. `Content-MD5`, os cabeçalhos de trava e a leitura da trava por versão se comportam como no emulador.
3. Esconder um arquivo **travado** é aceito com `writeFiles`. A documentação não diz. Se for recusado, nada se perde: a limpeza avisa e o armazenamento cresce.
4. A data de cada versão distingue a original da sobreposta.
5. O texto do erro de limite diário na API S3 (reconhecido por "cap exceeded") e se o limite realmente barra a gravação.
6. As regras do bucket respeitam a trava e só apagam o escondido.
7. Os códigos 401 e 403 de chave errada, e o que cada opção do painel inclui.
8. Tempo e consumo reais de uma cópia inteira.

`criar_b2.mjs provar` responde os itens 1 a 4 e 7. Os itens 5, 6 e 8 só aparecem com dias de uso.

## Riscos que permanecem
- Quem roubar a chave da cópia consegue **gravar** lixo, ocupar espaço e forjar a lista usada pela cópia incremental. Não consegue apagar nem alterar o que já está travado; o ensaio mensal confere cada arquivo.
- Quem tomar a **conta** B2 apaga o que não estiver travado e pode encerrar a conta. Exige segundo fator.
- `storage-manifest/` não tem limpeza: cresce devagar.
- Cada arquivo é lido inteiro na memória e enviado de uma vez: limite prático de poucos GB por arquivo.

## Provas
`tests/backup-b2.test.mjs`, `tests/conferir-segredos.test.mjs`, `supabase/verify/verify_b2_provisionamento.mjs` (criação da conta e prova), `supabase/verify/verify_backup_b2.mjs` (integração e ataques, com o cliente S3 real), `verify_backup_horario.mjs` (dump real) e, no CI, cópia, ataque, restauração isolada e evidência na pilha real do Supabase.
Fontes: documentação da Backblaze sobre Object Lock, ciclo de vida, permissões de chaves, API S3 e API nativa v4, lida em 25/12/2026.
