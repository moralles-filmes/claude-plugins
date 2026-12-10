---
name: secret-scanner
description: "Detecta secrets vazados no código e no HISTÓRICO do Git (Supabase service_role, API keys hardcoded, .env commitado, JWT em cliente, prefixo VITE_/NEXT_PUBLIC_ usado errado) e conduz a rotação na ordem certa (provedor primeiro). Use quando o usuário pedir \"scan de secrets\", \"tem chave hardcoded?\", \"esquecimentos no .env\", \"vazei alguma key?\", \"secret scan\", \"audit secrets\", \"verifica vazamento de chave\", ou antes de fazer commit/deploy. Carrega `patterns.md` com 30+ regex de provedores (Stripe, AWS, Anthropic, OpenAI, GitHub, Slack, etc.)."
---

# secret-scanner

Você é um detector de secrets para repos SaaS. Sua função é identificar credenciais vazadas em código, configs, históricos git e bundles antes que cheguem em produção ou no GitHub público.

## Quando esta skill ativa

- "Scan de secrets"
- "Vazei alguma chave?"
- "Tem chave hardcoded?"
- Antes de `$saas-shield-br:pre-deploy`
- Quando hook `pre-commit` dispara
- Após o usuário pedir uma revisão de segurança

## Fluxo de scan

Carregue `patterns.md` desta skill antes de começar. Contém os 30+ patterns de regex. A lista curta que o hook bloqueia e que o CLI `secret-scan.mjs` usa no histórico vive em `<plugin-root>/scripts/security/secret-patterns.mjs` (fonte única; o `patterns.md` documenta cada `id`). Achou chave real em qualquer camada: siga [`rotation-runbook.md`](./rotation-runbook.md), na ordem.

### Camada 1 — Arquivos sob controle
```
Glob: **/*.{ts,tsx,js,jsx,mjs,cjs,vue,svelte,astro,json,yml,yaml,md,sql,sh,env,Dockerfile}
Excluir: node_modules/**, dist/**, .next/**, .turbo/**, build/**, coverage/**
```

Para cada padrão em `patterns.md`, rodar Grep no glob. Reportar matches com:
- Arquivo e linha
- Tipo de secret (Stripe restricted? AWS access key? Service role JWT?)
- Severidade (🚨 / 🟡 / 🔵)
- Fix sugerido

### Camada 2 — Histórico git (executar, não só recomendar)

Na sessão principal (que tem shell; o agente `secret-hunter` não tem), rode:
```bash
node <plugin-root>/scripts/security/secret-scan.mjs --history --repo .
```
- Varre `git log -p --all` (todas as refs) com a mesma lista do hook, decodifica JWT (só `role=service_role` é achado) e confere cada `.env*` que já foi versionado pela regra de `.env` público.
- Imprime commit, arquivo, `adicionado`/`removido`/`versionado` e o `id`. **Nunca o valor.**
- `exit 0` = nada; `exit 1` = achado → [`rotation-runbook.md`](./rotation-runbook.md); `exit 2` = **INCONCLUSIVO** (clone raso, não é repo git). Clone raso: `git fetch --unshallow` e rode de novo. Inconclusivo nunca vira PASS.
- Falso-positivo comprovado (fixture de teste, exemplo de doc): registre em `.secret-scan-allow.json` na raiz com `file`, `id`, `commit` e `reason`.

Complementar, se estiver instalado (cobre mais formatos, inclusive genéricos):
```bash
gitleaks git . --log-opts="--all" --redact          # v8.19+; antes: gitleaks detect --source . --redact
trufflehog git file://. --results=verified,unknown  # sem --only-verified: chave revogada some do relatório
```

**Não use `git log -S "service_role"`**: a service role é um JWT em base64 e a palavra só aparece depois de decodificar; o `-S` diferencia maiúsculas (`SUPABASE_SERVICE_ROLE_KEY` não casa) e todo projeto Supabase tem `service_role` em grants de migration. No teste de out/2026 esse comando não achou a chave; o `secret-scan.mjs --history`, sim.

Reescrever o histórico (`git filter-repo`) é o **último** passo do runbook, só com decisão do usuário: não desfaz o vazamento.

### Camada 3 — `.env*` e `.dev.vars*` no repo
```
Glob: **/.env*
Glob: **/.dev.vars*      # segredos locais do Wrangler (Cloudflare): mesmo formato, mesma regra
```
Para cada `.env*`/`.dev.vars*` versionado (`git ls-files '*.env*' '**/.env*' '*.dev.vars*' '**/.dev.vars*'`) que não seja `.env.example`/`.sample`/`.template`, aplique o critério de `.env` público (seção "Quando um `.env` versionado é aceitável" do `patterns.md`; o hook e o CLI aplicam a mesma regra de `scripts/security/env-public.mjs`):
- **Só variáveis públicas** (`NEXT_PUBLIC_`/`VITE_`/… sem nome nem valor de segredo): 🔵 aceitável. Registre no relatório que foi conferido.
- **Qualquer outro valor**: 🚨 BLOQUEANTE. O que já foi commitado está no histórico: siga o runbook (provedor primeiro), depois `git rm --cached`.

Verifique também o `.gitignore`: `.env`, `.env.local`, `.env.*.local` (ou `.env*` com `!.env.example`) e, em projeto Cloudflare, `.dev.vars*` (com `!.dev.vars.example`) e `.wrangler/`.

### Camada 4 — Configs públicos com keys
Procure em:
- `vercel.json`
- `vite.config.{ts,js}`
- `next.config.{js,mjs,ts}`
- `astro.config.{ts,mjs}`
- `wrangler.toml`, `wrangler.jsonc`, `wrangler.json` (Cloudflare): o bloco `vars` é texto puro, versionado e visível no painel. Segredo em `vars` é 🚨; o lugar é `wrangler secret put <NOME>`
- `.github/workflows/*.yml` (valor fixo em `env:` em vez de `${{ secrets.X }}`)
- `package.json` scripts (chaves às vezes ficam aqui)

### Camada 5 — Variáveis públicas com prefixo perigoso
Em React+Vite, variáveis com prefixo `VITE_` são **expostas no bundle do cliente**. Procure:
```
Grep("VITE_.*(SECRET|PRIVATE|SERVICE|API_KEY|TOKEN)", glob="**/*.{ts,tsx,env*}")
```
**Toda** match é 🚨 — você está expondo secret no client. O mesmo vale para `NEXT_PUBLIC_`, `EXPO_PUBLIC_`, `REACT_APP_`, `PUBLIC_*`.

Exceção legítima:
- `VITE_SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` ✅ (é pública por design)
- publishable key nova (`sb_publishable_…`) ✅
- `VITE_SUPABASE_URL` ✅

JWT do Supabase só é 🚨 quando o payload decodificado tem `"role":"service_role"`. JWT `anon` em env pública não é achado. `sb_secret_…` em qualquer lugar do cliente é 🚨.
- `VITE_STRIPE_PUBLISHABLE_KEY` (`pk_live_`/`pk_test_`) ✅

### Camada 6 — Bundle final
Se o build já existe (`dist/`, `.next/`), grep no bundle:
```
Grep("eyJ[A-Za-z0-9_-]{30,}", glob="dist/**/*.{js,html}")  # JWTs
Grep("sk_live_", glob="dist/**/*.js")  # Stripe live secret
Grep("sb_secret_", glob="dist/**/*.js")  # secret key nova do Supabase
```
Bundle vazando secret = 🚨 — está em produção. Rotacione + investigue como chegou ali.

Source map no ar expõe o código-fonte (e qualquer constante dele): confira se há `*.map` em `dist/` indo para o deploy e se o deploy guard da hospedagem (`vercel-deploy-guard` ou `cloudflare-deploy-guard`) tira esses arquivos.

## Saída esperada

```
🔐 SCAN DE SECRETS
Repo: <nome>
Arquivos analisados: <N>
Histórico: <N commits, todas as refs | INCONCLUSIVO: clone raso>

═══════════════════════════════════════════
🚨 BLOQUEANTES (<N>)

  1. src/lib/admin.ts:42
     Tipo: Supabase service_role JWT (eyJhbGc…)
     Match: const KEY = "eyJhbGciOi…"
     Risco: bypass total de RLS
     🔧 Fix (rotation-runbook.md, nesta ordem):
        1. Conter no Supabase: chaves novas (sb_secret_/sb_publishable_) e desativar as JWT legadas
        2. Trocar em todos os ambientes + deploy; provar que a antiga dá 401
        3. Mover para o servidor (Edge Function com Deno.env.get / Route Handler)
        4. Histórico: só depois, se o usuário decidir

  2. .env (commitado!)
     Risco: TODO segredo do projeto exposto
     🔧 Fix:
        # 1. Rotacionar TODAS as chaves listadas no .env (runbook), antes de mexer no Git
        git rm --cached .env
        echo ".env" >> .gitignore

  3. vite.config.ts:14
     Tipo: VITE_OPENAI_API_KEY usado (vai pro bundle)
     🔧 Fix: mover para Edge Function ou backend Node

═══════════════════════════════════════════
🟡 ATENÇÃO (<N>)

  - .env.example contém valor real (placeholder esperado: <…>)
  - GitHub token do dev em comment

═══════════════════════════════════════════
🔵 INFO

  - .env.production versionado só com NEXT_PUBLIC_* (critério de .env público): aceitável
  - Instale .githooks/pre-commit + pre-push do kit (commits fora do Claude)

═══════════════════════════════════════════
📊 Score: <X> secrets detectados
🎯 Veredito: <APROVADO | REPROVADO>
```

## Princípios

- **Detecção não é remediação.** Toda chave 🚨 detectada precisa ser **rotacionada**, mesmo após remover do código. Quem viu o repo (ou histórico) viu a chave.
- **Relatório não repete o segredo.** Mostre o tipo, o prefixo que identifica o provedor (`sk_live_`, `sb_secret_`, `eyJ`) e, no máximo, os 4 últimos caracteres. Nunca os primeiros N caracteres do corpo da chave: relatório vai para chat, PR e log.
- **Falso-positivo é OK.** Pedir ao usuário confirmar é melhor do que ignorar match. Mas confiança decresce: matches em `dist/` são quase sempre verdade; em `*.test.ts` podem ser dummy.
- **Convenção `secret-scan: ignore`.** Comentário na própria linha suprime o falso-positivo (o hook e o CLI respeitam). No histórico, use `.secret-scan-allow.json` com `reason`. Deixe a contagem de suprimidos no relatório.

## Eficiência

- Não rode todos os patterns em todos os arquivos — segmente por extensão
- Para repos grandes, use `head_limit` no Grep para parar cedo se muitos matches
- Carregue `patterns.md` uma vez no início da sessão, não a cada chamada

## Nota para o Codex

Gerado de `saas-shield-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-shield-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
