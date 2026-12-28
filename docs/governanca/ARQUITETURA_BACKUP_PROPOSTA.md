# Arquitetura final do backup — proposta de 26/12/2026

**Condicionada à prova do B2** (`BACKUP_B2.md`, parte 1). Nada definitivo foi criado. Buckets, chaves, segredos e a primeira cópia real têm, cada um, autorização própria.

## Duas camadas, dois papéis
| | Backup nativo do Supabase Pro | Cópia externa no Backblaze B2 |
|---|---|---|
| Para que serve | desfazer um erro, rápido, no mesmo projeto | reconstruir tudo se o projeto ou a conta sumir |
| Banco | sim | sim |
| Fotos, músicas, documentos | **não** | **sim** |
| Frequência | 1 por dia | de hora em hora (vigia externa) |
| Guarda | 7 dias | 48 h de hora em hora; 1 por dia por 30 dias |
| Quem controla | Supabase, pela sua conta de lá | você, em outra empresa e com outra senha |
| Resiste a alguém com a conta do Supabase | não | sim |
| Resiste a alguém com a chave da cópia | — | sim, pela trava |
| Leitura do conteúdo pelo fornecedor | possível | não: cifrado antes de sair |
| Voltar | botão no painel | roteiro, meta de 60 min para os dados |

## Decisões
| Tema | Proposta |
|---|---|
| PostgreSQL | dump completo, mais o que o dump não leva (gatilhos do login, políticas dos arquivos, rotinas), selados num conjunto; sem selo, não conta |
| Arquivos | um a um, só o que mudou; cada arquivo vai com a sua soma |
| Cifra | `age`, com duas chaves públicas no GitHub: a **mestra** (só com você) e a do **ensaio** (só para a restauração de teste) |
| Buckets | `ileconectabackup2026` (com trava) e `ileconectaevidencias2026` (sem trava) |
| Trava | COMPLIANCE: 30 dias na primeira cópia do dia e nos arquivos; 2 dias nas demais. Nunca mais que 30 |
| Chaves do B2 | 3, uma por função, cada uma num bucket só, validade de 1 ano; **nenhuma apaga** |
| Conta excluída | sai do B2 sozinha em até 40 dias; freio contra sumiço em massa |
| Integridade | soma conferida na gravação e na restauração; a cada cópia, aviso de arquivo escondido, trocado ou com data futura |
| Restauração | ensaio mensal em ambiente isolado do GitHub, comparando tabela a tabela e arquivo a arquivo; relatório no bucket de evidências |
| Alarme | cópia com mais de 90 min, ensaio com mais de 35 dias, chave a 30 dias de vencer |

## Custo
Hoje, cerca de 80 MB: **zero**, dentro dos 10 GB gratuitos. Estimativa com 5 GB de arquivos e banco de 1 GB: cerca de 250 conjuntos do banco guardados ao mesmo tempo (os de hora em hora vivem 9 dias, contando os 7 até o bucket apagar), da ordem de 60 GB no total: **menos de US$ 1 por mês**. GitHub Actions é gratuito em repositório público. Supabase Pro: cerca de US$ 25.

## Se perder uma credencial
| Perdeu | Consequência | O que fazer |
|---|---|---|
| senha ou celular da conta B2 | cópias continuam, sem acesso ao painel | código de recuperação guardado em papel |
| chave mestra **do B2** | nenhuma perda | gerar outra; a antiga deixa de valer |
| chave da cópia, da restauração ou das evidências | a cópia para e avisa | `criar_b2.mjs chaves --gravar` |
| chave do ensaio | só o ensaio para | gerar outro par; vale das próximas cópias em diante |
| chave mestra **de cifra** | as cópias só abrem com a do ensaio, enquanto ela existir; sem as duas, **perdidas para sempre** | gerador da página, novo par, cópia nova no mesmo dia; por isso ela fica no gerenciador **e** em papel |
| `tax_id_key` | os CPF/CNPJ restaurados não abrem | guardar junto da mestra |
| conta do GitHub | cópia para; os dados continuam no B2 | restaurar de qualquer computador com a mestra e o roteiro |

**Uma pessoa de confiança** deve saber onde está o envelope de papel. Sem você, ninguém mais restaura a plataforma.
