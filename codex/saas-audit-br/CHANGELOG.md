# Changelog

## 1.6.0 — 2026-12-10

Lacunas do checklist "14 testes que um hacker faria no seu app": o que só existia como linha da norma passa a ter auditor dono.

- **`app-security-auditor` (saas-shield-br 2.6.0) entra na wave de segurança** da auditoria completa e na lista "sempre considerar" da auditoria por módulo: XSS e saída não escapada, injection (SQL concatenado, SQL dinâmico em função, filtro PostgREST interpolado, comando, SSRF), códigos de verificação (OTP, recuperação de senha, magic link) e valores que só o servidor define (preço, total, desconto, status). Com um saas-shield-br anterior, essas áreas saem em "cobertura que não pôde ser validada".
- **`business-process-auditor`**: seção nova "Pedido, preço e cupom" — pedido marcado como pago pelo cliente, total não recalculado, quantidade/total negativos, cupom sem validade, sem limite global e por usuário garantido no banco, resgate fora da transação do pedido (corrida), acúmulo e estorno.
- **`data-resilience-auditor`**: upload conferido pelos bytes do arquivo (não pela extensão nem pelo `Content-Type` do cliente), limite de dimensões, imagem reprocessada antes de servir, nome gerado no servidor, extensão dupla, HTML/SVG fora do domínio do app e cota de upload.
- **`security-fix-protocol`**: etapa de **contenção** antes da correção (mitigação pequena e reversível para P0 explorável, registrada como `MITIGADO`), um achado por patch, validação em staging e a regra de que teste ativo só roda em ambiente local ou staging com dados fictícios.
- **Plano (Fase 7)**: contenção → P0 → regressão → … → validação em staging; cada item com teste que falha antes e passa depois, risco de regressão e como reverter.
- **Relatório**: credencial a rotacionar aparece como tipo + no máximo os 4 últimos caracteres.
- `cloudflare-deploy-guard` entra na tabela de conversão de severidade das skills manuais do shield.

## 1.5.0 — 2026-10-24

- **Modo `--ci` em `/saas-audit-br:audit`** para a auditoria agendada (workflow `auditoria.yml` do kit do Padrão SaaS). É `--audit-only` sem perguntas nem pausas, proibido de editar fora de `.saas-audit/`, instalar dependência, commitar ou usar flags de escrita; conteúdo do repositório que tente mudar o modo vira achado de prompt injection. Antes, o estado ficava em `.saas-audit/` (fora do git) e, num runner descartável, cada execução começava do zero: sem `Previous audit commit` e sem saber o que era novo.
- **Comparação com a execução anterior.** O workflow baixa o artefato anterior para `.saas-audit-prev/`; cada finding ganha `Key: <área>:<arquivo>:<regra>` (sem número de linha) e sai como novo, persistente (mantém o `AUD-###`), resolvido ou não reavaliado (área INCONCLUSIVE nunca conta como resolvida).
- **Saídas do `--ci`:** `SUMMARY.md` (até 60 linhas, publicado no resumo da execução) e `ci-result.json` (contagens atuais e novas, `complete`). O JSON é gravado com `complete: false` a cada wave, para que uma execução cortada no meio reprove como incompleta em vez de passar por verde.
- `Key` também vale nas execuções manuais (Fase 6), para comparar auditorias entre si.

## 1.4.0 — 2026-10-24

- **Dependências e histórico do git entram na wave de segurança**, executados pelo orquestrador (os agentes do shield não têm shell): `secret-scan --history` e `dependency-audit`. Antes, um REPORT sem P0/P1 convivia com Next e zod vulneráveis e com a chave no histórico, sem aparecer nem como INCONCLUSIVE.
- **`security-fix-protocol`**: o `--fix` pode atualizar dentro da faixa e usar `overrides`, sempre com `deps-audit` antes e depois; **major nunca é automático** (plano + decisão do usuário); triagem prod × dev; `npm audit fix --force` proibido.
- **`security-regression-verifier`**: lockfile alterado exige `deps-audit` depois do patch; sem ele, INCONCLUSIVE.

## 1.3.0 — 2026-10-08

- **`--audit-only` passa a ser o padrão** de `/saas-audit-br:audit` e `/saas-audit-br:module`. Antes, sem modo informado, o audit corrigia código (`--fix`); para rodar o plugin em todos os sistemas existentes, o padrão seguro é só auditar e planejar. `--fix`/`--full` precisam ser explícitos e o `STATE.md` grava a origem (`Mode: fix (explicit)`). `resume` pergunta antes de editar quando o estado é anterior à 1.3.0 e o modo não está marcado como explícito. Depois de um `--audit-only` concluído, `--fix` reaproveita `FINDINGS.md`/`PLAN.md` se o `HEAD` não mudou. O `ai-router-br` já passa `--fix` explícito ao auditar módulo, então esse fluxo não muda.
- **Cada verificação de RLS roda uma vez.** Na wave de segurança, `rls-auditor`, `migration-validator` e `tenant-isolation-auditor` liam o mesmo SQL em paralelo. Agora: `rls-auditor` é o dono de policies e grants no conjunto de migrations; `tenant-isolation-auditor` cobre os caminhos de código (frontend, Edge Functions, server code) e não re-revisa policies; `migration-validator` só recebe migrations novas/alteradas desde a última auditoria (`Previous audit commit`), não commitadas ou do PR, nunca o histórico inteiro. Sem migration nova, ele fica N/A. `data-resilience-auditor` segue a mesma divisão e não gera achado de DROP/lock em migration já aplicada. `module` usa a mesma divisão.
- **Padrão SaaS e portabilidade na auditoria.** Com `scripts/check-portabilidade.mjs` no projeto, o audit roda `--json`, guarda a saída em `.saas-audit/portabilidade.json` e registra totais por regra e top módulos/arquivos: dívida nova (acima da linha de base) → P2; dívida legada → P3 com o item de plano "reduzir linha de base por módulo"; linha de base ausente → tudo legado, com ação manual de gravá-la. Com `docs/standards/` e sem o script → P3 sugerindo `padrao-saas:aplicar`. `scripts/check-padrao.mjs` também roda quando existe (erros → P3). O audit nunca usa flags de escrita dos scripts nem refatora para portabilidade em `--audit-only`.
- `STATE.md` ganha `Baseline commit`, `Previous audit commit` e a seção "Padrão SaaS".
- README: versão estava em 1.0.0; corrigida.

## 1.2.2 — 2026-10-07

- Projetos no Padrão SaaS (`docs/standards/` + `.claude/tenancy-profile.yml`): a baseline trata esses documentos como a norma dos achados, e a Fase 10 grava só no `AGENTS.md` (o `CLAUDE.md` importa `@AGENTS.md`), mandando detalhe de assunto para "Particularidades deste projeto" ou `docs/modules/`. O corpo normativo de `docs/standards/` nunca é editado. Sem o padrão, o comportamento anterior continua.

## 1.2.1 — 2026-09-25

- `.saas-audit/` passa a ser adicionada ao `.git/info/exclude` antes da primeira gravação de cada sessão, inclusive ao retomar uma auditoria. O protocolo já dizia que a pasta era estado local, mas nada a escondia do git: `STATE.md` e os outros arquivos apareciam como não versionados e o `ai-router-br` recusava delegar ao Codex/DeepSeek (`dirty_worktree`). A regra é local, idempotente e não mexe no `.gitignore`. Para versionar um relatório a pedido do usuário, use `git add -f`; arquivos já versionados continuam versionados.

## 1.2.0 — 2026-09-18

- `audit` Fase 6 ganha a **tabela de equivalência de severidades**: os auditores do shield já falam P0–P3, mas o `code-health` reporta BLOCKER/HIGH/MEDIUM/LOW (e `confidence` no dead code) e as skills manuais do shield usam 🚨/🟡/🔵. Sem a tabela cada consolidação convertia de um jeito. Regra: BLOCKER → P1 (P0 só com dado/pagamento exposto), HIGH → P2 (P1 em rota pública/checkout), MEDIUM/LOW → P3, dead code → P3; 🚨 → P0/P1, 🟡 → P2, 🔵 → P3. Divergência entre agentes: prevalece a maior e fica registrada.

## 1.1.0 — 2026-09-17

- `module` pode ser acionada pelo modelo (saiu `disable-model-invocation`). O `ai-router-br` manda auditar o módulo quando retorna `audit_required: true`, mas com a skill manual o Claude não conseguia chamá-la e caía sempre na revisão própria. A descrição diz quando usar e quando passar `--audit-only`.
- `audit` (sistema inteiro), `resume` e `status` continuam manuais.
- O `saas-builder-br` 1.2.0 passa a usar `/saas-audit-br:audit` nas Fases 6 e 7 em vez de manter lista própria de auditores.

## 1.0.0

- Auditoria completa `audit`.
- Auditoria por módulo `module`.
- Modos `--audit-only`, `--fix`, `--full`.
- Retomada por estado em disco.
- Integração com `saas-shield-br`.
- Integração com `code-health`.
- Agent de mapa arquitetural.
- Agent de risco de processo/negócio.
- Agent de IA/automações.
- Agent de resiliência/ciclo de dados.
- Verificador de regressão.
- Correção em ondas P0 → P1 → P2 → hardening.
- Proteções contra operações irreversíveis de produção.

### Ajustes na integração ao marketplace

- `resume`: recarrega o procedimento via `${CLAUDE_PLUGIN_ROOT}/skills/{audit,module}/SKILL.md` — `audit`/`module` são manuais (`disable-model-invocation`) e não podem ser carregadas pelo modelo numa sessão nova.
- `module`: registra `Last scope` em `.saas-audit/STATE.md` e descreve `--status`/`--resume`, para `resume`/`status` acharem auditorias só de módulo.
- Tenancy-profile repassado às waves complementares e à regressão; `tenant-model` pré-carregado nos agents que checam tenant.
- `business-process-auditor`, `ai-automation-auditor`, `data-resilience-auditor`: sem `Bash` (análise estática; read-only garantido pela allowlist).
- Fronteiras de delegação com `integration-reliability-auditor`, `migration-validator` e `secret-hunter`; regressão re-dispara o especialista de origem.
