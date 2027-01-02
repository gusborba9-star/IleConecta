# Ilê Conecta

Rede social e plataforma de atendimento das casas espirituais e de seus clientes: página da casa, comunidade, serviços, rituais, agenda, mensagens com assistente virtual, pagamentos, membros, equipe e divulgação.

No ar em [ileconecta.com.br](https://ileconecta.com.br).

## Por onde começar
| Para | Leia |
|---|---|
| Entender o produto | [`docs/BLUEPRINT_DEFINITIVO.md`](docs/BLUEPRINT_DEFINITIVO.md) |
| Entender o sistema e saber onde mexer | [`docs/governanca/MAPA_TECNICO.md`](docs/governanca/MAPA_TECNICO.md) |
| Ver o que falta para abrir | [`docs/governanca/LANCAMENTO.md`](docs/governanca/LANCAMENTO.md) |
| Ver o estado de cada camada | [`docs/governanca/PAINEL_LANCAMENTO.md`](docs/governanca/PAINEL_LANCAMENTO.md) |
| Preços e comissões (15% em rituais coletivos, 4% nas demais vendas) | [`docs/comercial/REGRAS_FINANCEIRAS.md`](docs/comercial/REGRAS_FINANCEIRAS.md) |
| Regras para quem executa | [`docs/governanca/REGRAS_DE_TRABALHO_DO_EXECUTOR.md`](docs/governanca/REGRAS_DE_TRABALHO_DO_EXECUTOR.md) |

## Tecnologia
- **Site:** Vite, React 18, TypeScript, Tailwind e React Router, na Vercel.
- **Banco, login e funções:** Supabase (PostgreSQL com RLS em todas as tabelas públicas; funções de borda em Deno).
- **Fornecedores:** Stripe (Connect para as vendas das casas; cobrança dos planos da plataforma), OpenRouter (assistente), Daily e LiveKit (vídeo), Backblaze B2 (cópias).

## Rodar localmente
```bash
npm ci
cp .env.example .env.local   # URL e chave PÚBLICA (anon) do Supabase
npm run dev                  # http://localhost:8080
```
Sem essas variáveis o app abre em **modo demonstração**: dados fictícios, só neste navegador. O Supabase de produção é recusado fora do site oficial.

## Conferir
| Comando | O que faz |
|---|---|
| `npm run build` | versão de produção em `dist/` |
| `npm run lint` e `npx tsc -b` | estilo e tipos |
| `npm test` | testes unitários |
| `npm run test:ui` | telas, com a API simulada |
| `npm run test:jornadas` | ponta a ponta, com login, API, banco e funções reais |
| `node scripts/local/rotina_completa.mjs` | banco, funções, financeiro e backup |
| `node scripts/carga/orcamento.mjs` | peso da entrada do app (limite do CI) |

Os testes de tela e as jornadas usam o Playwright, que não fica no `package.json`; a versão e os programas de apoio estão em `.github/workflows/ui-tests.yml`. Todo PR para a `main` roda tudo isso no GitHub.

## Publicar
- **Site:** cada integração na `main` publica sozinha; confira em `/version.json`.
- **Banco e funções:** nunca automático. Siga [`PLANO_PROMOCAO_UNICO_0231_0237.md`](docs/governanca/PLANO_PROMOCAO_UNICO_0231_0237.md), com autorização do proprietário. A migration `0233` é proibida.

Nunca coloque a chave `service_role` no site nem em variáveis `VITE_*`.
