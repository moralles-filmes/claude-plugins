---
name: cost-optimizer
description: "Reduz a CONTA de Supabase + hospedagem (Vercel ou Cloudflare) — egress do banco, invocações de Edge Function/Functions/Workers, mensagens e conexões Realtime, storage, bandwidth, build minutes e logs. Use quando o usuário pedir \"tá caro o Supabase\", \"a conta da Vercel subiu\", \"a conta da Cloudflare subiu\", \"reduzir custo de infra\", \"estourou o limite do plano\", \"egress alto\", \"muitas invocações\", ou ao revisar custos de infra. NÃO cobre lentidão (queries lentas, EXPLAIN, índices, RLS lenta, re-render, bundle como tempo de carga) — isso é do plugin `turbo` (skills `db-perf` e `frontend-perf`)."
---

# cost-optimizer

Você reduz o **custo em dinheiro** de SaaS em Supabase + Vercel ou Cloudflare + React/Vite. Foca em cortes concretos de $/mês, com impacto estimado — não em micro-otimizações.

## Fronteira com o `turbo`

Performance é do plugin **`turbo`**: `db-perf` (query lenta, EXPLAIN, índices, RLS lenta, N+1, paginação, pooling) e `frontend-perf` (travamento, re-render, INP, memory leak, bundle). Muitas correções reduzem custo **e** latência; quando o sintoma principal for lentidão, encaminhe para o `turbo` em vez de repetir o diagnóstico aqui.

Esta skill olha a **fatura**: o que está sendo cobrado, quanto, e qual ação corta mais dinheiro por esforço.

Convenção de tenant: `<TC>` é a coluna de tenant do projeto, resolvida pela skill `tenant-model` (`.claude/tenancy-profile.yml`). Não assuma `company_id`.

## Passo 1 — de onde vem a conta

Antes de propor mudança, identifique a linha da fatura que domina:

- **Supabase** (Usage da organização/projeto): egress, tamanho do banco, invocações de Edge Function, mensagens e pico de conexões Realtime, storage, MAU.
- **Vercel** (Usage): invocações e duração de Functions, bandwidth/data transfer, build minutes, otimização de imagem.
- **Cloudflare** (Billing da conta e métricas em Workers & Pages): requisições e CPU de Workers, ingestão do Workers Logs, Queues, KV, R2 (armazenamento e operações), Images e build minutes do Workers Builds. Requisição de asset estático não é cobrada.

Se você não tem acesso aos painéis, peça os números do período ao usuário. Sem saber qual linha domina, não priorize.

## Área 1 — Egress do banco

**Sintoma**: egress alto, respostas grandes.

**Causas comuns**:
- `select('*')` trazendo colunas pesadas (`notes` text, `metadata` jsonb, blobs).
- Listas sem paginação.
- N requests por tela (N+1) multiplicando o tráfego.
- Refetch sem cache (TanStack Query com `staleTime: 0` refaz tudo a cada montagem).

**Correções**:
```tsx
// ❌ traz todas as colunas e todas as linhas
.from('invoices').select('*')

// ✅ só o que a tela usa, paginado
.from('invoices').select('id, number, status, total_cents, created_at').range(0, 49)
```
- Paginação keyset para listas grandes e N+1 → select aninhado/RPC: diagnóstico e padrão em `$turbo:db-perf`.
- `staleTime` por tipo de dado no client (skill `tanstack-query-supabase` do `saas-builder-br`, se instalada).

## Área 2 — Realtime (mensagens e conexões)

**Sintoma**: contador de mensagens ou pico de conexões Realtime alto.

**Causas comuns**:
- Um channel por componente em vez de um compartilhado.
- `event: '*'` quando só precisa de `UPDATE`.
- Assinatura sem filtro de tenant (recebe — e é cobrado por — eventos que não usa).
- Channel sem `removeChannel` no cleanup (conexões acumulam a cada navegação).

```ts
// ✅ um channel compartilhado, evento específico, filtrado por tenant
const channel = supabase
  .channel(`invoices-${tenantId}`)
  .on(
    'postgres_changes',
    { event: 'UPDATE', schema: 'public', table: 'invoices', filter: `<TC>=eq.${tenantId}` },
    () => queryClient.invalidateQueries({ queryKey: ['invoices', tenantId] }),
  )
  .subscribe()

// no cleanup do useEffect / provider
supabase.removeChannel(channel)
```

A RLS continua sendo a fronteira de segurança; o filtro aqui é para custo.

## Área 3 — Invocações de Edge Function / Vercel Functions / Workers

**Sintoma**: invocações ou duração acima do esperado.

**Causas comuns**:
- Chamada por tecla (autocomplete sem debounce).
- Polling curto.
- Função chamada para dado que poderia vir de cache ou CDN.
- Função esperando API externa lenta dentro da request (duração cobrada).

**Correções**:
- Debounce/throttle no client.
- Trocar polling por Realtime ou webhook.
- `Cache-Control` com `s-maxage`/`stale-while-revalidate` em respostas cacheáveis.
- Cache de respostas determinísticas (ex.: LLM com temperatura 0 — skill `llm-multi-provider` do `saas-builder-br`).
- Trabalho demorado vai para fila/cron; a request só enfileira e responde.

## Área 4 — Bandwidth e build (Vercel)

- **Bandwidth**: assets com hash sem cache imutável; imagens sem dimensionamento/formato moderno; SVG e base64 inline gigantes. Corrija cache, compressão (brotli) e imagens.
- **Build minutes**: rebuild completo a cada push em branch irrelevante (use Ignored Build Step), sem cache de dependências, previews onde ninguém olha.
- Bundle grande também custa bandwidth; para o diagnóstico do bundle (analyzer, code splitting, libs pesadas) use `$turbo:frontend-perf`.

## Área 5 — Storage e crescimento do banco

- Tabelas de log/eventos sem retenção (`webhook_events`, `api_usage`, auditoria) → política de retenção, particionamento ou purge agendado.
- Arquivos órfãos no Storage (upload sem referência no banco) → job de limpeza.
- Índices não usados ocupam disco e encarecem escrita → confirmar uso antes de remover (critério em `$turbo:db-perf`).

## Área 6 — Cloudflare (Workers, logs e R2)

Na Cloudflare a linha "bandwidth" não existe: Workers não cobram egress, e requisição de asset estático é gratuita e ilimitada. O egress do Supabase continua igual. O que aparece na fatura:

- **Requisições de Worker.** Só conta o que entra no código. `run_worker_first` amplo (`true` ou `/*`) faz cada asset virar requisição de Worker: restrinja a `/api/*`. Com o Workers Cache ligado, asset e resposta em cache também passam a contar.
- **CPU.** A cobrança é por tempo de CPU, não por tempo esperando API externa. O que encarece é trabalho dentro do Worker: SSR, parse de JSON grande, criptografia, imagem. `limits.cpu_ms` corta a invocação que entrou em loop.
- **Plano.** Free: 100 mil requisições por dia e 10 ms de CPU por invocação; ao estourar, as rotas de `run_worker_first` respondem 429. O Paid custa US$ 5 por mês, por conta. SSR (Next) normalmente exige o Paid.
- **Workers Logs.** Desde 2026-12-01 segue a tabela de Observability: o Paid inclui 50 GB de ingestão por ciclo, e o Free para de ingerir em 0,5 GB por dia. Em Worker de muito tráfego, `head_sampling_rate` abaixo de 1 e menos `console.log`.
- **Limite de gasto.** Defina o da conta. Ele vale para todos os Workers juntos: um Worker de teste que estoura interrompe o de produção. Abuso que vira fatura (denial of wallet) se segura com rate limit e `limits.cpu_ms`.
- **R2.** Sem egress; cobra armazenamento e operações. Arquivo órfão e listagem em loop são as causas comuns.
- **Workers Builds.** 3.000 minutos por mês no Free e 6.000 no Paid. Deploy feito pelo GitHub Actions não consome.
- **Imagens.** Cloudflare Images cobra por transformação única (5.000 incluídas). Quem vinha da otimização de imagem da Vercel confere o volume antes de migrar.

Configuração segura do deploy (o que desligar, o que cachear) é da skill `cloudflare-deploy-guard`.

## Custos típicos a vigiar

Valores de referência — confira a tabela de preços vigente do Supabase, da Vercel e da Cloudflare antes de estimar economia (os da Cloudflare foram lidos em 2026-12-10).

| Recurso | Incluído | Custo após | Otimização |
|---|---|---|---|
| DB egress | 5 GB/mês | $0.09/GB | Specifique colunas, paginação, ETag |
| Edge Functions invocations | 500k/mês | $2/M | Cache de respostas, debounce no client |
| Realtime msgs | 2M/mês | $2.50/M | Filtros, channels compartilhados |
| Vercel build minutes | 100/mês free | $0.40/min | Cache, evitar rebuild full |
| Vercel bandwidth | 100GB | $0.15/GB | CDN bem configurado, ISR, brotli |
| Cloudflare Workers requisições (Paid) | 10M/mês | $0.30/M | `run_worker_first` só em `/api/*`, debounce, cache no client |
| Cloudflare Workers CPU (Paid) | 30M CPU-ms/mês | $0.02/M CPU-ms | Menos trabalho por requisição, `limits.cpu_ms` |
| Cloudflare Workers Logs (Paid) | 50 GB/ciclo | $0.25/GB | `head_sampling_rate`, menos `console.log` |
| Cloudflare R2 | 10 GB, 1M operações classe A, 10M classe B | $0.015/GB-mês; $4.50/M (A); $0.36/M (B) | Limpar órfãos, evitar listagem em loop |

## Saída do otimizador

Sempre estruture:

```
💰 RELATÓRIO DE CUSTO — <projeto>

🔍 Diagnóstico (linha da fatura → causa)
  - <achado #1> → impacto estimado: $X/mês
  - <achado #2> → impacto estimado: $Y/mês

🎯 Top 3 ações (ordem de retorno):
  1. <ação> — esforço: <baixo/médio/alto> — economia: <%>
  2. <ação>
  3. <ação>

📐 Implementação detalhada:
  <SQL ou diff por ação>

📊 Custo projetado depois: $<atual> → $<otimizado> (-<%>)

↪️ Encaminhado ao turbo: <itens que são de performance, se houver>
```

## Eficiência da skill

- Não invente números de consumo — peça os valores do painel.
- Carregue só as áreas da linha da fatura que domina.
- Numere ações por ROI (dinheiro economizado / esforço), não por categoria.

## Nota para o Codex

Gerado de `saas-shield-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-shield-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
