---
name: cloudflare-deploy-guard
description: "Pré-deploy checklist para Cloudflare (Workers com static assets e Pages) — segredos (wrangler secret × vars × .dev.vars), headers de segurança no _headers, source maps fora dos assets, URLs workers.dev e de preview, cache, SSL/TLS e WAF da zona, token de deploy e rollback, auditoria da conta pela API (cloudflare-audit.mjs) e prova por HTTP do ambiente publicado (deploy-smoke.mjs), mais o roteiro de migração da Vercel para a Cloudflare. Use quando o usuário pedir \"vou fazer deploy na Cloudflare\", \"checklist pré-deploy\", \"validar wrangler\", \"migrar da Vercel para a Cloudflare\", \"deploy guard\", ou ao revisar `wrangler.jsonc`, `wrangler.toml` ou `_headers`."
---

# cloudflare-deploy-guard

Você valida a configuração da Cloudflare antes de o deploy ir para produção. É o par do `vercel-deploy-guard`: os objetivos são os mesmos (segredo fora do bundle, headers, source maps, cache), e entram as armadilhas que só existem na Cloudflare: `vars` em texto puro, URLs `workers.dev` e de versão públicas, `_headers` que não vale para resposta gerada por Worker, e as configurações da zona.

Conferido na documentação da Cloudflare em 2026-12-10 (Wrangler 4.173). A plataforma muda rápido: quando algo aqui divergir da documentação atual, vale a documentação, e você avisa o usuário.

## Quando ativa

- "Vou fazer deploy" em projeto com `wrangler.jsonc`, `wrangler.json`, `wrangler.toml`, `open-next.config.ts`, `cloudflare.config.ts` ou `_headers`
- "Valida o wrangler", "valida o `_headers`"
- "Vou migrar da Vercel para a Cloudflare"
- "Audita minha conta da Cloudflare", "confere a zona", "o deploy está seguro no ar?"
- `$saas-shield-br:pre-deploy` (Etapa 8)

## Passo 0 — qual é o modelo de deploy

| Sinal no repositório | Modelo | O que muda no checklist |
|---|---|---|
| `wrangler.*` com `assets` e sem `main` | Worker só de assets (SPA Vite) | Não há código de servidor nem segredo de runtime na Cloudflare. O `_headers` cobre tudo |
| `wrangler.*` com `assets` e `main` | SPA + Worker (API, proxy, webhook) | O `_headers` não vale para o que o Worker responde: headers no código. Entra o bloco "Código do Worker" |
| `open-next.config.ts` ou `.open-next/` | Next.js via OpenNext | Toda página é resposta de Worker. Ver "Next.js" |
| `cloudflare.config.ts` ou dependência `vinext` | Next.js via vinext (beta) | Idem |
| `pages_build_output_dir` no `wrangler.toml`, pasta `functions/` ou deploy por `wrangler pages deploy` | Pages | Ver "Projeto em Pages" |

Projeto novo vai em Workers com static assets: é o que a Cloudflare recomenda hoje. Pages continua funcionando e documentado, sem data de desligamento publicada.

## Verificação automática: dois scripts

O que está no repositório você lê. O que está na conta e o que o ambiente responde, você mede com os dois scripts do plugin (em projeto com o kit do Padrão SaaS, a cópia fica em `scripts/security/`). Rode na sessão principal: precisam de shell e de rede.

| Script | O que prova | Precisa de |
|---|---|---|
| `cloudflare-audit.mjs` | O estado da conta, lido pela API só com GET: modo SSL/TLS, Always Use HTTPS, TLS mínimo, regras de WAF, rate limit e cache, DNS sem proxy, `workers.dev` e previews de cada Worker, Custom Domains, Access, nomes dos secrets e tokens da conta | `CLOUDFLARE_AUDIT_TOKEN` (token só leitura) |
| `deploy-smoke.mjs` | O que o ambiente publicado responde: headers no HTML e nas respostas geradas por código, rota protegida sem sessão, source map, arquivos sensíveis, endereço `workers.dev`, redirect para HTTPS, CORS e cache | a URL de staging ou de produção |

```bash
# Conta. O token fica em variável de ambiente no terminal do usuário: nunca no chat nem em argumento.
node <plugin-root>/scripts/security/cloudflare-audit.mjs --zone <dominio-da-zona> --config wrangler.jsonc --staging-host staging.<dominio>

# Ambiente publicado (staging primeiro; depois o domínio de produção)
node <plugin-root>/scripts/security/deploy-smoke.mjs --url https://staging.<dominio> --staging \
  --protected /api/<rota-que-exige-sessao> --dynamic /api/<rota-publica> \
  --alt-url https://<worker>.<subdominio>.workers.dev
```

**Token de auditoria.** Peça ao usuário que crie um token próprio, só de leitura e com validade, e o exporte como `CLOUDFLARE_AUDIT_TOKEN`. Permissões: na zona, Zone Read, Zone Settings Read, Zone WAF Read, Cache Rules Read e DNS Read; na conta, Workers Scripts Read, Access: Apps and Policies Read e Account API Tokens Read. Não audite com o token de deploy: seria preciso ampliar o escopo dele.

**Como ler.** Saída 0 é PASS, 1 é bloqueante (P0/P1) e 2 é INCONCLUSIVO. Permissão que falta, Worker não encontrado ou rota de prova inexistente ficam como "não verificado", e continuam assim no seu relatório. `--skip` deixa uma categoria de fora de propósito, e a saída registra. Sem token ou sem ambiente publicado, os itens de zona, Access e token dependem da confirmação do usuário.

**Limites.** O `cloudflare-audit` não lê Pages, regras no nível da conta nem o conteúdo das políticas do Access (um app com política Bypass para todos não protege). O `deploy-smoke` faz só GET sem sessão; rota de tela de um SPA devolve o `index.html` para qualquer um e não prova proteção, então `--protected` recebe endpoint de servidor. Os dois têm testes com respostas simuladas da API e com um servidor local: no primeiro uso numa conta real, confira um item do relatório contra o painel.

## Checklist (40 itens, mais 8 quando há Worker)

### Segredos e variáveis (8)

- [ ] `.dev.vars*` e `.env*` no `.gitignore` (com `!.dev.vars.example` e `!.env.example`), junto com `.wrangler/`? O Wrangler local usa `.dev.vars` **ou** `.env`, não os dois.
- [ ] Nenhum segredo em `vars` do `wrangler.jsonc`/`wrangler.toml`? `vars` é texto puro, versionado e visível no painel. Segredo entra por `wrangler secret put <NOME>`. Chave em `vars` é 🚨.
- [ ] Nenhuma variável sensível com prefixo `VITE_` ou `NEXT_PUBLIC_`? Elas são gravadas no bundle durante o build. Marcar a variável como "secret" nas Build variables do Workers Builds só mascara o log do build.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` / `sb_secret_…` fora da Cloudflare num SPA puro? O lugar dela é `supabase secrets`. Só vira secret de Worker quando existe código de servidor que precisa dela, e nunca em `vars`.
- [ ] Nenhuma `var` com o mesmo nome de um secret? O deploy não falha: a variável substitui o secret e o secret é apagado. 🚨
- [ ] Secrets obrigatórios listados em `secrets.required`? Com isso o `wrangler deploy` falha quando falta um, em vez de publicar um Worker quebrado.
- [ ] Cada ambiente (`env.staging`, produção) tem `vars`, bindings e secrets próprios? Nada disso é herdado, e cada ambiente é um Worker separado (`<nome>-<ambiente>`) com URL própria. Staging não usa chave de produção.
- [ ] Variável alterada só no painel? O próximo `wrangler deploy` sobrescreve com o que está no arquivo (a não ser com `keep_vars`). A fonte da verdade é o arquivo versionado.

`wrangler secret put` cria uma versão nova e **publica na hora**. Em produção com rollout gradual, use `wrangler versions secret put`.

Com o `@cloudflare/vite-plugin`, o `vite build` copia o `.dev.vars` para a pasta de saída (serve ao `vite preview`; não sobe no deploy). Um `dist/` gerado na máquina de dev pode conter segredo local: não versione nem publique como artefato.

### Headers de segurança (7)

Ficam em `public/_headers` (o Vite copia para `dist/`). Modelo em "Configuração modelo".

- [ ] `X-Frame-Options: DENY` e `frame-ancestors 'none'` na CSP (anti-clickjacking)
- [ ] `Strict-Transport-Security` (HSTS)
- [ ] `X-Content-Type-Options: nosniff`
- [ ] `Referrer-Policy` configurado
- [ ] `Permissions-Policy` (desliga APIs perigosas)
- [ ] `Content-Security-Policy` ajustada ao stack (Supabase WSS, Stripe…) e sem `'unsafe-inline'`/`'unsafe-eval'` em `script-src`. A montagem é a mesma do `vercel-deploy-guard` ("CSP — montagem")
- [ ] O `_headers` chegou ao `dist/` e os headers aparecem no `curl -I` do domínio real? Limites: 100 regras e 2.000 caracteres por linha (uma CSP muito longa estoura a linha e some)

O `_headers` **não se aplica a resposta gerada por código de Worker** (SSR, rota em `run_worker_first`, API), mesmo que a URL case com a regra. Nesses caminhos os headers saem do código.

### Build e source maps (5)

- [ ] Nenhum `.map` de cliente dentro do `dist/` que sobe? Tudo o que está na pasta de assets é público.
  ```ts
  // vite.config.ts
  build: { sourcemap: mode === 'production' ? 'hidden' : true }  // 'hidden' gera sem linkar (Sentry); false não gera
  ```
  Com `'hidden'`, envie os mapas ao Sentry e apague antes do deploy (`sourcemaps.filesToDeleteAfterUpload` do plugin do Sentry, ou `find dist -name '*.map' -delete` no pipeline).
- [ ] `public/.assetsignore` com `*.map` como segunda barreira? O arquivo usa o formato do `.gitignore`, e o Wrangler não envia o que casar. Ele precisa estar na raiz da pasta de assets: confira que `dist/.assetsignore` existe depois do build.
- [ ] `compatibility_date` definida? Em projeto novo é a data de hoje. Mudar a data muda comportamento do runtime: trate como mudança de versão e teste em staging.
- [ ] Bundle inicial gzipped < 250 KB e code-split por rota? (diagnóstico de bundle é do `$turbo:frontend-perf`)
- [ ] Menos de 20.000 arquivos de assets por versão (Free; 100.000 no Paid) e nenhum arquivo acima de 25 MiB?

`upload_source_maps` é outra coisa: envia os mapas do **código do Worker** para a Cloudflare montar stack trace (padrão desde o Wrangler 4.150). Esses mapas não ficam na pasta de assets. O que vaza código é `.map` de cliente dentro do `dist/`.

### Exposição: `workers.dev`, versões e previews (5)

- [ ] `"workers_dev": false` e `"preview_urls": false` explícitos em produção? Desligar um não desliga o outro, e desligar só no painel volta no próximo deploy.
- [ ] Se Version URLs ou Worker Previews ficam ligados: atrás do Cloudflare Access? São públicos por padrão e uma Version URL roda contra os recursos de **produção** (bindings e secrets). É código ainda não revisado com credencial real.
- [ ] Produção atende por domínio próprio (Custom Domain ou route), não por `*.workers.dev`? O `workers.dev` é uma zona gerenciada pela Cloudflare, tratada como site Free: as regras da sua zona não valem nela (ver "Zona").
- [ ] Staging com `X-Robots-Tag: noindex` e, de preferência, atrás do Access?
- [ ] No Supabase (Authentication → URL Configuration), nenhuma Redirect URL com curinga para `*.workers.dev`, `*.pages.dev` ou `*.vercel.app`? O `APP_URL` e a lista de CORS das Edge Functions têm só os domínios reais?

### Cache (4)

- [ ] `/assets/*` com `Cache-Control: public, max-age=31536000, immutable` no `_headers`? O padrão dos static assets é `public, max-age=0, must-revalidate`, até para arquivo com hash.
- [ ] HTML no padrão (`max-age=0, must-revalidate`)? Nenhuma regra `/*` com `Cache-Control` longo. Regras que casam o mesmo caminho somam o valor com vírgula; para trocar, remova antes com `! Cache-Control`.
- [ ] Nenhuma Cache Rule "Cache Everything" na zona alcançando rota autenticada ou API num servidor de origem? Ela guarda HTML com conteúdo de usuário e entrega a outro visitante. 🚨
- [ ] Workers Cache (`"cache": { "enabled": true }`) desligado, ou toda resposta que varia por usuário ou empresa devolve `Cache-Control: no-store` (ou `private`)? Resposta `200` sem `Cache-Control` fica 2 horas em cache. Requisição com cookie de sessão e sem header `Authorization` não é desviada. A chave do cache não inclui o hostname: SaaS que resolve a empresa pelo subdomínio entrega dado de uma empresa a outra. 🚨

Cache Rules da zona não guardam resposta gerada por Worker (o Worker roda antes do cache da zona).

### Zona: SSL/TLS, WAF e rate limit (5)

- [ ] Always Use HTTPS ligado e Minimum TLS Version em 1.2 (SSL/TLS → Edge Certificates)?
- [ ] Modo de criptografia **Full (strict)**? O modo governa duas conexões: visitante ↔ Cloudflare e Cloudflare ↔ servidor de origem. `Off` redireciona HTTPS para HTTP em qualquer hostname da zona: 🚨. `Flexible` fala HTTP entre a Cloudflare e a origem: 🚨 quando algum hostname tem servidor de origem. Num Custom Domain o Worker é a origem e esse segundo trecho não existe, mas o modo vale para a zona inteira, e basta um hostname com origem para ele importar.
- [ ] HSTS num lugar só (painel **ou** `_headers`) e só depois de HTTPS funcionar em todos os subdomínios? Com `includeSubDomains`, subdomínio sem HTTPS fica inacessível até o `max-age` vencer.
- [ ] Rate limit onde há código seu no caminho? Regra de rate limiting do WAF (plano Free: 1 regra, por IP, janela de 10 s, só caminho) ou o binding `ratelimits` do Worker (chave por usuário ou API key, não por IP; a contagem é aproximada e por localidade — limite exato pede Durable Object).
- [ ] Ninguém conta com o WAF da zona para proteger o Supabase? O navegador fala direto com `*.supabase.co`, que não passa pela sua zona. Limite de login, de OTP e de Edge Function continua no Supabase (`[auth.rate_limit]`, skill `edge-function-guard`).

O que a documentação afirma sobre o alcance das regras da zona (conferido em 2026-12-10):

- **`workers.dev` fica fora.** Todo hostname `workers.dev`, incluindo Preview URLs e Version URLs, é avaliado na "Cloudflare-managed `workers.dev` zone". A página do `workers.dev` diz que desligar o Browser Integrity Check ou criar custom rule e configuration rule na sua zona "only affects your zone". WAF, rate limiting e regras de cache são regras de zona: não alcançam esses endereços. Por isso produção desliga o `workers.dev` e os previews, ou os põe atrás do Access. Se o domínio próprio está atrás do Access e o `workers.dev` não, existe um caminho que contorna o login: 🚨.
- **Subrequisição na mesma zona pula o WAF do destino.** `fetch()` de um Worker para outro Worker em Custom Domain da mesma zona não passa pelas custom rules nem pelas managed rules do hostname de destino. Não conte com regra de WAF para fechar uma API interna: valide a chamada no Worker de destino ou use service binding.
- **O que continua sendo inferência.** Nenhuma página diz com todas as letras que `Flexible` é inofensivo num hostname servido só por Worker. A leitura acima (não há trecho Cloudflare ↔ origem) é dedução. O `cloudflare-audit` cobra Full (strict) de qualquer jeito, e o `deploy-smoke` prova que `http://` redireciona e que o HSTS chega.

### Código do Worker (8, só quando há `main`)

- [ ] Headers de segurança aplicados no código em toda resposta (o `_headers` não alcança)?
- [ ] Toda rota valida o usuário no servidor e resolve a empresa pela membership? A régua é a do `edge-function-guard`.
- [ ] Cliente do Supabase e conexão de banco criados por requisição, nunca em escopo global? Cliente global com sessão de um usuário atende a requisição do próximo.
- [ ] IP do cliente lido de `CF-Connecting-IP`, nunca de `X-Forwarded-For` (o cliente escreve nele)? Um servidor chamado pelo Worker não deve confiar no IP repassado sem autenticar o Worker.
- [ ] Rota que o Worker atende por navegação (callback de OAuth, link de e-mail) listada em `assets.run_worker_first`? Em modo SPA com `compatibility_date` de 2025-04-01 em diante, navegação não chama o Worker: devolve o `index.html`.
- [ ] Trabalho depois da resposta passa por `ctx.waitUntil()` (30 s somados por requisição) ou vai para Queue? Promise solta pode ser cancelada. Consumidor de Queue é idempotente: a entrega é pelo menos uma vez.
- [ ] `console.log` sem token, senha ou dado pessoal, e nenhum segredo em query string? O Workers Logs só mascara header com nome típico (`cookie`, e nomes contendo `auth`, `jwt`, `key`, `secret`, `token`).
- [ ] Limite de CPU por invocação (`limits.cpu_ms`) e limite de gasto da conta definidos? O limite de gasto é da conta inteira: um Worker de teste que estoura derruba o de produção (erro `1103`).

Cron Trigger: o handler é `scheduled`, o horário é UTC e, para desligar, use `"crons": []`. Apagar a chave não desliga o que já está agendado.

### Pipeline, token e rollback (6)

- [ ] Um pipeline só publica produção (GitHub Actions **ou** Workers Builds), com aprovação no Environment `production`? Os dois ligados publicam duas vezes, e um deles sem aprovação.
- [ ] `CLOUDFLARE_API_TOKEN` é token de conta (`cfat_…`) com o menor escopo possível (a conta, a zona e, se der, só o Worker) e com validade? O modelo "Edit Cloudflare Workers" também dá escrita em KV, R2 e rotas: corte o que o projeto não usa. Global API Key (`cfk_…`) nunca. (O Workers Builds só aceita token de usuário.)
- [ ] Token e `CLOUDFLARE_ACCOUNT_ID` nos secrets do Environment `production`, no `env:` do step de deploy e em mais nenhum?
- [ ] Wrangler com versão exata no `package.json` e no lockfile? Se usar a `cloudflare/wrangler-action`, fixe por SHA e informe `wranglerVersion` (as v4.1.0 e v4.1.1 da action saíram quebradas).
- [ ] As `VITE_*` de produção existem no ambiente de build (Variables do Environment no GitHub, ou Build variables do Workers Builds)? Sem elas o build passa e o app sobe sem URL do Supabase.
- [ ] Rollback escrito e ensaiado em staging: `npx wrangler rollback [<version-id>] --message "<motivo>"`? Volta só o código (até 100 versões). KV, R2, D1 e o banco do Supabase não voltam junto.

## Configuração modelo

Fonte única do `wrangler.jsonc` e do `_headers`; o `devops-ci` do saas-builder-br referencia esta skill. Não mantenha cópia em outro lugar.

### `wrangler.jsonc` — Vite (SPA)

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "<nome-do-app>",
  "compatibility_date": "<AAAA-MM-DD de hoje>",
  "assets": {
    "directory": "./dist/",
    "not_found_handling": "single-page-application"
  },
  "workers_dev": false,
  "preview_urls": false,
  "routes": [{ "pattern": "app.<seu-dominio>", "custom_domain": true }],
  "env": {
    // Worker separado (<nome-do-app>-staging). vars, bindings e secrets NÃO são herdados.
    "staging": {
      "routes": [{ "pattern": "staging.<seu-dominio>", "custom_domain": true }]
    }
  }
}
```

> `wrangler.jsonc` é o formato recomendado (recursos novos só chegam ao JSON); `wrangler.toml` continua aceito. Custom Domain de Worker exige que os nameservers do domínio estejam na Cloudflare. Com o `@cloudflare/vite-plugin`, o `directory` é dispensado e o ambiente é escolhido por `CLOUDFLARE_ENV` no build, não por `--env`.

### `public/_headers`

```txt
/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'

/assets/*
  Cache-Control: public, max-age=31536000, immutable

https://:version.:subdomain.workers.dev/*
  X-Robots-Tag: noindex
```

> Stripe no front? Acrescente `https://js.stripe.com` a `script-src`/`frame-src` e `https://api.stripe.com` a `connect-src`. Apertou a CSP de um sistema que já está no ar? Publique primeiro como `Content-Security-Policy-Report-Only`. Redirects ficam em `public/_redirects` (até 2.000 estáticos e 100 dinâmicos; rodam antes dos headers e também não valem para resposta de Worker).

### `public/.assetsignore`

```gitignore
*.map
.dev.vars*
```

### SPA + Worker (API)

Acrescente ao `wrangler.jsonc` (a forma em lista de `run_worker_first` pede Wrangler 4.20 ou mais novo):

```jsonc
  "main": "./src/worker/index.ts",
  "assets": {
    "directory": "./dist/",
    "not_found_handling": "single-page-application",
    "binding": "ASSETS",
    "run_worker_first": ["/api/*"]
  },
  "secrets": { "required": ["<NOME_DO_SECRET>"] },
  "observability": { "enabled": true }
```

Headers nas respostas do Worker:

```ts
const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store', // resposta de API não vai para cache, salvo decisão explícita na rota
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const res = await handle(request, env, ctx)
    const out = new Response(res.body, res) // cópia com headers mutáveis
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v)
    return out
  },
} satisfies ExportedHandler<Env>
```

## Next.js

- **Adaptador.** A Cloudflare recomenda o vinext como caminho padrão, mas ele está em beta (`npx vinext check` antes de adotar). O OpenNext (`@opennextjs/cloudflare`) segue documentado e atende Next 16 e o último minor do 15; Next 14 saiu do suporte. `@cloudflare/next-on-pages` foi descontinuado e arquivado: 🟡, planeje a troca.

  | Situação | Adaptador | Por quê |
  |---|---|---|
  | App novo, ou app existente em que `npx vinext check` passa limpo | vinext | É o caminho que a Cloudflare recomenda e para onde vai o investimento dela; a documentação lista `middleware.ts` e `proxy.ts` como suportados |
  | App em produção que movimenta dinheiro ou dado sensível, e o `vinext check` acusa incompatibilidade ou o time não aceita beta em produção | OpenNext | Roda o `next build` de verdade; menos diferença de comportamento em relação ao que está no ar hoje |
  | Next 14 ou mais antigo | Nenhum ainda | Suba para o Next 15 (último minor) ou 16 antes de migrar a hospedagem |
  | `@cloudflare/next-on-pages` | Trocar | Arquivado: sem correção de segurança |

  A escolha é do usuário (beta em produção é decisão de risco, não de gosto). Em qualquer das duas, ela só fecha com a prova em staging do item "Middleware".
- **Headers.** Toda página é resposta de Worker, então o `_headers` só cobre arquivo estático. Headers de segurança e CSP saem do app (`headers()` do `next.config` ou middleware). Confira com `curl -I` numa rota renderizada no servidor.
- **Middleware.** No OpenNext o runtime é só Node (remova `export const runtime = "edge"`), e o `proxy.ts` do Next 16 tem suporte experimental (desde a 1.20.3). O guia do OpenNext no site da Cloudflare ainda lista "Node.js in Middleware" (Next 15.2) como não suportado: as fontes divergem, então não confie em nenhuma tabela. Se a proteção de rota ou a CSP com nonce dependem do middleware, prove em staging que ele executa. Middleware que não roda é rota aberta. 🚨

  ```bash
  # Cada rota que o middleware protege, pedida sem sessão, tem de dar 401/403 ou redirecionar. 200 com conteúdo reprova (exit 1).
  # --dynamic confere os headers de segurança numa página renderizada no servidor, onde o _headers não vale.
  node <plugin-root>/scripts/security/deploy-smoke.mjs --url https://staging.<dominio> --staging \
    --protected /dashboard,/api/<rota-privada> --dynamic /login
  ```

  Rode de novo depois de trocar de adaptador, de subir o major do Next e de mexer no `middleware.ts`/`proxy.ts`. No pipeline, o passo fica depois do deploy de staging e antes do de produção (o `devops-ci` do saas-builder-br traz o trecho).
- **Imagens.** Em `next/image`, `remotePatterns` restrito a hosts específicos. Padrão amplo vira proxy aberto para a rede interna.
- **Banco.** Cliente criado por requisição, não global.
- `.open-next`, `.vinext/` e `.cloudflare/` no `.gitignore`. SSR costuma exigir o plano Workers Paid (o Free dá 10 ms de CPU por requisição).

## Projeto em Pages

- `_headers` e `_redirects` na pasta de saída, com a mesma ressalva: não valem para Pages Functions.
- Variáveis e secrets por ambiente (Production e Preview), definidos no painel do projeto. Segredo de produção fora do Preview.
- Deploy de preview é público por padrão. A política do Access que o painel oferece protege só os previews, não o `*.pages.dev` de produção nem o domínio próprio.
- O Minimum TLS da zona não vale para hostname do Pages.
- Indo de Pages para Workers: `_routes.json` e `_worker.js` deixam de ser excluídos dos assets (ponha no `.assetsignore`), e o domínio passa a exigir nameservers na Cloudflare.

## Migração Vercel → Cloudflare

Rode este guard **e** o `vercel-deploy-guard` enquanto os dois estiverem no ar. Guia oficial: `developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/`.

**1. Inventário do que a Vercel fazia**

| Na Vercel | Na Cloudflare |
|---|---|
| `headers` do `vercel.json` | `public/_headers` (e código, para resposta de Worker) |
| `rewrites` de SPA | `assets.not_found_handling: "single-page-application"` |
| `redirects` | `public/_redirects` |
| Env vars `VITE_*` por escopo | Variáveis do build no CI (Environment do GitHub) ou Build variables |
| Env vars de servidor | `wrangler secret put`, por ambiente |
| Deployment Protection dos previews | `preview_urls: false` ou Cloudflare Access |
| Vercel Functions (`/api/*`) | Worker (`main` + `run_worker_first`) ou Supabase Edge Function |
| Vercel Cron | Cron Triggers (`triggers.crons`, UTC) ou `pg_cron` |
| `regions` | `placement` (Smart Placement) |
| `vercel rollback` | `wrangler rollback` |
| Otimização de imagem | Cloudflare Images (cobrado por transformação) ou imagens já otimizadas no build |

**2. Antes de virar o DNS**

- Publique no Worker de staging, com domínio próprio de teste, e passe este checklist inteiro.
- Compare os headers: `curl -sI` no domínio atual (Vercel) e no de staging (Cloudflare). O que existia e sumiu é regressão.
- Se o domínio já manda HSTS, o HTTPS da Cloudflare tem de responder desde o primeiro segundo: adicione o Custom Domain e espere o certificado antes da troca.
- Supabase: acrescente o domínio novo em Authentication → URL Configuration e no `APP_URL`/CORS das Edge Functions. Se o domínio de produção não muda, nada disso muda.
- Webhook de provedor que apontava para `/api/*` na Vercel: novo endereço cadastrado e assinatura conferida no novo receptor.

**3. Depois de estável: desligar a Vercel**

A cópia antiga continua pública em `*.vercel.app`, com os headers e as variáveis de antes, e a integração Git segue publicando a cada push. Enquanto existir, é superfície de ataque.

- [ ] Domínio removido do projeto na Vercel
- [ ] Integração Git desconectada e projeto apagado (ou pausado, com prazo para apagar)
- [ ] Variáveis de ambiente do projeto apagadas (elas guardam segredo)
- [ ] `VERCEL_TOKEN` revogado; `VERCEL_*` removidos do Environment do GitHub
- [ ] `vercel.json` e `.vercel/` removidos do repositório; `*.vercel.app` fora das Redirect URLs do Supabase e do CORS
- [ ] Segredo que só existia na Vercel e não foi levado: rotacione em vez de copiar, se houver dúvida de quem teve acesso

## Saída

```
🚀 PRE-DEPLOY GUARD (Cloudflare) — <projeto>  | Modelo: <SPA | SPA+Worker | Next (OpenNext|vinext) | Pages>

✅ Aprovado: <N>/<total aplicável>
🚨 Bloqueantes: <lista>
🟡 Atenção: <lista>
☁️ Conta (cloudflare-audit): <PASS | FAIL | INCONCLUSIVO | não rodou — motivo>
🔎 Ambiente publicado (deploy-smoke em <url>): <PASS | FAIL | INCONCLUSIVO | não rodou — motivo>
❔ Não verificado: <itens de zona, token e Access que nenhum script confirmou e dependem do usuário>

🔧 Fixes priorizados:
  1. <fix mais crítico>
  2. ...

🎯 Veredito: <DEPLOY APROVADO | BLOQUEADO POR <N> itens>
```

Itens de zona, token e Access vivem na conta: rode o `cloudflare-audit` (seção "Verificação automática"). Sem o token de auditoria, peça ao usuário a saída do script rodado por ele ou a confirmação item a item, e marque como não verificado. Achado P0/P1 de qualquer um dos dois scripts entra em Bloqueantes. Não aprove o que não viu.

## Comandos úteis

```bash
# Build local e mapas (não pode listar nada)
npm run build && find dist -name '*.map'

# Valida a configuração sem publicar
npx wrangler deploy --dry-run
npx wrangler deploy --dry-run --env staging

# Nomes dos secrets (nunca os valores) e versões disponíveis para rollback
npx wrangler secret list
npx wrangler versions list

# Headers reais (após o deploy)
curl -sI https://<seu-dominio>/ | grep -iE 'content-security|strict-transport|x-frame|x-content-type|referrer|permissions'
curl -sI https://<seu-dominio>/assets/<arquivo>.js | grep -i cache-control

# Source map: tem de vir o HTML do app (fallback de SPA) ou 404. JSON do mapa é 🚨
curl -s https://<seu-dominio>/assets/<arquivo>.js.map | head -c 80

# Em produção, o endereço workers.dev não pode servir o app
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>.<subdominio>.workers.dev/

# Tudo acima de uma vez, mais rota protegida, arquivos sensíveis, CORS e cache
node <plugin-root>/scripts/security/deploy-smoke.mjs --url https://<seu-dominio> --alt-url https://<worker>.<subdominio>.workers.dev

# Conta: zona, WAF, cache, DNS, Workers, Access e tokens (só leitura)
node <plugin-root>/scripts/security/cloudflare-audit.mjs --zone <dominio-da-zona> --config wrangler.jsonc
```

Custo da conta Cloudflare (requisições de Worker, CPU, logs, R2): skill `cost-optimizer`.

## Nota para o Codex

Gerado de `saas-shield-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-shield-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
