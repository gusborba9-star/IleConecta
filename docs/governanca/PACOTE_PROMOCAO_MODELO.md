# Pacote de promoção — modelo (preencher ao fim de cada etapa validada)

Nada deste pacote é executado por mim no hospedado. Cada aplicação/publicação exige autorização específica do proprietário.

| Campo | Conteúdo |
|---|---|
| Etapa / linha do Roadmap | |
| SHA de origem (main) e PR | |
| Migrations envolvidas | arquivos, hash do manifesto (`node scripts/homologacao/manifesto.mjs`), rollbacks correspondentes |
| Funções de borda envolvidas | slug, arquivos alterados, versão atual no ar e hash |
| Fingerprint esperado | objetos que devem mudar (lista exata) e prova de que nada além muda (ensaio local) |
| Dependências e ordem | o que vem antes (migration → função → site) e compatibilidade com a versão do site no ar |
| Impactos | usuários, custo (IA, vídeo, e-mail), desempenho, janelas de bloqueio |
| Backup/export necessário | schema `public` e tabelas afetadas, conferido por mim após o seu export |
| Plano de execução | passos pequenos (≤ 3 por rodada), cada um com a conferência no banco |
| Smoke tests | consultas e chamadas somente leitura, resultado esperado |
| Reversão | script de rollback ensaiado, critério de decisão, tempo estimado |
| Evidência local | saída da rotina completa (`scripts/local/rotina_completa.mjs`) no SHA de origem |
| Matriz de nivelamento | linha do item em `NIVELAMENTO_CONTINUO.md`: "apenas versionado" antes, "sincronizado" depois |
| Autorização | pedido específico, listando exatamente o que será aplicado/publicado |
Primeiro pacote a preparar quando você pedir: 0231 + 0232 (ensaio local já feito; 0233 não será aplicada (substituída pela 0241, 23/12/2026)).
