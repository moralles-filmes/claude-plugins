---
name: pre-deploy
description: "Checklist completo antes de fazer deploy — orquestra dependências/runtime + secrets (inclusive histórico git) + isolamento + identidade + segurança da aplicação + integrações + schema-diff + rls + guard da hospedagem (Vercel ou Cloudflare) + edge functions + prontidão de release. Use quando o usuário pedir (equivale ao comando /pre-deploy do Claude Code)."
---
`<argumentos>` = o que o usuário pediu junto com a skill — formato `[opcional: 'staging' ou 'production' — default production]`.

Rode checklist completo de pré-deploy.

## Antes de tudo — resolva o profile

Carregue a skill `tenant-model` e leia `.claude/tenancy-profile.yml` (ou detecte). Passe o profile resolvido para cada agente/skill abaixo. **Não assuma `company_id`.**

## Como proceder

Execute **em ordem**, parando no primeiro bloqueante crítico (falha rápida):

### Etapa 0 — Dependências e runtime
Invoque a skill `dependency-audit` (ela executa `<plugin-root>/scripts/security/deps-audit.mjs`: lockfiles, audit prod × dev, watchlist de out/2026, Node em fim de vida).
- P0/P1 de produção sem exceção válida → **bloqueie** e liste a correção de cada um (patch → overrides → CDN oficial).
- Correção que exige major → bloqueante em production até o usuário decidir (plano de migração da skill); não migre por conta.
- INCONCLUSIVO (sem rede, sem lockfile, gerenciador ausente) → bloqueante em production; atenção em staging.

### Etapa 1 — Secrets
Rode o histórico **e** o estático:
1. `node <plugin-root>/scripts/security/secret-scan.mjs --history --repo .` (na sessão principal; o agente não tem shell). Clone raso dá INCONCLUSIVO: `git fetch --unshallow` e repita.
2. Dispare o agente `secret-hunter` (Agent tool) para código, `.env*`, `.dev.vars*`, config da hospedagem e bundle.
Se houver crítico (P0) em qualquer um:
- **PARE** — siga `skills/secret-scanner/rotation-runbook.md` (provedor primeiro) antes de qualquer outra coisa. Não prossiga até `PASS`.

### Etapa 2 — Isolamento multi-tenant
Dispare o agente `tenant-isolation-auditor` (Agent tool). Se P0/P1 → bloqueie o deploy e liste fixes priorizados com cenário de exploração.

### Etapa 3 — Identidade & acesso
Dispare o agente `identity-access-auditor` (Agent tool): memberships, RBAC, convites, troca de tenant, super admin, anti-lockout, rota de admin conferida no servidor e objeto de outro usuário por troca de ID (IDOR). Escalonamento de privilégio = bloqueante.

### Etapa 4 — Segurança da aplicação
Dispare o agente `app-security-auditor` (Agent tool): XSS e saída não escapada, injection, códigos de verificação (OTP, recuperação de senha) e valores que só o servidor define (preço, total, desconto, status). Diga no prompt se a release toca checkout, login por código ou conteúdo rico. SQL injection, código de verificação exposto ou sem limite de tentativas, ou valor cobrado vindo do cliente = bloqueante.

### Etapa 5 — Integrações (se houver webhook/fila/API externa)
Dispare o agente `integration-reliability-auditor` (Agent tool): assinatura de webhook, idempotência, dedup, claim de fila, retry. Webhook sem assinatura ou que lê o tenant do conteúdo (em vez da conexão vinculada à conta externa) = bloqueante.

### Etapa 6 — Schema diff
Invoque a skill `schema-diff`. Tabela no remoto sem migration local → bloqueio; policies divergentes → confirme a fonte da verdade.

### Etapa 7 — RLS nas migrations recentes
Invoque a skill `rls-reviewer` (parametrizada) nas migrations dos últimos 30 dias. Sumarize.

### Etapa 8 — Guard da hospedagem
Descubra onde o frontend e o servidor rodam e invoque a skill correspondente:
- `vercel.json` ou `.vercel/` → `vercel-deploy-guard`;
- `wrangler.jsonc`, `wrangler.json`, `wrangler.toml`, `open-next.config.ts`, `cloudflare.config.ts` ou `_headers` na pasta de assets → `cloudflare-deploy-guard`;
- os dois (migração em andamento) → rode os dois e registre qual atende produção hoje. A hospedagem antiga que continua no ar também é superfície: domínio, variáveis e tokens dela entram no relatório até serem desligados;
- nenhum → pergunte ao usuário onde o sistema roda. Sem resposta, INCONCLUSIVE (bloqueante em production).

Depois do guard, meça o que dá para medir (na sessão principal; precisam de shell e rede):
- **Ambiente publicado** (qualquer hospedagem): `node <plugin-root>/scripts/security/deploy-smoke.mjs --url <staging ou produção>`, com `--protected` nas rotas de servidor que exigem sessão, `--dynamic` numa rota respondida por código e `--alt-url` no endereço padrão da plataforma (`*.workers.dev`, `*.vercel.app`). Exit 1 é bloqueante. Sem ambiente publicado ainda → registre como NÃO VERIFICADO e rode depois do deploy de staging.
- **Conta Cloudflare**: `node <plugin-root>/scripts/security/cloudflare-audit.mjs --zone <zona> --config wrangler.jsonc`, com `CLOUDFLARE_AUDIT_TOKEN` (só leitura) já exportado pelo usuário. Sem o token → os itens de zona, Access e token ficam NÃO VERIFICADOS; não peça o token no chat.

### Etapa 9 — Edge functions (se houver)
Invoque a skill `edge-function-guard` em cada função em `supabase/functions/*`.

### Etapa 10 — Negócio, IA e dados (condicional)
Só quando a release toca o assunto **e** o plugin `saas-audit-br` está instalado. Dispare em paralelo (Agent tool), com o profile e o escopo da release:
- pagamento, pedido, preço, cupom ou assinatura → `business-process-auditor`;
- IA, MCP, agente ou tool → `ai-automation-auditor`;
- upload, storage, exclusão em massa ou migration destrutiva → `data-resilience-auditor`.

Assunto presente sem o plugin → registre a área como INCONCLUSIVE e recomende `$saas-audit-br:module <módulo>`. Release que não toca nenhum deles → N/A.

### Etapa 11 — Prontidão de release
Você mesmo confere, com evidência. O que não deu para verificar sai como NÃO VERIFICADO, nunca como aprovado:
1. **Achados anteriores.** Se existe `.saas-audit/FINDINGS.md`: nenhum P0/P1 `CONFIRMADO` ou `PENDENTE`; `MITIGADO` tem dono e prazo; P0/P1 `CORRIGIDO` tem teste de regressão.
2. **CI.** Os testes (isolamento entre empresas e regressão dos achados incluídos) passaram no commit que vai subir: `gh run list --commit <sha>` ou o status do PR. Sem CI ou sem resultado → bloqueante em production.
3. **Staging.** Se o projeto tem staging ou preview, a mudança e as migrations foram validadas lá, com dados fictícios.
4. **Rollback.** Está escrito como reverter o frontend (deploy anterior), as functions e o banco (migration reversa ou roll-forward), em `docs/runbooks/` ou no `AGENTS.md`. Ausente → atenção; bloqueante se a release tem migration destrutiva.
5. **Monitoramento.** Quem acompanha erros e logs nos 30 minutos seguintes, e onde.

## Saída final consolidada

```
🚀 PRE-DEPLOY — <staging|production>  | Arquétipo: <A–E>  | Hospedagem: <Vercel|Cloudflare|ambas|?>

0. 📦 Dependências/Node:   <PASS|FAIL|INCONCLUSIVE>
1. 🔐 Secrets (+histórico): <PASS|FAIL|INCONCLUSIVE>
2. 🛡️ Isolamento tenant:   <PASS|FAIL>
3. 👤 Identidade/acesso:   <PASS|FAIL>
4. 🧪 Segurança da app:    <PASS|FAIL|INCONCLUSIVE>
5. 🔌 Integrações:         <PASS|FAIL|N/A>
6. 🔄 Schema diff:         <PASS|FAIL>
7. 📋 RLS reviews:         <PASS|FAIL>
8. 🚀 Hospedagem:          <PASS|FAIL|INCONCLUSIVE>
9. ⚡ Edge functions:      <PASS|FAIL|N/A>
10. 💳 Negócio/IA/dados:   <PASS|FAIL|INCONCLUSIVE|N/A>
11. ✅ Prontidão:          <PASS|FAIL|NÃO VERIFICADO>

🎯 Veredito: DEPLOY APROVADO | BLOQUEADO POR <N> ITENS
🚨 Bloqueantes: <lista priorizada>
🟡 Atenções: <lista>

📋 Próximos passos:
  Se aprovado: tag de release → aplicar migrations no remoto (pipeline ou autorização explícita; `supabase db push --dry-run` antes) → deploy → smoke test → monitorar logs 30min
  Se bloqueado: resolver bloqueantes em ordem → re-rodar $saas-shield-br:pre-deploy
```

## Entrada do usuário

`<argumentos>` — `staging` ou `production`. Em staging, atenções podem ser toleradas; em production, atenções acima de 3 viram bloqueantes.

## Nota para o Codex

Gerado de `saas-shield-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-shield-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
