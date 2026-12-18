# Protocolo de homologação e promoção (Development → Homologação → Produção)

Status: **preparado, não executado** (18/12/2026). Nada aqui cria projeto, altera plano ou configuração hospedada; cada passo marcado "(autorização)" espera decisão do proprietário.

## 1. Três ambientes, três bancos
| Ambiente | Site (Vercel) | Supabase | Dados | Quem escreve |
|---|---|---|---|---|
| Development | máquina local / `vite` | Postgres local isolado (`supabase/verify`) ou `supabase start` | sintéticos | desenvolvimento e testes automáticos |
| Homologação (Preview) | deploys de Preview | **projeto Supabase próprio, independente** (Free) | sintéticos | testes funcionais, ensaio de migrations, ensaio de funções |
| Produção | `ileconecta.com.br` | `filsjhnfrpnqukedlkhf` | reais | só o fluxo de promoção |
Defesa já ativa (PR #413): Preview/Development não falam com o banco de produção mesmo se a variável estiver errada. A camada 2 abaixo remove a causa.

## 2. Montagem da homologação (autorização)
1. Criar o projeto Supabase de homologação (Free; se o limite de projetos ou o plano impedir, parar e trazer a decisão).
2. Aplicar o conjunto completo de migrations do repositório, na ordem, por script único e registrado; conferir com `scripts/nivelamento/comparar.mjs banco` que o fingerprint da homologação == repositório (critério de pronto).
3. Segredos próprios (nunca copiar os de produção): provedores em modo teste, `app_secrets`/Vault, Stripe teste com endpoint de webhook próprio, e-mail com envio bloqueado ou destinatário fixo de teste, vídeo com chave de teste.
4. pg_cron: rotinas que chamam funções de borda ficam desligadas ou apontando para a homologação; conferir que nenhuma URL de produção aparece em `cron.job` da homologação.
5. Publicar as funções de borda na homologação a partir da main (workflow manual com projeto de destino da homologação).
6. Dados sintéticos: carga reproduzível (contas, casas, serviços, rituais, reservas), sem dado real nem copiado de produção.
7. Variáveis da Vercel **por alvo**: `production` mantém as atuais; `preview` e `development` recebem URL e chave publicável da homologação. Verificar listando só nomes, alvos e host (hosts diferentes).
8. Teste automático no CI: a build de Preview não pode conter o host de produção.

## 3. Fluxo de promoção (cada mudança de banco ou função)
1. PR com migration + verificação local + rollback + linha "apenas versionado" na matriz de `NIVELAMENTO_CONTINUO.md`.
2. Merge na main (site e função continuam como estão).
3. **Homologação:** aplicar a migration / publicar a função; rodar regressão (testes de banco locais equivalentes, smoke de interface em Preview, testes de segurança/adversariais da área); fingerprint == repositório.
4. **Pacote de promoção** ao proprietário: SHA, export de segurança conferido, estado anterior (hash de funções, versão de função, agenda), sequência exata, checagens posteriores, reversão, riscos.
5. **Autorização específica** → aplicar em produção em passos pequenos, conferindo cada um; rodar de novo só o fingerprint do objeto afetado.
6. Atualizar matriz, Roadmap e Matriz de Conclusão com a evidência.
Regra: nada é aplicado em produção que não tenha passado antes pela homologação, salvo correção de emergência registrada.

## 4. Critérios para abrir a homologação como "pronta"
Fingerprint idêntico; zero segredo de produção; zero cron apontando para produção; e-mail/pagamento só em teste; guarda de ambiente continua ativa; um ensaio completo do fluxo da seção 3 com uma migration real (a 0231, por exemplo) antes de qualquer lançamento.

## 5. Artefatos prontos no repositório (18/12/2026)
- `supabase/homologacao/seed_sintetico.sql`: 3 contas, 2 casas e 2 eventos sintéticos (e-mails `.invalid`), reexecutável; validado no Postgres local com as 232 migrations (rodado duas vezes, sem duplicar).
- `scripts/homologacao/guarda.mjs`: trava obrigatória de qualquer ferramenta de homologação: recusa o projeto de produção (em qualquer campo), exige que o host bata com o ref do projeto e uma confirmação exata `HOMOLOGACAO:<ref>`. Testada com alvos de produção, maiúsculas, host trocado e entradas vazias.
- `scripts/homologacao/manifesto.mjs`: manifesto das migrations (ordem única, hash de cada uma e do conjunto, hoje 0001–0233), sem rede; é a conferência do que a homologação deve receber.
- Comparação final: `scripts/nivelamento/comparar.mjs banco` (fingerprint da homologação == repositório até a última migration aplicada nela).
Nenhuma ferramenta conecta a projeto hospedado: o único acesso a banco é o Postgres local (127.0.0.1:5544, fixo no harness), e o fingerprint do hospedado entra por arquivo.
