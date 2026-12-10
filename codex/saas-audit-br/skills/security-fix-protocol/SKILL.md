---
name: security-fix-protocol
description: "Protocolo interno do saas-audit-br para corrigir findings com baixo risco, evidência, teste e regressão sem destruir trabalho existente nem executar mudanças irreversíveis em produção."
---

# Protocolo de correção

## Antes de editar

1. Leia `git status --short`.
2. Preserve mudanças preexistentes.
3. Nunca stage/commit mudanças do usuário como parte do audit sem pedido explícito.
4. Identifique causa raiz, consumidores e risco de regressão.
5. Prefira patch mínimo, reversível e backward-compatible.
6. Se não houver teste para comportamento crítico, crie characterization test antes da mudança quando viável.

## Proibições

Nunca executar automaticamente:
- `git reset --hard`;
- `git clean -fd`;
- force push;
- DROP destrutivo em produção;
- purge irreversível;
- rotação real de credencial;
- alteração massiva de dados de produção;
- restore em produção para “testar”;
- desativação de controles de segurança para fazer teste passar;
- salto de **major** de dependência, `npm audit fix --force` ou troca de gerenciador de pacotes.

Para esses casos, prepare:
- mudança;
- pré-requisitos;
- backup;
- rollback/roll-forward;
- validação;
- passo manual.

## Dependências

- **Pode no `--fix`:** atualização dentro da faixa do `package.json` (patch/minor) e `overrides`/`pnpm.overrides`/`resolutions` para transitiva presa pelo pai, sempre com `deps-audit.mjs` antes e depois, instalação limpa com o lockfile (`npm ci` / `--frozen-lockfile`), build e testes.
- **Não pode:** major. Prepare o plano de migração da skill `$saas-shield-br:dependency-audit` (motivo, breaking changes, pré-requisitos como Node, testes, rollback) e pergunte ao usuário: migrar agora, mitigar e agendar, ou aceitar o risco até uma data.
- **Triagem prod × dev:** P0/P1 só para dependência de produção ou ferramenta que roda no build/CI com segredos; ferramenta só local é P2. Use o audit de produção (`--omit=dev`/`--prod`/`--production`) para separar.
- Pacote abandonado com correção só no canal oficial (ex.: SheetJS pelo CDN) é troca de fonte: entra no plano com o hash do lockfile, não no `--fix`.

## Contenção (antes da correção)

P0 que pode ser explorado agora (segredo exposto, endpoint aberto, escrita sem autorização, valor de pagamento adulterável) não espera o patch definitivo. Proponha primeiro a contenção: pequena, reversível e sem mudar regra de negócio.

- desligar a rota ou a feature por flag;
- restringir a policy ou o grant;
- recusar o caminho no servidor;
- revogar a chave no provedor (ação do usuário, pelo runbook de rotação do `secret-scanner`).

Registre o finding como `MITIGADO`, com o que foi feito, como desfazer e o que ainda falta. Ele só vira `CORRIGIDO` com a causa raiz resolvida e o teste. Contenção em produção é ação manual do usuário: prepare o passo, não execute.

## Ordem

0. contenção dos P0 exploráveis agora
1. P0
2. regressão dos P0
3. P1
4. regressão
5. P2
6. hardening P3 relevante
7. regressão completa
8. validação em staging antes de produção, quando o projeto tiver o ambiente

Um achado (causa raiz) por patch. Não misture correções de achados diferentes no mesmo diff: o teste e o rollback de cada um precisam ficar isolados.

## Contrato por finding

Antes:
- ID;
- causa;
- evidência;
- impacto;
- arquivos/camadas;
- teste que deve falhar ou demonstrar a falha.

Depois:
- patch aplicado;
- teste criado/ajustado;
- resultado;
- regressão;
- risco residual.

Um finding só vira `CORRIGIDO` quando houver validação compatível com o tipo de falha.

Teste ativo (payload de XSS/injection, troca de ID, corrida de cupom, webhook falso) roda só em ambiente local ou staging, com dados fictícios. Nunca em produção nem contra sistema de terceiros.

## Falhas preexistentes

Se lint/build/test já falhava antes:
- não esconda;
- não faça mudanças não relacionadas só para deixar verde;
- registre como preexistente;
- prove que o patch não adicionou nova falha quando possível.

## Nota para o Codex

Gerado de `saas-audit-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-audit-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
