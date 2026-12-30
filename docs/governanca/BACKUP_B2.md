# Backup no Backblaze B2 — 26/12/2026

**Estado em 28/12: IMPLEMENTADO e TESTADO com B2 emulado; trava, leitura, bloqueio de exclusão e recuperação de dados fictícios PROVADOS no B2 real** (bucket descartável, execuções 52216683268, 52216844526, 52442824713 e 52443169291: a prova terminou em 29/12, com restauração idêntica depois do vencimento da trava). **Backup real FEITO em 28/12:** duas cópias da produção nos buckets definitivos (execuções 52404808267 e 52413811409, 23 de 23 arquivos) e **restauração 49 de 49** (52408570673). **Cópia automática e vigia LIGADAS em 29/12**, de 3 em 3 h; restauração da cópia nova 53 de 53 (52641318389).
O bucket descartável fica, vazio, por decisão do proprietário, para provas futuras; a chave dele vence sozinha em 03/01/2027, 23h39 de Brasília. Repetir depois disso exige chave nova e trocar os dois segredos do ambiente `prova-b2`.
Código: `scripts/backup/b2.mjs` (regras), `destino.mjs` (gravação), `storage_bytes.mjs` (arquivos), `nuvem/` (restauração, evidência, conferência), `infra/vigia/b2.js`. Emulador, só para testes: `scripts/backup/emulador_b2.mjs`.

## O que o B2 faz de diferente, e a resposta
| No B2 | Risco | Resposta |
|---|---|---|
| apagar pelo nome só **esconde**; a versão fica | quem grava também consegue esconder tudo | a restauração baixa pela **versão anotada no selo**, não pelo "arquivo atual" |
| gravar no mesmo nome cria outra versão | lixo por cima passaria por cópia | idem; e cada backup acusa o que foi escondido, sobreposto ou tem data futura (execução vermelha e aviso da vigia) |
| apagar de verdade exige `deleteFiles` | chave vazada destruiria as cópias | o que protege é a trava *compliance*, que nenhuma chave retira. A chave do painel traz `deleteFiles`: ver "Caminho pelo celular" |
| a trava vale por versão e, em *compliance*, ninguém a retira antes | prazo errado não tem conserto | teto de 30 dias no código e na conferência do bucket |
| regra do bucket pode esconder por idade | backup parado perderia a última cópia | regra desse tipo é recusada; só se apaga o que a limpeza escondeu depois de uma cópia nova |
| limite diário responde 403, como falta de permissão | "só leitura" seria aprovado por engano | as permissões são lidas da própria chave; o limite tem mensagem própria |

## Prazos
| Pasta | Trava | Limpeza |
|---|---|---|
| `db/`, `schema/`, `complementos/`, `manifest/`: primeiro conjunto do dia | 30 dias | escondido aos 30 dias; o bucket apaga 7 dias depois |
| as mesmas, demais conjuntos | 2 dias | escondido às 48 h; o bucket apaga 7 dias depois |
| `storage/`, `storage-versoes/` | 30 dias, renovada quando faltam menos de 20 enquanto o arquivo existir na origem | arquivo que **saiu da origem** e que **nenhuma cópia guardada usa mais**: escondido uma vez por dia; o bucket apaga 7 dias depois. Some de vez entre 30 e 40 dias depois de sair |
| `storage-manifest/` (listas, levam nomes de arquivos) | 30 dias | as que nenhuma cópia guardada usa: escondidas e apagadas do mesmo jeito |

Os 7 dias são o prazo para desfazer uma limpeza indevida.

**Conta excluída (corrigido em 26/12):** antes, o arquivo de quem saiu ficava no B2 para sempre, se ninguém o apagasse à mão. Agora sai sozinho em até 40 dias. Provado em 60 dias simulados: qualquer cópia ainda guardada continua restaurando tudo, nenhum falso alerta, e o arquivo que volta ganha cópia nova.
**Freio:** se mais de 25% dos arquivos (mínimo de 20) sumirem da origem, nada é escondido e a execução fica vermelha. Só siga com `liberar_limpeza` se foi você quem apagou. Lista ilegível ou ausente: nada é escondido.
**Se a chave da cópia vazar** e alguém esconder arquivos vivos: a trava segura cada versão por pelo menos 19 dias, com alerta em toda execução. É o prazo para trocar a chave.

## O que não tem volta: ler antes de autorizar
| Ação | Consequência | O que reduz o risco |
|---|---|---|
| ligar o Object Lock no bucket | não pode mais ser desligado naquele bucket | só vale para o bucket da cópia; dá para parar de usá-lo |
| gravar com trava *compliance* | até o prazo vencer, **ninguém** apaga nem encurta: nem você, nem eu, nem a Backblaze | 30 dias é o teto no código; as cópias de hora em hora ficam só 2 dias |
| 30 dias de trava | dado de quem pediu exclusão continua, cifrado, até 40 dias | texto M1 na Política, aprovado **antes** da primeira cópia real |
| gravar algo errado ou grande demais | ocupa espaço (e custa, acima de 10 GB) até vencer | a prova usa poucos KB, com trava de 1 dia, em bucket descartável; hoje o total é de cerca de 80 MB |
| perder a chave mestra | as cópias ficam ilegíveis para sempre; ninguém recupera | gerenciador de senhas **e** papel, antes da primeira cópia; o ensaio usa outra chave |

*Governance* não serve aqui: quem tem a permissão certa a derruba, e o objetivo é resistir a uma conta invadida.

## Configuração que o código exige (`b2.mjs` confere e recusa o que faltar)
**Bucket `ileconectabackup2026`:** privado; Object Lock ligado, sem retenção padrão; sete regras de ciclo de vida, uma para cada prefixo `db/`, `schema/`, `complementos/`, `manifest/`, `storage/`, `storage-versoes/`, `storage-manifest/`: esconder = vazio, apagar = 7 dias depois de escondido. Regra que esconda por idade é recusada.
**Bucket `ileconectaevidencias2026`:** privado; regra só em `estado/`, apagar 7 dias depois de escondido (esse caminho é regravado a toda hora).

| Chave | Bucket | Permissões |
|---|---|---|
| 1. cópia | backup | `listBuckets,readBucketRetentions,listFiles,readFiles,writeFiles,readFileRetentions,writeFileRetentions` |
| 2. restauração | backup | `listFiles,readFiles` |
| 3. evidências | evidências | `listBuckets,listFiles,readFiles,writeFiles` |
| 4. segunda vigia (contínuo) | evidências | `listFiles,readFiles` |

Essa tabela é o mínimo. Pelo painel saem chaves com mais permissões; o que muda está na Parte 2.

### Roteiro pelo celular
**Se qualquer tela pedir cartão ou cobrança, parar.**

**Parte 1 — provar, com texto fictício (autorizada em 26 e 27/12, só esta parte): sem terminal**
Workflow *Prova do Backblaze B2 (bucket descartavel)*, `prova-b2.yml`, com `prova_b2_acoes.mjs`. Só manual, só da `main`. Bucket `prova-descartavel-7d5ee9fadc` ou `provadescartavel7d5ee9fadc` (o painel recusou o hífen no celular), nunca reutilizado: o backup real recusa esse bucket. O nome vem da própria chave.
- **Sem chave mestra.** Usa uma chave comum, restrita a esse bucket, em dois segredos do ambiente `prova-b2`: `B2_PROVA_KEY_ID` e `B2_PROVA_APPLICATION_KEY`. Recusa a mestra pelo formato, antes da rede, e qualquer chave que alcance outro bucket ou a conta.
- **Permissões necessárias:** listBuckets, readBucketRetentions, listFiles, readFiles, writeFiles, deleteFiles, readFileRetentions, writeFileRetentions. **Visto no B2 real em 28/12:** a chave *Read and Write* do painel traz todas estas e também `writeBuckets` (só a configuração do próprio bucket; a documentação diz que chave restrita não a recebe, mas recebeu, e o B2 confirmou que ela só alcança este bucket) e `bypassGovernance`, que só alcança a trava GOVERNANCE. A prova usa COMPLIANCE e tenta apagar com essa permissão: tem de falhar. **Consequência para o definitivo:** o painel não cria chave de privilégio mínimo; ver a Parte 2.
- **Mão do proprietário, no painel do B2:** criar o bucket (privado, Object Lock ligado, sem retenção padrão), criar a chave, colar os dois segredos no GitHub e, no fim, apagar bucket e chave (uma chave restrita não pode apagar o bucket).
- **Etapas:** `preparar` (sem segredo) → `conferir` (só leitura) → `iniciar` → 24 h → `acompanhar` → `encerrar` → `confirmar`. Cada execução roda antes a mesma prova no simulador.
- **O que prova:** integridade, leitura, Object Lock (a chave que apaga um arquivo solto não apaga o travado), retenção de 24 h que não encurta nem enfraquece, restauração de um banco PostgreSQL fictício depois de um ataque e depois do vencimento, encerramento.
- **O que não prova:** as três chaves definitivas com permissões separadas, a limpeza automática por regra do bucket e o backup real do Supabase. `prova_b2.mjs`, de terminal, continua disponível e cobre os dois primeiros.

**Só é prova concluída** com `iniciar`, `acompanhar` depois do vencimento, `encerrar` e `confirmar` verdes. **Prova concluída não é backup ativado:** o definitivo é a Parte 2, com autorização própria.

**Parte 2 — definitivo, pelo celular e sem terminal (outra autorização)**
São **10 segredos em vez de 16** e nenhuma digitação de regra. Bucket `ileconectabackup2026`, na mesma conta (região us-east-005, já escrita nos workflows: endereço não é segredo).
1. B2: criar o bucket (privado, Object Lock ligado, **sem** retenção padrão, sem mexer em ciclo de vida).
2. B2: criar duas chaves restritas a ele: *Read and Write* (cópia) e *Read Only* (restauração).
3. GitHub: ambientes `backup` e `restauracao` (só `main`, você como aprovador) e o par de segredos `BACKUP_DEST_ACCESS_KEY_ID` e `BACKUP_DEST_SECRET_ACCESS_KEY` em cada um: a chave de cópia no primeiro, a de leitura no segundo.
4. Actions → *Conferir segredos do P2* → `balde`: confere bucket e chave e aplica as 7 regras de limpeza (`preparar_balde.mjs`). Bucket com regra de outra origem: para, sem alterar.
5. Demais segredos (`ROTEIRO_P2_P3_CELULAR.md`), e *Conferir* → `backup` e `restauracao`.

**O que se aceita ao usar a chave do painel**
| Com a chave da cópia roubada | Consegue? | Resposta |
|---|---|---|
| ler dados | não | tudo sai cifrado; a chave que abre não fica nesse ambiente |
| apagar a cópia diária (30 dias) ou os arquivos (19 a 30 dias) | **não**, nem o dono da conta | trava *compliance* |
| apagar cópias de hora em hora com mais de 2 dias, ou o que já venceu | sim | já seriam apagadas pela limpeza; a do dia fica |
| trocar as regras do bucket | sim | a cópia seguinte reprova antes de ler o banco |
| gravar lixo com trava longa | sim, como já conseguia com a chave mínima | limite de gasto da conta em zero; trocar a chave |
| criar chaves, apagar o bucket, alcançar outro bucket | não | recusado por código antes de copiar |

Em troca da chave mínima, o proprietário não digita a chave mestra em lugar nenhum. Provado por ataque em `supabase/verify/verify_backup_painel.mjs`.
**Bucket de evidências (`ileconectaevidencias2026`):** só a cópia de hora em hora precisa dele (vigia externa). A primeira cópia manual e a restauração de prova rodam sem ele e valem pelo log; a agendada, sem ele, reprova. Sem ele também não há segunda testemunha contra conjunto forjado: por isso não serve para o modo contínuo.
**Privilégio mínimo de verdade** (`criar_b2.mjs`, terminal) continua no repositório para quando houver computador; as chaves dele são aceitas sem mudar nada.

Troca anual: criar chave nova no painel, trocar os dois segredos e apagar a antiga; a cópia avisa 30 dias antes do vencimento.

Os nomes dos segredos do GitHub não mudaram. A vigia passa a precisar também de `EVIDENCIA_ENDPOINT`, `EVIDENCIA_ACCESS_KEY_ID` e `EVIDENCIA_SECRET_ACCESS_KEY` (chave 3 ou outra igual).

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

`prova_b2.mjs` responde os itens 1 a 4, 6 e 7. Os itens 5 e 8 só aparecem com o uso real.

## Riscos que permanecem
- Quem roubar a chave da cópia consegue **gravar** lixo, ocupar espaço e forjar a lista usada pela cópia incremental. Não consegue apagar nem alterar o que já está travado; o ensaio mensal confere cada arquivo.
- Quem tomar a **conta** B2 apaga o que não estiver travado e pode encerrar a conta. Exige segundo fator.
- Cada arquivo é lido inteiro na memória e enviado de uma vez: limite prático de poucos GB por arquivo.

## Provas
`tests/backup-b2.test.mjs`, `tests/conferir-segredos.test.mjs`, `supabase/verify/verify_b2_provisionamento.mjs` (criação da conta e prova), `verify_backup_painel.mjs` (chave do painel e ataque), `supabase/verify/verify_backup_b2.mjs` (integração e ataques, com o cliente S3 real), `verify_backup_horario.mjs` (dump real) e, no CI, cópia, ataque, restauração isolada e evidência na pilha real do Supabase.
Fontes: documentação da Backblaze sobre Object Lock, ciclo de vida, permissões de chaves, API S3 e API nativa v4, lida em 25/12/2026.
