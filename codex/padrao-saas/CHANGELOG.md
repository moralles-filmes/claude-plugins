# Changelog — padrao-saas

## 3.8.0

**A norma sobe para v3.3.** `docs/standards/` e o manifest mudaram: projetos já instalados seguem a skill `aplicar` §9 ("Norma de 3.2 para 3.3").

- **SECURITY §3.1, códigos de verificação [N1] (regra nova).** Vale para OTP por WhatsApp, SMS ou e-mail, recuperação de senha, magic link e convite que o sistema emite ou confere por conta própria: geração criptográfica, guardado só como hash, expira em até 10 minutos, uso único com consumo atômico, no máximo 5 tentativas, vínculo com usuário, destino e finalidade, rate limit na emissão e na verificação, etapa seguinte só com a verificação registrada no servidor, e nenhum código fixo em produção. Em projeto existente, o que faltar entra no plano.
- **Hospedagem sem preferência.** SECURITY §6, §8.1 e §10, OPERATIONS §2 e §8, ARCHITECTURE e GCP_MIGRATION nomeiam Vercel e Cloudflare. Segredo fica no cofre da plataforma (variáveis de ambiente da Vercel, secrets de Worker na Cloudflare), nunca em configuração versionada em texto puro (`vars` do `wrangler.jsonc`).
- **OPERATIONS §2 (regra nova):** preview que roda com os recursos de produção, como as Version URLs da Cloudflare por padrão, fica desligado ou atrás de autenticação.
- **OPERATIONS §7 (regra nova):** MCP da hospedagem usa credencial só de leitura ou restrita ao ambiente de teste, e toda ferramenta que altera algo fica em `ask`.
- **`templates/settings/mcp-cloudflare.json` (novo).** No servidor oficial a ferramenta `execute` lê e escreve pela mesma chamada: o modelo põe `execute` em `ask` e avisa que a barreira de verdade é a credencial.
- **`scripts/security/`** (cópia do saas-shield-br 2.7.0): entraram `deploy-smoke.mjs` (prova por HTTP do ambiente publicado) e `cloudflare-audit.mjs` (conta da Cloudflare pela API, só leitura). O AGENTS.md do kit ganhou o comando `no ar:`, e o `MAINTENANCE.md` a prova depois de cada deploy de produção e a auditoria mensal da conta.
- Rótulo "Padrão SaaS v3.3" no kit, no SQL de referência e nas skills.

## 3.7.0

A norma continua v3.2: `docs/standards/` e o manifest não mudaram. Projetos já instalados fazem o merge descrito na skill `aplicar` §9 ("Plugin 3.7").

- **Cloudflare no kit.** `scripts/security/` (cópia do saas-shield-br 2.6.0) trata `.dev.vars*`, o arquivo de segredos locais do Wrangler, como `.env`: bloqueia no commit, no push e no histórico. Também bloqueia token da Cloudflare (`cloudflare-api-token`) e deixa de varrer as pastas geradas `.wrangler/` e `.open-next/` (`deps-audit.mjs`, `check-portabilidade.mjs`). No Windows, o `deps-audit.mjs` passa a gerar o id do achado com `/`, igual ao CI Linux. `.claude/settings.json` ganhou `deny` de leitura/edição de `.dev.vars*` e `ask` para os comandos do Wrangler que tocam produção (`deploy`, `versions deploy`, `versions upload`, `rollback`, `delete`, `pages deploy` e todo comando de secret), ao lado dos da Vercel.
- **AGENTS.md do kit:** a hospedagem virou campo a preencher (`{{Vercel | Cloudflare}}`) e o trabalho assíncrono durável lista Cloudflare Cron Triggers e Queues.
- **`aplicar`:** a verificação de exposição de segredos confere `.dev.vars*` e `.wrangler/` no `.gitignore`; a auditoria de integrações olha as URLs de preview e `workers.dev`.
- **`mudanca`:** gates por camada com o `app-security-auditor` (entrada do usuário, conteúdo renderizado, OTP, valor gravado) e IDOR no `identity-access-auditor`.
- A norma (`SECURITY.md` §6 e §8.1, `OPERATIONS.md` §3) ainda cita a Vercel como exemplo de hospedagem. O texto vale igual para a Cloudflare; trocar a redação é mudança de norma e fica para a próxima versão dela.

## 3.6.0

A norma continua v3.2: `docs/standards/` e o manifest não mudaram. Projetos já instalados fazem o merge descrito na skill `aplicar` §9 ("Plugin 3.6").

- **`.github/workflows/ci.yml` no kit**, e a skill `aplicar` passa a instalá-lo (com aceite), em vez de só sugerir as etapas. É o mesmo CI do `devops-ci` do saas-builder-br, conferido pelo `validate.mjs`: lockfile congelado, lint, typecheck, testes, build, `check-padrao`, `check-portabilidade`, `supabase db reset`, `db lint`, `test db` (isolamento entre empresas) e testes de integração. Antes, só SaaS novo do saas-builder-br nascia com os testes de isolamento rodando em todo PR. Projeto sem `supabase/config.toml` ou sem testes em `supabase/tests/` recebe aviso no PR, não um verde silencioso; em produto multiempresa, a falta do primeiro teste de isolamento é P1 no plano.
- **`.github/workflows/auditoria.yml` no kit** (opcional, sistemas críticos): roda `/saas-audit-br:audit --ci` toda semana pelo `claude-code-action`, com os plugins instalados do marketplace e a assinatura do Claude (`CLAUDE_CODE_OAUTH_TOKEN`). Só leitura; compara com a execução anterior pelo artefato; P0 novo ou auditoria incompleta reprovam a execução. As tarefas agendadas do claude.ai não serviam: sessões na nuvem não instalam plugins.
- **`security.yml` com o job `sast`**: Semgrep CE 1.180.0 (`p/default`) no PR, na main e toda semana, só relatando no começo; o resumo da execução lista os achados e o `semgrep.json` fica como artefato.
- **MAINTENANCE.md revisto** com o calendário do relatório de segurança recorrente: auditoria agendada semanal (críticos) e mensal (demais), triagem do Semgrep, restauração mensal dos dados críticos, teste mensal dos alertas, privilégios e direitos LGPD trimestrais, versões fixas que o Dependabot não atualiza, simulação de incidente e recuperação completa semestrais, pentest anual.
- `aplicar`: §3 pergunta se os testes de isolamento rodam em todo PR e se há SAST; §7 reescrito (instalar CI, propor segurança contínua e auditoria agendada).

## 3.5.0

A norma continua v3.2: `docs/standards/` e o manifest não mudaram. Projetos já instalados fazem o merge descrito na skill `aplicar` §9 ("Plugin 3.5").

- **`scripts/security/` no kit** (cópia do saas-shield-br, conferida pelo `validate.mjs` do marketplace): `secret-scan.mjs` (staged, histórico, pré-push), `deps-audit.mjs` (lockfiles, audit prod × dev, watchlist de out/2026, Node), padrões e regra de `.env` público.
- **`.githooks/pre-commit` e `pre-push`**: a varredura de segredos vale para quem commita fora do Claude Code (terminal, IDE, Codex), com teste ponta a ponta.
- **`.github/workflows/security.yml` e `.github/dependabot.yml`** no kit (os mesmos do `devops-ci` do saas-builder-br), propostos nos quality gates.
- **Auditoria da `aplicar`**: o histórico do git é varrido de verdade (antes, a referência era a Camada 2 do secret-scanner, cujo comando não achava a chave) e há um item novo de dependências e runtime. A entrega ganhou a seção de dependências.
- **AGENTS.md**: §6 com dependências (lockfile único, major = decisão do usuário) e o comando de histórico; §7 com `deps` e `segredos`.
- **`.claude/settings.json`**: `ask` para instalar/atualizar pacote e para `npx`/`pnpm dlx`/`bunx`; `deny` de leitura/edição de `.env.prod`, `.env.preview`, `.env.backup` e `.npmrc`.
- **`mudanca`**: o fechamento roda `deps-audit` quando a mudança tocou `package.json` ou lockfile, e `secret-scan --outgoing` antes do push.
- **MAINTENANCE.md**: segurança semanal, exceções mensais, runtime e cópias trimestrais.

## 3.4.0

A norma continua v3.2: `docs/standards/` e o manifest não mudaram. Projetos já instalados fazem só o merge do AGENTS.md e das rules (skill `aplicar` §9).

- **Verificação de exposição de segredos na instalação.** A auditoria da skill `aplicar` ganhou um item que roda **antes** dos demais: confere o `.gitignore` (`.env*`, chaves, dumps e o estado das ferramentas), o `.env.example` sem valores e se há segredo rastreado ou no histórico, delegando a varredura ao `saas-shield-br:secret-scan`. Segredo encontrado para a auditoria, é P0 e entra na Entrega com arquivo e tipo de credencial — nunca o valor. Antes, o padrão protegia daqui para frente, mas não auditava o que já estava no repositório.
- **Ordem de prioridade quando duas regras conflitam** (AGENTS.md §5): segurança e proteção de dados → integridade dos dados → instrução do usuário → padrão → arquitetura → convenções → preferência. Regra de baixo não justifica violar as duas primeiras; o agente expõe o risco e pede confirmação.
- **Regra de `.gitignore` e segredo versionado** no AGENTS.md §6 e em `.claude/rules/seguranca-multitenancy.md`.
- **Código obsoleto** (AGENTS.md §9): o que a mudança tornou morto é removido depois de conferir referências indiretas (string, rota, config, migration, job, permissão); nada de `funcaoNova2()` convivendo com a original, e nada de apagar o que só *parece* sem uso.
- **Escopo fechado do executor** (AGENTS.md §10): subagente não decide arquitetura por conta, não altera arquivo fora da fase, não cria implementação concorrente, e dois executores não editam os mesmos arquivos.

## 3.3.0

A norma continua v3.2: `docs/standards/` e o manifest não mudaram.

- **Skill `mudanca` (nova).** Mudança que toca mais de uma camada ou mais de 5 arquivos é feita em fases: investigação, plano em `.tasks/<slug>/PLAN.md` aprovado pelo usuário, uma entrega verificável por fase, executor com contexto limpo (ai-router-br, especialista do saas-builder-br ou subagente; risco crítico fica no principal), verificação e gate do saas-shield-br na conversa principal, `STATE.md` atualizado ao fechar cada fase e retomada pelo estado em disco (Etapa 0) em vez do histórico do chat. Entre fases, sugere `/clear` quando a conversa principal já está longa. Antes, o trabalho longo acontecia inteiro num chat só, com contexto crescendo e a compactação perdendo detalhe.
- **AGENTS.md §10 com critério objetivo.** "Tarefa complexa" passou a ser a que toca mais de uma camada ou mais de 5 arquivos, e ela é feita em fases com PLAN.md e STATE.md. O §8 ganhou a linha correspondente no roteador.
- **`novo-modulo` delega as Etapas 2 a 4 por padrão** (antes era opcional e tudo rodava na conversa principal). A aprovação da Etapa 1, a verificação de cada etapa e o fechamento ficam com o principal; `supabase db reset`/`test db` rodam nele porque os especialistas de banco, servidor e tela do saas-builder-br não têm shell.
- `aplicar`: descrição aponta para `mudanca`; §9 explica o merge do AGENTS.md em projetos que já usam o padrão.

## 3.2.0

- **check-padrao nos dois sentidos.** Padrão listado no manifest e ausente no projeto agora falha (na 3.1 passava em silêncio). O manifest separa obrigatórios e opcionais; opcional não adotado é declarado em `.claude/padrao.json` com motivo. Também confere o `.claude/tenancy-profile.yml` e avisa quando o AGENTS.md passa de 200 linhas.
- **Portabilidade obrigatória desde o N1.** `GCP_MIGRATION` não pode mais ser "não adotado"; a migração de infraestrutura continua só com gatilho.
- **`scripts/check-portabilidade.mjs`** (novo, sem dependências): acusa SDK ou cliente Supabase importado fora dos adapters, `.from()`/`.rpc()`/`.functions.invoke()`/`.storage`/`.channel()` fora dos adapters, `Deno.*` fora do entrypoint da Edge Function e empresa ativa lida do token. Linha de base para projeto legado: o CI barra só dívida nova.
- **A tela chama só o adapter do módulo** (`src/features/<m>/api.ts`): ARCHITECTURE §2–3, AGENTS §3, MODULES §5, skill novo-modulo.
- **Identidade portável no SQL de referência:** `private.current_user_id()` no lugar de `auth.uid()`, FKs para `public.app_users`, adapters `00_identidade_supabase.sql` e `00_identidade_postgres.sql`. O núcleo não referencia mais o schema `auth`.
- **Grants explícitos** no exemplo de módulo e regra nova em DATABASE §5: não depender dos default privileges do Supabase (achado ao rodar o SQL num Postgres puro).
- **Testes do kit:** 14 do check-padrao, 9 do check-portabilidade e o SQL em pgTAP nos dois adapters (33 + 5 cenários), rodando no CI do repositório.

## 3.1.0

Primeira versão como plugin (antes: kit avulso v3.0 copiado para `~/.claude/skills`).

- **Modelo de acesso:** empresa → filial → usuário em várias empresas; papéis por empresa; concessões diretas; permissões `<modulo>.<submodulo>.<acao>` com concessão por prefixo; módulos contratados por empresa; status `read_only`/`suspended`. Novo padrão ACCESS_CONTROL e SQL de referência com 29 testes pgTAP.
- **Tenancy declarada no `.claude/tenancy-profile.yml`** (compatível com saas-shield-br, arquétipo E). MULTI_TENANCY neutro, com empresa ativa na URL e teste de mistura entre empresas do mesmo usuário.
- **Novos padrões:** MODULES (criar, alterar, remover módulo + DoD), TENANT_LIFECYCLE (provisionamento, planos, cobrança, suspensão, exclusão), PUBLIC_API (chaves emitidas a clientes).
- **Manifest com hash** do corpo de cada padrão e `scripts/check-padrao.mjs` para o CI.
- **Codex:** regras de `.claude/rules/` geradas em `supabase/AGENTS.md`.
- **Runtime Vite** documentado (Edge Functions/RPC como servidor).
- **settings.json:** `.env` em subpastas, chaves e service accounts; variações `npx`/`pnpm dlx`/`bunx`; descarte de trabalho local; `gh`, `psql`, `gcloud`, `terraform`; MCP Supabase e Vercel em fragmentos separados.
- **Correções:** `/doctor prompt-audit` (inexistente) substituído por `/doctor`; política de commit (local liberado, push pede confirmação); previews sem efeito real; FORCE RLS com checagem de BYPASSRLS; idempotência devolve o resultado original; retenção e limpeza de tabelas técnicas; manutenção contínua e upgrade de plataforma; camada web (CSP, CORS); acesso de suporte e audit log; fallback de IA só sem efeito externo; severidade P0–P3.
