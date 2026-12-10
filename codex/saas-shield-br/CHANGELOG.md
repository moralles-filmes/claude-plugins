# CHANGELOG

## [2.7.0] — 2026-12-10

O que o `cloudflare-deploy-guard` deixava como "não verificado, confirme no painel" agora tem script que mede. Os dois scripts só leem: nenhum altera a conta nem o ambiente.

### Adicionado
- **`scripts/security/cloudflare-audit.mjs`**: auditoria da conta da Cloudflare pela API, só com GET. Lê o token de `CLOUDFLARE_AUDIT_TOKEN` (nunca de argumento; Global API Key é recusada) e confere a zona (ativa, não pausada), SSL/TLS (`off`, `flexible`, `full` sem validação), Always Use HTTPS, TLS mínimo, TLS 1.3, HSTS, modo de desenvolvimento, rate limit e regras `skip` do WAF, cache rule ampla e page rule `cache_everything`, DNS sem proxy, `workers.dev` e Preview URLs de cada Worker, Custom Domains declarados no `wrangler.jsonc`, secrets obrigatórios ausentes, variável que apaga secret de mesmo nome, staging sem Access e tokens da conta (sem validade, perto de vencer, que criam outros tokens, sem uso). Permissão que falta vira "não verificado" e a saída é INCONCLUSIVO (2), nunca PASS. Não imprime token, valor de secret, e-mail nem conteúdo de registro DNS. 30 testes com respostas simuladas da API.
- **`scripts/security/deploy-smoke.mjs`**: prova por HTTP do ambiente publicado, em qualquer hospedagem. Só GET, sem sessão e sem seguir redirect: headers de segurança no HTML e em resposta gerada por código (`--dynamic`), rota de servidor que exige sessão (`--protected`: 200 com conteúdo reprova, é a prova de que o middleware roda), source map público, arquivos sensíveis (`.env`, `.git/config`, `.dev.vars`, `wrangler.jsonc`), endereço alternativo servindo o app (`--alt-url` para `workers.dev` ou `*.vercel.app`), redirect de HTTP para HTTPS, CORS que reflete a origem e HTML ou resposta dinâmica em cache compartilhado. 20 testes, um deles contra um servidor local.
- **`cloudflare-deploy-guard`**: seção "Verificação automática" (os dois comandos, as permissões do token de auditoria, como ler a saída e os limites) e tabela de decisão do adaptador de Next.js (vinext × OpenNext), que só fecha com a prova em staging do middleware.

### Alterado
- **`cloudflare-deploy-guard`, os dois pontos que estavam em aberto.** A documentação da Cloudflare afirma que todo hostname `workers.dev` é avaliado numa zona gerenciada por ela e que regra criada na sua zona só vale na sua zona: WAF, rate limit e cache rules não alcançam `workers.dev`, Preview URLs nem Version URLs. Afirma também que subrequisição entre Workers da mesma zona não passa pelo WAF do hostname de destino. Sobre o modo SSL, a documentação descreve os dois trechos (visitante ↔ Cloudflare e Cloudflare ↔ origem) e diz que `Off` derruba o HTTPS; que `Flexible` seja inofensivo em hostname servido só por Worker continua sendo dedução, e o guard diz isso com todas as letras.
- **`cloudflare-deploy-guard`, Next.js**: o guia do OpenNext no site da Cloudflare lista "Node.js in Middleware" como não suportado, o que diverge do que o guard dizia. O texto agora registra a divergência e manda provar com o `deploy-smoke`.
- **`/pre-deploy` Etapa 8**: depois do guard, roda o `deploy-smoke` no ambiente publicado e, na Cloudflare, o `cloudflare-audit` quando o usuário já exportou o token. Sem ambiente ou sem token, o item fica como NÃO VERIFICADO.
- **`vercel-deploy-guard`**: seção "Prova no ambiente publicado" com o `deploy-smoke`.
- **`app-security-auditor`**: em projeto com o Padrão SaaS v3.3, os achados de código de verificação citam `SECURITY.md` §3.1.
- Rótulo da norma nos textos: Padrão SaaS v3.3.

### Limites
- Nenhum dos dois scripts rodou contra uma conta ou um deploy real nesta entrega: os testes usam o esquema OpenAPI público da Cloudflare, respostas simuladas e um servidor local. No primeiro uso, confira um item do relatório contra o painel.
- O `cloudflare-audit` não lê Pages, regras no nível da conta nem o conteúdo das políticas do Access. `wrangler.toml` não é lido (use `wrangler.jsonc` ou informe os Workers com `--worker`).

## [2.6.0] — 2026-12-10

Duas frentes: as lacunas do checklist "14 testes que um hacker faria no seu app" (XSS, SQL injection, OTP e adulteração de preço só existiam como linha da norma, sem auditor dono) e a cobertura de deploy na Cloudflare, ao lado da Vercel.

### Adicionado
- **Agente `app-security-auditor`** (read-only, contrato único): o que entra do cliente e o que sai para a tela. XSS e HTML não escapado (sinks, markdown com HTML bruto, URL `javascript:`, open redirect, HTML montado no servidor, `postMessage`); injection (SQL concatenado, `EXECUTE` com `||`/`format('%s')`, executor genérico de SQL por RPC, filtro PostgREST interpolado, comando, SSRF, entrada sem schema); códigos de verificação — OTP, recuperação de senha, magic link (CSPRNG, hash, expiração, limite de tentativas atômico, uso único, vínculo com quem pediu, limite de emissão, código fixo de teste, etapa pulável); e valores que só o servidor define (preço, total, desconto, quantidade, status, escrita direta do navegador em tabela de valor).
- **`/pre-deploy`**: Etapa 4 (segurança da aplicação, com o agente novo), Etapa 10 (negócio, IA e dados, pelos auditores do saas-audit-br quando a release toca pagamento, cupom, IA ou upload) e Etapa 11 (prontidão de release: achados anteriores fechados com teste de regressão, CI verde no commit, staging, rollback escrito e monitoramento).
- **Skill `cloudflare-deploy-guard`**: par do `vercel-deploy-guard` para Workers (static assets) e Pages, conferida na documentação da Cloudflare em 2026-12-10. São 40 itens, mais 8 quando há código de Worker: `vars` em texto puro × `wrangler secret`, variável que apaga o secret de mesmo nome, `secrets.required`, ambientes que não herdam nada; headers no `public/_headers` e no código (o `_headers` não vale para resposta de Worker); `.map` fora dos assets (`.assetsignore`); `workers_dev` e `preview_urls` desligados, Version URL pública rodando com secrets de produção; cache (assets imutáveis, Workers Cache sem `no-store`, chave de cache sem hostname); SSL/TLS, HSTS, WAF e rate limit da zona, que não cobre o `*.supabase.co`; token de conta com escopo mínimo; rollback. Fonte única do `wrangler.jsonc`, do `_headers` e do roteiro de migração Vercel → Cloudflare, inclusive desligar a Vercel depois.
- **`/pre-deploy` Etapa 8** detecta a hospedagem (`vercel.json` → `vercel-deploy-guard`; `wrangler.*`, `open-next.config.ts`, `cloudflare.config.ts` ou `_headers` → `cloudflare-deploy-guard`; os dois durante a migração).
- **Padrão `cloudflare-api-token`** na lista do hook (`cfat_`, `cfut_`, `cfk_`, `cfoat_`), com teste. Token antigo, sem prefixo, continua pego pelo nome da variável.
- **`.dev.vars*` segue a regra do `.env` versionado** (`scripts/security/env-public.mjs`): o hook de commit/push, o hook MCP e o `secret-scan.mjs` (inclusive `--history`) bloqueiam o arquivo de segredos locais do Wrangler pelo nome, com teste.

### Alterado
- **`identity-access-auditor`**: IDOR/BOLA entra no escalonamento de privilégio — todo ID recebido conferido contra o tenant e contra o dono/permissão do recurso, em Edge Function, route handler, Server Action e RPC, inclusive dentro da mesma empresa. UUID não é controle. Antes, o item só existia no checklist do `edge-function-guard`.
- **Máscara de segredo**: o `secret-hunter` mandava mostrar "os primeiros ~20 chars" (a chave inteira num access key ID da AWS). Agora: tipo, prefixo do provedor e no máximo os 4 últimos caracteres. A regra vale para todo auditor (`agent-result-contract`), junto com "parece seguro não é veredito".
- **`agent-result-contract`**: matriz de severidade com SQL arbitrário, tomada de conta e valor de pagamento adulterável (P0), IDOR e XSS armazenado (P1); categorias `xss`, `injection`, `verification-code` e `server-owned-value`.
- **`vercel-deploy-guard`**: os modelos de CSP deixaram de trazer `'unsafe-inline'` em `script-src` (o build do Vite não precisa; com ele a CSP não segura XSS). O modelo do Next continua report-only, marcado como etapa provisória até a CSP com nonce. Aviso novo: com `sourcemap: 'hidden'` os `.map` continuam em `dist/` e vão para o ar.
- **`secret-scanner` / `secret-hunter`**: `.dev.vars*`, `wrangler.toml`/`wrangler.jsonc` (`vars` é texto puro) e valor fixo em workflow do GitHub Actions entram na varredura.
- **`rotation-runbook`**: linhas para token e Global API Key da Cloudflare e para secret de Worker; a troca em todos os ambientes inclui `wrangler secret put` por ambiente; prova de que o token morreu (`/tokens/verify`).
- **`cost-optimizer`**: lê também a fatura da Cloudflare (requisições e CPU de Workers, Workers Logs, R2, Workers Builds).
- **`deps-audit.mjs`**: ignora `.wrangler/`, `.open-next/`, `.vinext/` e `.cloudflare/` (pastas geradas, com `package.json` sem lockfile).
- README e INSTALL: contagem de skills, agentes e comandos corrigida.

### Corrigido
- **`deps-audit.mjs` no Windows.** O id do achado saía com `\` (`sem-lockfile:tools\script`), então uma exceção registrada no Windows não casava no CI Linux; o caminho relativo agora sai sempre com `/`. Gerenciador ausente (`bun`, `pnpm`) passou a ser detectado pelo PATH antes da execução: pelo `cmd.exe` não havia ENOENT, e a mensagem saía no idioma do sistema. Os 2 testes que falhavam no Windows passam.

## [2.5.0] — 2026-10-24

Lacunas da auditoria de out/2026 (22 sistemas): dependências, histórico do git e runtime passam a ter processo executável, com critério de pronto.

### Adicionado
- **Skill `dependency-audit` + comando `/deps-audit` + `scripts/security/deps-audit.mjs`** (Node, sem dependências). Inventário de lockfiles (duplicado = P1), audit do npm/pnpm/bun rodado duas vezes para separar produção de desenvolvimento, ferramenta de build tratada como produção para cadeia de suprimentos, watchlist com as versões mínimas de out/2026 (Next 15.5.28/16.4.3, React 19.2.6 com RSC, sharp 0.35.5, postcss 8.5.31, zod 4.6.6, xlsx pelo CDN, jspdf 4.2.1, dompurify 3.4.17, react-router 7.18, tar 7.5.22, vitest 4.1.12, vite 6.4.5…), versão do Node contra o calendário de fim de vida e contra o `engines` das dependências, exceções com prazo (`docs/security/exceptions.json`). Correção que exige major sai marcada como **decisão do usuário**, com template de plano de migração. Sem rede, sem lockfile ou sem o gerenciador: INCONCLUSIVO (exit 2), nunca PASS. Faixas conferidas com `npm audit`, `pnpm audit` e `bun audit` reais.
- **`scripts/security/secret-scan.mjs`**: `--history` (todas as refs), `--range A..B`, `--outgoing` (commits que ainda não saíram) e `--staged`, com a mesma lista do hook; decodifica JWT, confere `.env*` que já foi versionado, nunca imprime o valor, respeita `.secret-scan-allow.json` (com motivo) e dá INCONCLUSIVO em clone raso.
- **`skills/secret-scanner/rotation-runbook.md`**: provedor primeiro (Supabase legado: chaves novas + desativar as JWT legadas, ou novo JWT secret), troca em todos os ambientes, prova de que a chave antiga dá 401, investigação do período, histórico só por último e por decisão do usuário.
- **Hook MCP** (`mcp-write-secret-scan.mjs`): `create_or_update_file`/`push_files` do GitHub passam pela mesma varredura (commit pela API não passava por `git commit` no Bash).
- **Critério de `.env` versionado aceitável** (`scripts/security/env-public.mjs`): só variáveis com prefixo público e sem nome/valor de segredo, a mesma regra do gate do ai-router-br, testada com os mesmos casos.

### Alterado
- Lista do hook movida para `scripts/security/secret-patterns.mjs` (fonte única, copiada para o kit do Padrão SaaS) e ampliada: Google/Gemini (`AIza`), DeepSeek, Meta/WhatsApp (`EAA`), URL de banco com senha, token npm e PAT do Supabase. Antes, 6 dos 8 tipos de chave dos sistemas passavam.
- **`pre-commit-secret-scan.mjs`** também varre o `git push` (commits locais fora de qualquer remoto: pega merge, cherry-pick e commit feito no terminal) e bloqueia `.env*` pelo nome quando não é só público.
- **`/secret-scan` executa o histórico** (antes só entregava comandos ao usuário). A Camada 2 do `secret-scanner` deixou de usar `git log -S "service_role"`: a chave é base64 e o comando não a encontrava (provado num repositório sintético). `trufflehog` sem `--only-verified` sozinho; `gitleaks git --log-opts="--all"`.
- **`/pre-deploy`**: nova Etapa 0 (dependências e runtime) e a Etapa 1 roda o histórico além do `secret-hunter`.
- **`edge-function-guard`**: template canônico em `npm:zod@^4.6.7` (zod 3 tem DoS, GHSA-mrhx-c7xc-m3w5) com a API do zod 4 (`z.uuid()`, `z.iso.date()`, `z.flattenError`).
- **`check-sql-antipattern.mjs`**: tautologias em policy (`1=1`, `true = true`, `not false`) bloqueiam como `using (true)`; schema declarativo (`supabase/schemas/`) também é analisado; aviso para SQL dinâmico (`execute 'create table…'`) e para `grant` direto a `anon`.
- INSTALL/README: Node LTS 22+; exemplos sem caminho local da máquina; ref de projeto de exemplo claramente fictício.

## [2.4.0] — 2026-10-08

Alinhamento com o Padrão SaaS v3.2 e hooks reescritos.

### Hooks
- **`pre-commit-secret-scan.mjs`**: detecta `git commit` em comando composto (`git add -A && git commit`, `git -C dir commit`, `cd x; git commit`, `bash -c "…"`, PowerShell `git add .; git commit`) sem pegar `git commit-tree` nem `git log --grep commit`. Varre o índice (`git cat-file --batch`), o que um `git add` anterior no mesmo comando vai adicionar e o working tree em `commit -a`/pathspec. Sem string de shell: `spawnSync` com array e listas `-z` (nome com espaço funciona).
- JWT do Supabase só bloqueia quando o payload decodificado tem `"role":"service_role"` e emissor do Supabase (antes, a anon key pública também casava). A chave demo do `supabase start` (`iss: supabase-demo`) é pública e passa. Nova detecção da secret key `sb_secret_…`; `sb_publishable_…` passa.
- Lista de padrões do hook em módulo único, `hooks/scripts/secret-patterns.mjs` (`id`, `name`, `regex`, `validate`). O `patterns.md` do `secret-scanner` documenta cada `id` e aponta o módulo: acabou a cópia sincronizada à mão.
- **`check-sql-antipattern.mjs`**: avalia o arquivo como vai ficar (Edit aplica `old_string → new_string` sobre o arquivo atual, respeitando `replace_all`; arquivo novo usa o texto novo), não só o trecho. Bloqueia só o que a mudança introduz; problema antigo vira aviso. Tabela em `public` sem RLS passa a bloquear; FORCE é conferido por tabela. `security definer` com `search_path` em qualquer ordem de cláusula (antes, `security definer language … set search_path` era falso-positivo e o `search_path` de uma função podia "cobrir" a seguinte). Comentários, strings e corpos `$$` não disparam regra. Os arquivos de referência do padrao-saas (`00_identidade_*`, `01_modelo_de_acesso`, `02_exemplo_modulo_financeiro`) passam.
- `hooks.json`: `command: "node"` + `args`, `timeout`, sem `description` por handler, secret scan também no `PowerShell`, com filtro `if` (`Bash(*git*)`/`PowerShell(*git*)`) para nem subir o processo fora de comando git.
- Avisos dos hooks saem como `additionalContext` (stdout em texto puro de PreToolUse/PostToolUse não chega ao Claude).
- Testes: `node --test saas-shield-br/tests/*.test.mjs` (sem dependências).

### Corrigido (instrução perigosa)
- `/new-migration`, `migration-validator` e `schema-diff` mandavam rodar `supabase db push` como passo "local" (e `db push --db-url … --yes` para validar). `db push` aplica no projeto **remoto** linkado. Agora o fluxo é local (`supabase migration new` → `supabase db reset` → `supabase test db` → `supabase db lint`/Advisors) e o remoto só depois do merge, pelo pipeline ou com autorização explícita, conferindo antes com `db push --dry-run`.

### Alterado
- **`supabase-migrator` é o gerador único de migration** dos plugins. `templates.md` reescrito no arquétipo E do Padrão SaaS v3.2: catálogo de permissões, tabela da empresa, tabela da filial, transição crítica por RPC, N:N, audit log, view — com `(select private.current_user_id())`, helpers `private.*`, `search_path = ''`, `to authenticated`, grants explícitos, FK composta e FORCE RLS com a nota de BYPASSRLS. A–D viram notas para projeto legado. Projeto com `docs/standards/` tem as normas dele prevalecendo. `/new-migration` só conduz a skill (saiu o segundo template).
- **`edge-function-guard`**: template canônico no arquétipo E — usuário validado com `auth.getUser()`/`getClaims()`, empresa ativa pelo header `x-company-id` confirmada por `public.my_permissions`, `can()` puro, service role só depois de tenant e permissão com filtro explícito, erro sem `e.message`, `Deno.env` só no `index.ts`. A regra "nunca receber a coluna de tenant" virou "o cliente indica; o servidor confirma a membership e ignora/sobrescreve o tenant do body". Webhook Stripe com `constructEventAsync` (Deno).
- **`vercel-deploy-guard`**: fonte única do `vercel.json` (o `devops-ci` do saas-builder-br referencia, sem cópia). Variante Next.js com CSP em report-only.
- `rls-reviewer`, `multi-tenant-auditor`, `tenant-model`: `search_path = ''` nos exemplos; grants explícitos e coluna de estado entram no checklist; "cliente nunca escolhe o tenant" virou "o cliente indica, o banco/servidor confirma"; empresa ativa de claim do JWT em projeto `active_source: url` é P1; `auth.uid()` direto em policy de projeto arquétipo E é achado de portabilidade P3 (não bloqueia).

## [2.3.0] — 2026-10-07

### Adicionado
- **Arquétipo E** no `tenant-model` (padrão do plugin `padrao-saas`): `company_id` + `location_id`, resolver por conjunto, permissões `<modulo>.<submodulo>.<acao>`, módulos contratados. Em greenfield sem profile, o E passa a ser a proposta padrão.
- `rls-reviewer`: FK entre tabelas do mesmo tenant precisa ser composta com a coluna de tenant (checagens de FK ignoram RLS). Nova violação 11.

### Alterado
- `search_path` de função `security definer`: o esperado é `= ''` com nomes qualificados. `= public` em projeto antigo deixa de passar calado e vira P2.

## [2.2.0] — 2026-09-18

### Removido (breaking para quem invocava por nome)
- `pt-br-translator` e `token-budget-analyst` saíram deste plugin: não têm nada a ver com segurança/custo de SaaS e inflavam a lista de skills. Vivem agora no plugin **`pt-br-utils`** (mesmo marketplace). Instale-o se usava alguma das duas.
- `saas-shield-br/.claude-plugin/marketplace.json` (sobra de quando o plugin era o próprio marketplace). O `claude plugin validate saas-shield-br` validava esse arquivo em vez do `plugin.json`.

### Corrigido
- **Convention-driven de fato**: `edge-function-guard`, `schema-diff`, `/new-migration` e o hook `check-sql-antipattern.mjs` ainda falavam em `company_id`/`force_company_id`/"padrão MarginPro". Agora usam `<TC>`/`R`/`WP` da skill `tenant-model`; o hook reconhece `company_id|unit_id|organization_id|org_id|tenant_id|account_id|workspace_id` e avisa sobre falta de FORCE RLS/`CREATE POLICY` em vez de exigir trigger `force_company_id` (que só existe no arquétipo A).
- Hook pré-commit: a regex de chave OpenAI (`sk-…`) batia também nas chaves Anthropic (`sk-ant-…`), duplicando o achado. Agora exclui `sk-ant-`.
- `vercel-deploy-guard`: a configuração modelo de `vercel.json` divergia da que o `devops-ci` (saas-builder-br) gera (bun × npm, rewrite `/(.*)` que engolia `/api` e `/assets`, sem CSP, `regions` fixo). Unificada; esta skill é a fonte canônica e o builder copia.
- `edge-function-guard`: template marcado como canônico (`Deno.serve` + `jsr:@supabase/supabase-js@2`); `backend-supabase`, `llm-multi-provider` e `whatsapp-zapi-integracao` do builder passaram a segui-lo.

### Alterado
- `multi-tenant-auditor` deixa de anunciar gatilhos de usuário ("audita esse SaaS", "vaza dados entre tenants?") que competiam com o agente `tenant-isolation-auditor`. É base de conhecimento pré-carregada via `skills:`; a descrição encaminha os pedidos ao agente/`/audit-tenant`.

## [2.1.1] — 2026-09-17

### Corrigido
- Frontmatter YAML inválido em `identity-access-auditor` e `multi-tenant-auditor` (`: ` sem aspas na descrição). O Claude Code descartava o frontmatter inteiro: o agente carregava sem descrição, com todas as ferramentas e sem as skills pré-carregadas.

## [2.1.0] — 2026-09-17

### Alterado
- **`cost-optimizer` passa a cuidar só da fatura** (egress, invocações, Realtime, storage, bandwidth, build minutes). Saíram os gatilhos e o diagnóstico de performance ("queries lentas", "otimização de performance", EXPLAIN, índices/RLS lenta, N+1), que duplicavam as skills `db-perf` e `frontend-perf` do plugin `turbo` (e não tinham o ajuste `(SELECT fn())` para RLS). A skill agora encaminha lentidão ao `turbo`.
- `cost-optimizer` deixa de assumir `company_id`: usa `<TC>` resolvido pela skill `tenant-model`, como o resto da v2.

## [2.0.0] — 2026-07-22

### Convention-driven (breaking)
- O plugin **não assume mais `company_id`**. Nova skill **`tenant-model`** (fonte única da verdade): spec do `.claude/tenancy-profile.yml`, detecção automática, invariantes universais e **4 arquétipos de tenant** (A `company_id`/JWT/force-trigger, B `unit_id`/membership, C `org+unit`/RBAC, D `unit_id`/set). Suporta Next.js App Router, Vite e monorepo — não só Vite.
- Nova skill **`agent-result-contract`**: contrato de saída único de todos os auditores (veredito PASS/PASS_WITH_WARNINGS/FAIL/INCONCLUSIVE, severidade P0–P3, regras de evidência, anti-desonestidade).
- `rls-reviewer`, `multi-tenant-auditor` e `supabase-migrator` **parametrizados** pelo profile (coluna de tenant, resolver, `write_path`). O checklist não penaliza mais a ausência de `force_company_id` fora do arquétipo A.

### Agentes
- **Removido** `tenant-leak-hunter` → fundido no novo **`tenant-isolation-auditor`** (usa a skill `multi-tenant-auditor` como conhecimento).
- **Novos** `identity-access-auditor` (memberships/RBAC/convites/troca de tenant/super admin/anti-lockout) e `integration-reliability-auditor` (webhooks/filas/idempotência/dedup/APIs externas).
- Todos os agentes: pré-carregam skills via `skills:`, adotam o contrato, ganham `maxTurns`/`effort`, e são **honestos sobre análise estática** (emitem comandos de execução como próxima ação em vez de fingir que rodaram). `secret-hunter` e `migration-validator` deixam explícito o modo estático + deep.

### Comandos & manifesto
- `/audit-tenant`, `/check-rls`, `/pre-deploy` migrados de `Task` para `Agent`, resolvem o profile e usam os novos agentes; `/pre-deploy` agora inclui etapas de identidade e integrações.
- `homepage` corrigida para `moralles-filmes/claude-plugins`. Descrição/keywords atualizadas (convention-driven, multi-framework). 12 skills, 6 subagents.
- `scripts/validate.mjs` endurecido (nomes únicos, `skills:` referenciadas existem, filename↔name, detecção de `Task`/refs a agentes removidos).

## [1.0.0] — 2026-04-29

### Adicionado
- Skill `rls-reviewer` com checklist de 24 itens e detecção de 12 anti-patterns RLS
- Skill `multi-tenant-auditor` que valida o modelo de 4 camadas (column + resolver + trigger + RLS)
- Skill `secret-scanner` com 30+ regex patterns (Stripe, AWS, Supabase, OpenAI, Anthropic, GitHub, etc.)
- Skill `supabase-migrator` com 6 templates (CRUD table, junction, audit log, soft delete, materialized view, function)
- Skill `edge-function-guard` com checklist de auth/CORS/error/rate-limit
- Skill `cost-optimizer` com diagnóstico EXPLAIN ANALYZE e índices RLS-aware
- Skill `schema-diff` que compara migrations locais vs schema remoto
- Skill `vercel-deploy-guard` com pré-deploy checklist e headers de segurança
- Skill `pt-br-translator` com 50+ correções idiomáticas comuns em UI
- Skill `token-budget-analyst` com guia de otimização de prompts/contexto
- 4 subagents: `rls-auditor`, `tenant-leak-hunter`, `secret-hunter`, `migration-validator`
- 5 slash commands: `/audit-tenant`, `/check-rls`, `/secret-scan`, `/pre-deploy`, `/new-migration`
- 2 hooks: pré-edit em `*.sql` e pré-commit `git commit`
