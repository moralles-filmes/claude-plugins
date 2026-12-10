# CHANGELOG

## [1.9.0] — 2026-12-10

### Adicionado
- **`devops-ci`: prova do ambiente publicado no pipeline de deploy.** Depois do step da hospedagem (Vercel ou Cloudflare), o job roda `scripts/security/deploy-smoke.mjs` contra o domínio de produção e contra o endereço padrão da plataforma (`workers.dev`, `*.vercel.app`), que não pode servir o app. Saída 1 reprova o job. Projeto com código de servidor na hospedagem acrescenta `--protected` e `--dynamic`; com staging, a prova roda lá antes da aprovação de produção.
- O checklist final pede o `deploy-smoke` sem P0/P1 e, na Cloudflare, o `cloudflare-audit` com token só de leitura, separado do token de deploy.

## [1.8.0] — 2026-12-10

### Adicionado
- **Cloudflare como hospedagem, ao lado da Vercel.** O `arquiteto-chefe` registra a hospedagem do projeto (Vercel por padrão; Cloudflare Workers quando o usuário pedir ou o repositório já tiver `wrangler.*`) e chama o guard correspondente na Fase 8. O `devops-ci` ganhou a variante Cloudflare: `VITE_*` nas variáveis do build do CI, segredo de Worker por `wrangler secret put`, `wrangler.jsonc` e `_headers` vindos da skill `saas-shield-br:cloudflare-deploy-guard` (saas-shield-br 2.6.0), passos de deploy com o Wrangler do lockfile e o token só no step que usa, rollback com `wrangler rollback`, checklist e anti-padrões.
- `vite-react-arquitetura`: `.gitignore` com `.wrangler` e `.dev.vars*`.

### Alterado
- `devops-ci`: aviso de que `sourcemap: "hidden"` deixa os `.map` em `dist/`, e eles sobem com o deploy se ninguém apagar.

## [1.7.0] — 2026-10-24

### Adicionado
- **`devops-ci`: `auditoria.yml`**, a auditoria do saas-audit-br agendada (`/saas-audit-br:audit --ci`) pelo `claude-code-action`, com os plugins do marketplace e a assinatura do Claude (`CLAUDE_CODE_OAUTH_TOKEN`). Só leitura, compara com a execução anterior e reprova quando aparece P0 novo ou a auditoria fica incompleta.
- **`devops-ci`: job `sast` no `security.yml`** (Semgrep CE com versão fixa, só relatando no começo), com o caminho para reprovar só o que o PR introduz (`--error --baseline-commit`).

### Alterado
- **`devops-ci`: `ci.yml` serve também para projeto existente.** Sem `supabase/config.toml` ou sem testes em `supabase/tests/`, os passos de banco não rodam e o PR recebe aviso, em vez de quebrar ou passar calado. O mesmo arquivo agora está no kit do padrao-saas, e o `validate.mjs` confere os três workflows contra os blocos deste agente.

## [1.6.0] — 2026-10-24

### Corrigido (versões vulneráveis nos templates)
- **`vite-react-arquitetura`**: o `package.json` canônico tinha 2 critical, 2 high e 8 moderate (`npm audit`). Agora zod ^4.6.7, @hookform/resolvers ^5.9.2, react-router-dom ^7.18.4, vite ^8.3.5, @vitejs/plugin-react ^6.1.2, vitest ^5.0.5, postcss ^8.5.31, `engines.node >=22.12`: 0 critical/high. Ficam 3 moderate do Tailwind 3 em ferramenta de build, cuja correção é o Tailwind 4 (major, decisão; a config de tokens do `design-ux` muda). O bootstrap instala as versões do `package.json` (`npm install --ignore-scripts`) em vez de `npm i <pacote>` sem versão.
- Exemplos com API só do zod 3 (`invalid_type_error`, `z.record` de 1 argumento, `.passthrough()`) passaram para o zod 4 em `frontend-react`, `integrador-apis`, `backend-supabase` (import map `npm:zod@^4.6.7`) e `whatsapp-zapi-integracao`.
- React Router 6 → 7 nas descrições; Node 20 (fim de vida) → 22.12+.

### Adicionado
- **`devops-ci`**: `security.yml` (deps-audit + secret-scan --history no PR, na main e toda semana) e `dependabot.yml` (npm com cooldown de 7 dias + github-actions); actions fixadas por SHA; Node pelo `.nvmrc`; `npm ci --ignore-scripts`; segredo de deploy só no `env:` do step que usa (antes ficava no job inteiro, exposto aos install scripts); `vercel` e Supabase CLI com versão fixa; checklist e anti-padrões de cadeia de suprimentos.

## [1.5.1] — 2026-10-20

### Alterado
- **`arquiteto-chefe` encaminha mudança em várias camadas para `/padrao-saas:mudanca`** (padrao-saas 3.3.0). Antes, um pedido pontual que tocava banco, servidor e tela caía na tabela de palavras-chave e ia inteiro para um único subagent, sem plano nem estado. Agora o plano em fases e o `STATE.md` vêm da skill, e cada fase volta para o subagent da camada.

## [1.5.0] — 2026-10-08

### Alterado
- **Arquétipo E é o padrão de projeto novo em todo o plugin** (`/novo-saas`, `arquiteto-chefe`, `arquiteto-saas`, `db-schema-designer`). A–D só quando o `.claude/tenancy-profile.yml` de um projeto existente os declara. A spec ganhou a árvore módulo → submódulo → ação, papéis de sistema e tabelas da empresa x da filial.
- **Frontend no padrão de fronteira**: empresa ativa na URL (`/app/:empresa`, `useActiveCompany()`), adapter `src/features/<modulo>/api.ts` como único arquivo que fala com o Supabase, `.eq("company_id", …)` (e filial) em toda query de tela, query keys começando pelo `companyId`, cache descartado ao trocar de empresa e no logout, transições críticas por `supabase.rpc(...)`, `useCan()` a partir de `my_permissions` (só UX).
- **`backend-supabase`** focado na estrutura do caso de uso (ARCHITECTURE §5), domínio sem runtime em `supabase/functions/_shared/` e provisionamento de empresa por RPC. O template de Edge Function e o helper de tenant passam a vir só da skill `saas-shield-br:edge-function-guard`.
- **`db-schema-designer`** sem template SQL próprio: gera pela skill `saas-shield-br:supabase-migrator` e pelos `templates/sql/` do `padrao-saas`; mantém só as decisões do builder (catálogo, empresa x filial, FK composta, RPC, pgTAP).
- **`devops-ci`**: CI no PR sem segredo de produção (lockfile congelado, lint, typecheck, testes, build, `check-padrao`, `check-portabilidade`, `supabase db reset` + `supabase test db` no stack local); produção num GitHub Environment com aprovação manual, `needs:` do CI, `db push` sem `--include-all`. O `vercel.json` vem só do `saas-shield-br:vercel-deploy-guard`.
- **`qa-testes`**: pgTAP para empresa, filial, submódulo, ação e update direto; teste de frontend de que filtro e chave isolam o mesmo usuário em X e Y; Edge Function com empresa do header sem membership.

### Corrigido
- `tanstack-query-supabase` dizia que não era preciso filtrar `company_id` porque a RLS já filtra — com o mesmo usuário em duas empresas, a tela misturava as duas. Também tirava a empresa do `app_metadata` e fazia `invoices.update({ paid })` direto do hook.
- `backend-supabase` devolvia a mensagem da exceção em erro 500; agora só o código normalizado (`toHttp`). Saíram o trigger de signup que gravava a empresa no JWT e as storage policies com `get_current_company_id()`.
- `whatsapp-zapi-integracao`: tokens Z-API/Meta saíram das colunas da tabela para o Supabase Vault (a conexão guarda o id); envio reserva a mensagem antes de chamar o provedor, resultado ambíguo vira `unknown` e o corpo do provedor não volta ao cliente; webhook Z-API com segredo por conexão no path, inbox durável antes do 2xx e status sem regressão.
- `llm-multi-provider`: chave do Gemini saiu da query string para header; `api_usage.user_id` aponta para `public.app_users`; streaming do cliente movido para o `api.ts` com `x-company-id`.
- `integrador-apis`: `Deno.serve`, empresa pela membership e resposta sem o corpo do provedor.
- `frontend-react` listava `@supabase/auth-helpers-react` (descontinuado).
- README mostrava a versão 1.0.0.

## [1.4.0] — 2026-10-07

### Alterado
- **Padrão SaaS como norma.** O `arquiteto-chefe` pede `/padrao-saas:aplicar` antes da Fase 1 quando o repo não tem `docs/standards/`, cita o padrão relevante em cada delegação e, em projeto novo, propõe o arquétipo **E** (empresa → filial, usuário em várias empresas, permissões por módulo/submódulo/ação, módulos contratados). A spec passa a ter a árvore de módulos → submódulos → ações e os papéis de sistema.

### Corrigido
- **`integrador-apis`: retry só com erro transitório E repetição segura.** O princípio "toda chamada externa tem retry, 3 tentativas" repetia POST com efeito externo em 5xx mesmo quando o provedor não deduplica, o que pode cobrar ou enviar duas vezes. `withRetry` agora exige `{ safe }`: sem idempotência remota, uma tentativa e resultado ambíguo vira `UNKNOWN`. Só 408/429/502/503/504 e falha de transporte contam como transitórios. A chave de idempotência do exemplo é prefixada pelo tenant resolvido no servidor.
- **`llm-multi-provider`:** fallback entre providers só em geração sem ferramenta com efeito externo; cada provider da cadeia precisa estar no inventário LGPD. A Edge Function deixa de devolver a mensagem de erro do provider ao cliente (`llm_unavailable`, 502).

## [1.3.0] — 2026-09-18

### Corrigido
- **Convention-driven completo.** Só o `db-schema-designer` lia o `.claude/tenancy-profile.yml`; `arquiteto-chefe`, `arquiteto-saas`, `backend-supabase`, `qa-testes`, `/novo-saas` e as skills `whatsapp-zapi-integracao`/`llm-multi-provider` ainda hardcodavam `company_id`, `get_current_company_id()`, trigger `force_company_id` e "padrão MarginPro". Agora: o `arquiteto-saas` escolhe o arquétipo (A/B/C/D) na spec, o `arquiteto-chefe` exige o profile como entregável da Fase 2 e passa a tenancy no template de delegação, o `backend-supabase` resolve o tenant pelo profile (JWT no A, membership nos demais), e os exemplos com `company_id` estão marcados como ilustração do arquétipo A.
- **Template de Edge Function unificado** com o `edge-function-guard` do saas-shield-br: `Deno.serve` nativo + `jsr:@supabase/supabase-js@2` em `backend-supabase`, `llm-multi-provider` e `whatsapp-zapi-integracao` (saíram `std@0.224/http/server.ts` e `esm.sh`). Antes o gate auditava contra um template e o builder gerava outro.
- **`vercel.json` unificado** com o `vercel-deploy-guard` (fonte canônica): `devops-ci` referencia a skill e o job `migration-check` do CI aponta para o `schema-diff`.
- `llm-multi-provider`: o catálogo `MODELS` (gpt-4o/o3-mini/claude-4.6/gemini-2.0) estava desatualizado e sem aviso. Passa a ser explicitamente um formato de exemplo com IDs da família Claude 5, com instrução de conferir IDs/preços na skill `claude-api` (Anthropic) e nas páginas dos providers, data de conferência no arquivo e teste que falha após 90 dias.

## [1.2.1] e anteriores

Sem changelog. Ver histórico do git.
