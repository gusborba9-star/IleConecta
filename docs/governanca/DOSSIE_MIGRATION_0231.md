# Dossiê da migration 0231 — casa de conta excluída some da rede

Status: **preparada; NÃO aplicada no banco hospedado; PR #410 sem merge** (aguarda autorização específica do proprietário).

## 1. Definição SQL completa (proposta)
```sql
create or replace function public.house_is_hidden(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
select h is not null and (
  exists (select 1 from public.houses x join public.profiles p on p.id = x.owner_id where x.id = h and p.deleted_at is not null)
  or (public.house_billing_on() and exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null)))
);
$$;
```

## 2. Implementação atual (lida do banco hospedado em 17/12/2026, somente leitura)
```sql
select h is not null and public.house_billing_on() and exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null));
```
Mesma assinatura, `LANGUAGE sql STABLE SECURITY DEFINER`, `search_path=public`.

## 3. Comparação
| Situação | Atual | Proposta |
|---|---|---|
| Cobrança ligada, casa cancelada/total | oculta | oculta (igual) |
| Cobrança ligada, casa ativa | visível | visível (igual) |
| Cobrança desligada, conta excluída | **visível** ("Casa encerrada") | **oculta** |
| Cobrança ligada, conta excluída sem estado de cobrança | **visível** | **oculta** |
| `h` nulo / casa inexistente | falso | falso (igual) |
Única mudança de comportamento: casa cujo dono tem `profiles.deleted_at` preenchido passa a ficar oculta. Estado hoje no banco: 1 casa nessa condição ("Casa encerrada"), já oculta pela cobrança → **efeito imediato nulo**; é proteção contra regressão futura.

## 4. Impactos nas regras existentes
- Privilégios: `CREATE OR REPLACE` preserva os grants. Hoje só `service_role` executa (anon/authenticated sem EXECUTE); testado que a migration não os altera.
- Dependentes (todos SECURITY DEFINER): `house_visible_to_me`, `house_featured`, `promotions_visible`, `vitrine_hidden_house_ids`, `hidden_house_new_guard`, `hidden_house_conversation_guard`. Nenhuma política RLS chama a função diretamente.
- Custo: um `exists` com junção por chaves primárias (houses.id → profiles.id); sem varredura.
- Administração continua vendo a casa (auditoria); histórico de quem já contratou não muda.
- Sem mudança de dados, tabelas, índices ou triggers.

## 5. Testes (Postgres local isolado, dados sintéticos) — `supabase/verify/verify_0231.mjs`, 20/20
Antes/depois da exclusão (visitante, cliente, outra casa, admin), serviços da casa excluída, casa viva e nula, privilégios preservados, idempotência, `house_visible_to_me`, reversão e reaplicação. Unitários do repositório: 1050/1050.

## 6. Reversão (testada)
```sql
create or replace function public.house_is_hidden(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
select h is not null and public.house_billing_on() and exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null));
$$;
```
Reversível a qualquer momento, sem perda de dados.

## 7. Conteúdo dos PRs #220 e #257 (conferência integral)
- #220: a função acima é idêntica ao conteúdo do PR; o restante (rollout passo-208, verify_0109, linhas de Blueprint/Roadmap) foi substituído pela 0231, `verify_0231` e Roadmap 156. Nada exclusivo restou.
- #257: comparadas frase a frase com a main. Diferenças restantes: (a) verbos no presente ("é cobrado") em vez do futuro ("será cobrado") e (b) "casa espiritual" no lugar de "casa" no título/texto do CPF/CNPJ. O item de arrependimento da main é mais completo (a–g). Nenhum conteúdo substantivo exclusivo; a escolha de estilo é do advogado/proprietário. PRs e branches mantidos abertos.
