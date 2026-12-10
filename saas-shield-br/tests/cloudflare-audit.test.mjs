// Testes do scripts/security/cloudflare-audit.mjs (zona, WAF, cache, DNS, Workers, Access, tokens).
// Rodar: node --test saas-shield-br/tests/*.test.mjs
// 100% local: a API da Cloudflare é substituída por um fetch falso. Nada vai à rede.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Inconclusive, accessCoversHost, accessCoversWorker, audit, createClient, evaluateCache, evaluateDns,
  evaluateTokens, evaluateWaf, evaluateWorker, evaluateZoneSettings, format, isBroadExpression,
  parseJsonc, readWranglerConfig,
} from '../scripts/security/cloudflare-audit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'scripts', 'security', 'cloudflare-audit.mjs')
const TODAY = '2026-12-10'
// Valor falso, montado em pedaços para não parecer credencial a nenhum scanner.
const TOKEN = ['cfat', 'Zz99Yy88'.repeat(5)].join('_')
const ACC = 'acc0123456789'
const ids = (list) => list.map((f) => f.id)

const reply = (status, body, headers = {}) => ({ status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body })

/** routes: { '/caminho[?query]': { result, info } | { status, body } | (url) => ... } */
function fakeApi(routes) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, method: init?.method, auth: init?.headers?.Authorization })
    const u = new URL(url)
    const path = u.pathname.replace('/client/v4', '')
    let hit = routes[path + u.search] ?? routes[path]
    if (typeof hit === 'function') hit = hit(u)
    if (!hit) return reply(404, { success: false, errors: [{ code: 10007, message: 'not found' }], result: null })
    if (hit.status) return reply(hit.status, hit.body ?? { success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null })
    return reply(200, { success: true, errors: [], result: hit.result, result_info: hit.info })
  }
  return { impl, calls }
}

const setting = (id, value) => ({ id, value })

/** Conta saudável: zona em Full (strict), Workers sem workers.dev, um token com validade. */
function healthy(over = {}) {
  return {
    '/zones': { result: [{ id: 'z1', name: 'exemplo.com', status: 'active', paused: false, account: { id: ACC }, plan: { name: 'Free Website' } }] },
    '/zones/z1/settings': { result: [
      setting('ssl', 'strict'), setting('always_use_https', 'on'), setting('min_tls_version', '1.2'), setting('tls_1_3', 'on'),
      setting('development_mode', 'off'), setting('security_header', { strict_transport_security: { enabled: false, max_age: 0 } }),
    ] },
    '/zones/z1/rulesets/phases/http_ratelimit/entrypoint': { result: { rules: [{ id: 'r1', action: 'block', enabled: true, expression: '(http.request.uri.path eq "/api/login")' }] } },
    '/zones/z1/rulesets/phases/http_request_firewall_custom/entrypoint': { result: { rules: [] } },
    '/zones/z1/pagerules': { result: [] },
    [`/accounts/${ACC}/access/apps`]: { result: [] },
    [`/accounts/${ACC}/workers/scripts`]: { result: [{ id: 'app', tag: 'tag-app' }, { id: 'app-staging', tag: 'tag-stg' }] },
    [`/accounts/${ACC}/workers/subdomain`]: { result: { subdomain: 'minhaconta' } },
    [`/accounts/${ACC}/workers/domains`]: { result: [{ service: 'app', hostname: 'app.exemplo.com' }, { service: 'app-staging', hostname: 'staging.exemplo.com' }] },
    '/zones/z1/workers/routes': { result: [] },
    [`/accounts/${ACC}/workers/scripts/app/subdomain`]: { result: { enabled: false, previews_enabled: false } },
    [`/accounts/${ACC}/workers/scripts/app-staging/subdomain`]: { result: { enabled: false, previews_enabled: false } },
    '/zones/z1/dns_records': { result: [{ type: 'A', name: 'app.exemplo.com', proxied: true }] },
    '/user/tokens/verify': { status: 401 },
    [`/accounts/${ACC}/tokens/verify`]: { result: { id: 'tok-audit', status: 'active', expires_on: '2027-03-01T00:00:00Z' } },
    [`/accounts/${ACC}/tokens`]: { result: [
      { id: 'tok-audit', name: 'auditoria', status: 'active', expires_on: '2027-03-01T00:00:00Z', issued_on: '2026-12-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: [{ effect: 'allow', permission_groups: [{ name: 'Zone Read' }, { name: 'DNS Read' }] }] },
    ] },
    ...over,
  }
}

const UNITS = [
  { name: 'app', role: 'production', fromConfig: true, workersDev: false, previewUrls: false, hosts: ['app.exemplo.com'], requiredSecrets: [], varNames: [] },
  { name: 'app-staging', role: 'staging', fromConfig: true, workersDev: false, previewUrls: false, hosts: ['staging.exemplo.com'], requiredSecrets: [], varNames: [] },
]

const run = (routes, opts = {}) => {
  const api = fakeApi(routes)
  return audit({ token: TOKEN, zone: 'exemplo.com', units: UNITS, today: TODAY, fetchImpl: api.impl, sleep: async () => {}, ...opts }).then((r) => ({ r, calls: api.calls }))
}

// ─── wrangler.jsonc ────────────────────────────────────────────────────────

test('parseJsonc aceita comentários e vírgula sobrando, sem estragar strings', () => {
  const cfg = parseJsonc(`{
    // comentário de linha
    "name": "app", /* bloco */
    "url": "https://exemplo.com/a//b", // barra dupla dentro de string fica
    "lista": [1, 2,],
    "texto": "vírgula, } dentro de string",
  }`)
  assert.equal(cfg.name, 'app')
  assert.equal(cfg.url, 'https://exemplo.com/a//b')
  assert.deepEqual(cfg.lista, [1, 2])
  assert.equal(cfg.texto, 'vírgula, } dentro de string')
})

test('readWranglerConfig: topo é produção, env vira <nome>-<env>, vars e secrets não são herdados', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-audit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'wrangler.jsonc')
  writeFileSync(file, `{
    "name": "app",
    "workers_dev": false,
    "routes": [{ "pattern": "app.exemplo.com", "custom_domain": true }],
    "vars": { "APP_URL": "https://app.exemplo.com" },
    "secrets": { "required": ["WEBHOOK_SECRET"] },
    "env": {
      "staging": { "routes": [{ "pattern": "staging.exemplo.com/*" }], "preview_urls": true },
      "production": {}
    }
  }`)
  const { units } = readWranglerConfig(file)
  assert.deepEqual(units.map((u) => [u.name, u.role]), [['app', 'production'], ['app-staging', 'staging'], ['app-production', 'production']])
  assert.deepEqual(units[0].requiredSecrets, ['WEBHOOK_SECRET'])
  assert.deepEqual(units[1].requiredSecrets, [], 'secrets não são herdados pelo ambiente')
  assert.deepEqual(units[1].varNames, [], 'vars não são herdadas pelo ambiente')
  assert.equal(units[1].workersDev, false, 'workers_dev é herdável')
  assert.equal(units[1].previewUrls, true)
  assert.deepEqual(units[1].hosts, ['staging.exemplo.com'])
  assert.deepEqual(units[2].hosts, ['app.exemplo.com'], 'routes é herdável')
})

test('wrangler.toml não é lido: INCONCLUSIVO pedindo --worker', () => {
  assert.throws(() => readWranglerConfig('wrangler.toml'), Inconclusive)
})

// ─── zona ──────────────────────────────────────────────────────────────────

test('SSL/TLS: Off e Flexible bloqueiam, Full avisa, strict passa', () => {
  const base = { always_use_https: 'on', min_tls_version: '1.2', tls_1_3: 'on' }
  assert.deepEqual(ids(evaluateZoneSettings({ ...base, ssl: 'strict' }, 'z')), [])
  assert.deepEqual(ids(evaluateZoneSettings({ ...base, ssl: 'origin_pull' }, 'z')), [])
  const off = evaluateZoneSettings({ ...base, ssl: 'off' }, 'z')
  assert.deepEqual(off.map((f) => [f.id, f.severity]), [['ssl-desligado', 'P1']])
  assert.deepEqual(evaluateZoneSettings({ ...base, ssl: 'flexible' }, 'z').map((f) => [f.id, f.severity]), [['ssl-flexible', 'P1']])
  assert.deepEqual(evaluateZoneSettings({ ...base, ssl: 'full' }, 'z').map((f) => [f.id, f.severity]), [['ssl-full-sem-validacao', 'P2']])
})

test('HTTPS não forçado, TLS mínimo baixo, TLS 1.3 desligado e HSTS curto', () => {
  const f = evaluateZoneSettings({ ssl: 'strict', always_use_https: 'off', min_tls_version: '1.0', tls_1_3: 'off', development_mode: 'on', security_header: { strict_transport_security: { enabled: true, max_age: 86400 } } }, 'z')
  assert.deepEqual(ids(f).sort(), ['hsts-curto', 'https-nao-forcado', 'modo-desenvolvimento', 'tls-minimo-baixo', 'tls13-desligado'])
  assert.ok(f.every((x) => x.severity === 'P2' || x.severity === 'P3'))
})

test('isBroadExpression: sem caminho nem extensão é ampla', () => {
  assert.equal(isBroadExpression('true'), true)
  assert.equal(isBroadExpression('(http.host eq "app.exemplo.com")'), true)
  assert.equal(isBroadExpression('(starts_with(http.request.uri.path, "/"))'), true)
  assert.equal(isBroadExpression('(http.request.uri.path.extension in {"js" "css" "png"})'), false)
  assert.equal(isBroadExpression('(starts_with(http.request.uri.path, "/assets/"))'), false)
})

test('cache: Cache Rule ampla e Page Rule "Cache Everything" bloqueiam; regra de estáticos passa', () => {
  const broad = { rules: [{ action: 'set_cache_settings', enabled: true, action_parameters: { cache: true }, expression: '(http.host eq "app.exemplo.com")' }] }
  const narrow = { rules: [{ action: 'set_cache_settings', enabled: true, action_parameters: { cache: true }, expression: '(starts_with(http.request.uri.path, "/assets/"))' }] }
  const bypass = { rules: [{ action: 'set_cache_settings', enabled: true, action_parameters: { cache: false }, expression: 'true' }] }
  const off = { rules: [{ ...broad.rules[0], enabled: false }] }
  assert.deepEqual(evaluateCache({ cacheRules: broad, pageRules: [] }, 'z').map((f) => [f.id, f.severity]), [['cache-rule-ampla', 'P1']])
  assert.deepEqual(evaluateCache({ cacheRules: narrow, pageRules: [] }, 'z'), [])
  assert.deepEqual(evaluateCache({ cacheRules: bypass, pageRules: [] }, 'z'), [], 'regra que DESLIGA o cache não é achado')
  assert.deepEqual(evaluateCache({ cacheRules: off, pageRules: [] }, 'z'), [], 'regra desligada não conta')
  const page = [{ status: 'active', targets: [{ constraint: { value: 'exemplo.com/*' } }], actions: [{ id: 'cache_level', value: 'cache_everything' }] }, { status: 'disabled', targets: [], actions: [{ id: 'cache_level', value: 'cache_everything' }] }]
  assert.deepEqual(evaluateCache({ cacheRules: { rules: [] }, pageRules: page }, 'z').map((f) => [f.id, f.severity]), [['page-rule-cache-everything', 'P1']])
})

test('WAF: zona sem rate limiting e regra Skip viram atenção', () => {
  assert.deepEqual(ids(evaluateWaf({ ratelimit: { rules: [] }, custom: { rules: [] } }, 'z')), ['sem-rate-limit-na-zona'])
  assert.deepEqual(ids(evaluateWaf({ ratelimit: { rules: [{ enabled: false }] }, custom: { rules: [{ action: 'skip', enabled: true, description: 'libera parceiro' }] } }, 'z')).sort(), ['sem-rate-limit-na-zona', 'waf-regra-skip'])
  assert.deepEqual(evaluateWaf({ ratelimit: { rules: [{ action: 'block' }] }, custom: { rules: [{ action: 'block' }] } }, 'z'), [])
})

test('DNS: host de produção sem proxy é P2; os demais entram numa linha só, sem expor o destino', () => {
  const records = [
    { type: 'A', name: 'app.exemplo.com', proxied: false, content: '203.0.113.7' },
    { type: 'CNAME', name: 'mail.exemplo.com', proxied: false, content: 'ghs.exemplo.net' },
    { type: 'A', name: 'www.exemplo.com', proxied: true, content: '203.0.113.8' },
    { type: 'TXT', name: 'exemplo.com', proxied: false, content: 'v=spf1 -all' },
  ]
  const f = evaluateDns(records, { productionHosts: ['app.exemplo.com'] })
  assert.deepEqual(f.map((x) => [x.id, x.severity]), [['producao-sem-proxy', 'P2'], ['dns-sem-proxy', 'P3']])
  assert.ok(!JSON.stringify(f).includes('203.0.113'), 'o endereço de origem não entra no relatório')
  assert.ok(f[1].detail.includes('mail.exemplo.com') && !f[1].detail.includes('www.exemplo.com'))
})

// ─── Access ────────────────────────────────────────────────────────────────

test('Access: host inteiro, curinga de um nível e destino só de caminho', () => {
  const apps = [
    { domain: 'staging.exemplo.com' },
    { destinations: [{ type: 'public', uri: '*.interno.exemplo.com' }], self_hosted_domains: ['ignorado.exemplo.com'] },
    { destinations: [{ type: 'public', uri: 'app.exemplo.com/admin' }] },
  ]
  assert.equal(accessCoversHost(apps, 'staging.exemplo.com'), true)
  assert.equal(accessCoversHost(apps, 'x.interno.exemplo.com'), true)
  assert.equal(accessCoversHost(apps, 'a.b.interno.exemplo.com'), false, 'curinga cobre um nível')
  assert.equal(accessCoversHost(apps, 'app.exemplo.com'), false, 'app que protege só /admin não protege o host')
  assert.equal(accessCoversHost(apps, 'ignorado.exemplo.com'), false, 'destinations substitui self_hosted_domains')
})

test('Access: destinos de Worker (all_workers, worker, previews)', () => {
  assert.equal(accessCoversWorker([{ destinations: [{ type: 'all_workers' }] }], ['app'], 'all'), true)
  assert.equal(accessCoversWorker([{ destinations: [{ type: 'worker', worker_id: 'tag-app' }] }], ['app', 'tag-app'], 'all'), true)
  assert.equal(accessCoversWorker([{ destinations: [{ type: 'worker', worker_id: 'outro' }] }], ['app'], 'all'), false)
  const previews = [{ destinations: [{ type: 'all_preview_workers' }] }]
  assert.equal(accessCoversWorker(previews, ['app'], 'preview'), true)
  assert.equal(accessCoversWorker(previews, ['app'], 'all'), false, 'proteger previews não protege a URL de produção')
})

// ─── Workers ───────────────────────────────────────────────────────────────

const prod = { name: 'app', role: 'production', fromConfig: true, workersDev: false, previewUrls: false, hosts: ['app.exemplo.com'], requiredSecrets: [], varNames: [] }
const live = (over = {}) => ({ subdomain: { enabled: false, previews_enabled: false }, hosts: ['app.exemplo.com'], secretNames: null, ids: ['app', 'tag-app'], ...over })

test('workers.dev ligado em produção: P2 sozinho, P1 quando contorna regras da zona ou o Access', () => {
  const on = live({ subdomain: { enabled: true, previews_enabled: false } })
  const semRegras = evaluateWorker(prod, on, { apps: [], accountSubdomain: 'minhaconta', zoneProtections: 0 })
  assert.deepEqual(semRegras.map((f) => [f.id, f.severity]), [['workers-dev-publico', 'P2']])
  assert.match(semRegras[0].title, /app\.minhaconta\.workers\.dev/)
  assert.match(semRegras[0].detail, /religado pelo painel/, 'config diz false e a conta diz ligado: avisa do drift')
  const comRegras = evaluateWorker(prod, on, { apps: [], accountSubdomain: 'minhaconta', zoneProtections: 3 })
  assert.equal(comRegras[0].severity, 'P1')
  const atrasDoAccess = evaluateWorker(prod, on, { apps: [{ domain: 'app.exemplo.com' }], accountSubdomain: 'minhaconta', zoneProtections: 0 })
  assert.equal(atrasDoAccess[0].severity, 'P1')
  assert.match(atrasDoAccess[0].detail, /contorna o login/)
})

test('workers.dev atrás do Access não é achado', () => {
  const on = live({ subdomain: { enabled: true, previews_enabled: true } })
  assert.deepEqual(evaluateWorker(prod, on, { apps: [{ destinations: [{ type: 'all_workers' }] }], accountSubdomain: 'minhaconta', zoneProtections: 2 }), [])
  assert.deepEqual(evaluateWorker(prod, on, { apps: [{ destinations: [{ type: 'public', uri: 'app.minhaconta.workers.dev' }, { type: 'preview_worker', worker_id: 'tag-app' }] }], accountSubdomain: 'minhaconta', zoneProtections: 2 }), [])
})

test('previews públicos: P1 em produção, P2 em staging', () => {
  const on = live({ subdomain: { enabled: false, previews_enabled: true } })
  assert.deepEqual(evaluateWorker(prod, on, { apps: [] }).map((f) => [f.id, f.severity]), [['previews-publicos', 'P1']])
  assert.deepEqual(evaluateWorker({ ...prod, role: 'staging' }, on, { apps: [] }).map((f) => [f.id, f.severity]), [['previews-publicos', 'P2']])
  assert.deepEqual(evaluateWorker(prod, on, { apps: [{ destinations: [{ type: 'all_preview_workers' }] }] }), [])
})

test('secrets por nome: obrigatório ausente e var que apaga o secret', () => {
  const unit = { ...prod, requiredSecrets: ['WEBHOOK_SECRET', 'API_KEY'], varNames: ['APP_URL', 'API_KEY'] }
  const f = evaluateWorker(unit, live({ secretNames: ['API_KEY'] }), { apps: [] })
  assert.deepEqual(f.map((x) => [x.id, x.severity]), [['secret-obrigatorio-ausente', 'P2'], ['var-sobrescreve-secret', 'P1']])
  assert.match(f[0].title, /WEBHOOK_SECRET/)
  assert.match(f[1].title, /API_KEY/)
})

test('produção só no workers.dev, domínio declarado ausente e workers_dev implícito', () => {
  const soDev = evaluateWorker({ ...prod, hosts: [] }, live({ subdomain: { enabled: true, previews_enabled: false }, hosts: [] }), { apps: [], zoneProtections: 0 })
  assert.deepEqual(ids(soDev).sort(), ['producao-sem-dominio-proprio', 'workers-dev-publico'])
  assert.deepEqual(ids(evaluateWorker(prod, live({ hosts: [] }), { apps: [] })), ['dominio-declarado-ausente'])
  assert.deepEqual(ids(evaluateWorker({ ...prod, workersDev: undefined }, live(), { apps: [] })), ['workers-dev-implicito'])
  assert.deepEqual(evaluateWorker({ name: 'app', role: 'production' }, live(), { apps: [] }), [], 'nome vindo de --worker: não há arquivo para cobrar')
})

// ─── tokens ────────────────────────────────────────────────────────────────

test('tokens: sem validade, cria token, auditoria com escrita, sem uso, expira logo', () => {
  const groups = (...names) => [{ effect: 'allow', permission_groups: names.map((name) => ({ name })) }]
  const tokens = [
    { id: 't1', name: 'deploy-prod', status: 'active', issued_on: '2026-11-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: groups('Workers Scripts Write', 'Workers Routes Write') },
    { id: 't2', name: 'faz-tudo', status: 'active', expires_on: '2027-06-01T00:00:00Z', issued_on: '2026-11-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: groups('Account API Tokens Write') },
    { id: 't3', name: 'auditoria', status: 'active', expires_on: '2026-12-15T00:00:00Z', issued_on: '2026-11-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: groups('Zone Read', 'DNS Write') },
    { id: 't4', name: 'antigo', status: 'active', expires_on: '2027-06-01T00:00:00Z', issued_on: '2026-01-01T00:00:00Z', policies: groups('Zone Read') },
    { id: 't5', name: 'revogado', status: 'disabled', policies: groups('Account API Tokens Write') },
  ]
  const { findings, info } = evaluateTokens(tokens, { today: TODAY, currentId: 't3' })
  assert.deepEqual(findings.map((f) => `${f.id}:${f.target}:${f.severity}`).sort(), [
    'token-cria-token:faz-tudo:P1',
    'token-de-auditoria-com-escrita:auditoria:P2',
    'token-expira-logo:auditoria:P3',
    'token-sem-uso:antigo:P3',
    'token-sem-validade:deploy-prod:P2',
  ])
  assert.equal(info.length, 4, 'token desativado fica de fora')
  assert.match(info[0], /deploy-prod.*2 grupo\(s\) de escrita.*sem validade/)
})

// ─── auditoria ponta a ponta (API simulada) ────────────────────────────────

test('conta saudável: PASS, só GET, sempre com o token no header e nunca na saída', async () => {
  const { r, calls } = await run(healthy())
  assert.equal(r.verdict, 'PASS', JSON.stringify(r, null, 1))
  assert.deepEqual(r.findings, [])
  assert.deepEqual(r.notVerified, [])
  assert.ok(calls.length > 10)
  assert.ok(calls.every((c) => c.method === 'GET'), 'o script só faz GET')
  assert.ok(calls.every((c) => c.auth === `Bearer ${TOKEN}`))
  assert.ok(calls.every((c) => c.url.startsWith('https://api.cloudflare.com/client/v4/')))
  const out = format(r) + JSON.stringify(r)
  assert.ok(!out.includes(TOKEN), 'o token não aparece na saída')
  assert.ok(!out.includes(ACC), 'o id da conta sai mascarado')
  assert.match(format(r), /✅ Veredito: PASS/)
  assert.match(format(r), /deploy-smoke\.mjs --url https:\/\/app\.exemplo\.com --alt-url https:\/\/app\.minhaconta\.workers\.dev/)
})

test('conta com problemas: FAIL com os bloqueantes primeiro', async () => {
  const { r } = await run(healthy({
    '/zones/z1/settings': { result: [setting('ssl', 'flexible'), setting('always_use_https', 'off'), setting('min_tls_version', '1.2'), setting('tls_1_3', 'on'), setting('development_mode', 'off'), setting('security_header', {})] },
    [`/accounts/${ACC}/workers/scripts/app/subdomain`]: { result: { enabled: true, previews_enabled: true } },
    '/zones/z1/pagerules': { result: [{ status: 'active', targets: [{ constraint: { value: 'app.exemplo.com/*' } }], actions: [{ id: 'cache_level', value: 'cache_everything' }] }] },
  }))
  assert.equal(r.verdict, 'FAIL')
  assert.deepEqual(ids(r.findings.filter((f) => f.severity === 'P1')).sort(), ['page-rule-cache-everything', 'previews-publicos', 'ssl-flexible', 'workers-dev-publico'])
  assert.equal(r.findings[0].severity, 'P1')
  assert.equal(r.blocking, 4)
  assert.match(format(r), /🚨 Bloqueantes/)
})

test('permissão faltando vira "não verificado" e o resultado é INCONCLUSIVO, nunca PASS', async () => {
  const { r } = await run(healthy({ '/zones/z1/rulesets/phases/http_ratelimit/entrypoint': { status: 403 }, [`/accounts/${ACC}/tokens`]: { status: 403 } }))
  assert.equal(r.verdict, 'INCONCLUSIVE')
  assert.equal(r.notVerified.length, 2)
  assert.match(r.notVerified.join('\n'), /http_ratelimit: sem permissão \(403\)/)
  assert.match(r.notVerified.join('\n'), /tokens da conta/)
})

test('--skip tira a categoria de propósito, e o relatório diz que ela foi pulada', async () => {
  const { r, calls } = await run(healthy({ [`/accounts/${ACC}/tokens`]: { status: 403 }, [`/accounts/${ACC}/access/apps`]: { status: 403 } }), { skip: ['tokens', 'access'] })
  assert.equal(r.verdict, 'PASS')
  assert.ok(r.info.some((i) => i.includes('pulado a pedido') && i.includes('tokens')))
  assert.ok(!calls.some((c) => c.url.includes('/tokens') || c.url.includes('/access/apps')), 'categoria pulada não é consultada')
})

test('fase sem regra nenhuma (404) é "zero regras", não "não verificado"', async () => {
  const routes = healthy()
  delete routes['/zones/z1/rulesets/phases/http_ratelimit/entrypoint']
  delete routes['/zones/z1/rulesets/phases/http_request_firewall_custom/entrypoint']
  const { r } = await run(routes)
  assert.equal(r.verdict, 'PASS_WITH_WARNINGS')
  assert.deepEqual(ids(r.findings), ['sem-rate-limit-na-zona'])
  assert.deepEqual(r.notVerified, [])
})

test('Worker que não existe na conta e zona sem Workers informados ficam como não verificado', async () => {
  const a = await run(healthy(), { units: [{ name: 'nao-existe', role: 'production' }] })
  assert.equal(a.r.verdict, 'INCONCLUSIVE')
  assert.match(a.r.notVerified[0], /nao-existe: não existe nesta conta/)
  const b = await run(healthy(), { units: [] })
  assert.match(b.r.notVerified[0], /nenhum nome informado/)
})

test('o valor do secret devolvido pela API nunca entra no resultado', async () => {
  const units = [{ ...UNITS[0], requiredSecrets: ['WEBHOOK_SECRET'], varNames: ['APP_URL'] }]
  const { r } = await run(healthy({ [`/accounts/${ACC}/workers/scripts/app/secrets`]: { result: [{ name: 'WEBHOOK_SECRET', type: 'secret_text', text: 'VALOR-QUE-NAO-PODE-VAZAR' }] } }), { units })
  assert.equal(r.verdict, 'PASS')
  assert.ok(!(format(r) + JSON.stringify(r)).includes('VALOR-QUE-NAO-PODE-VAZAR'))
})

test('token em uso sem validade: um achado só, com o nome quando a lista da conta responde', async () => {
  const semValidade = { id: 'tok-audit', status: 'active' }
  const listed = await run(healthy({
    [`/accounts/${ACC}/tokens/verify`]: { result: semValidade },
    [`/accounts/${ACC}/tokens`]: { result: [{ id: 'tok-audit', name: 'auditoria', status: 'active', issued_on: '2026-12-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: [] }] },
  }))
  assert.deepEqual(listed.r.findings.map((f) => `${f.id}:${f.target}`), ['token-sem-validade:auditoria'])
  // token de usuário auditando: não aparece na lista de tokens da conta
  const unlisted = await run(healthy({
    [`/accounts/${ACC}/tokens/verify`]: { result: semValidade },
    [`/accounts/${ACC}/tokens`]: { result: [{ id: 'outro', name: 'deploy-prod', status: 'active', expires_on: '2027-06-01T00:00:00Z', issued_on: '2026-12-01T00:00:00Z', last_used_on: '2026-12-09T00:00:00Z', policies: [] }] },
  }))
  assert.deepEqual(unlisted.r.findings.map((f) => `${f.id}:${f.target}`), ['token-de-auditoria-sem-validade:token em uso'])
  const denied = await run(healthy({ [`/accounts/${ACC}/tokens/verify`]: { result: semValidade }, [`/accounts/${ACC}/tokens`]: { status: 403 } }))
  assert.deepEqual(ids(denied.r.findings), ['token-de-auditoria-sem-validade'])
  assert.equal(denied.r.verdict, 'INCONCLUSIVE')
})

test('sem token, com Global API Key, sem zona ou zona que o token não enxerga: INCONCLUSIVO', async () => {
  await assert.rejects(audit({ zone: 'exemplo.com' }), Inconclusive)
  await assert.rejects(audit({ token: ['cfk', 'a'.repeat(40)].join('_'), zone: 'exemplo.com' }), /Global API Key/)
  await assert.rejects(audit({ token: TOKEN }), /--zone/)
  await assert.rejects(run({ '/zones': { result: [] } }), /não encontrada/)
  await assert.rejects(run({ '/zones': { status: 403 } }), /Zone Read/)
})

test('cliente: 429 é repetido uma vez; falha de rede vira erro sem detalhe sensível', async () => {
  let n = 0
  const flaky = async () => (++n === 1 ? reply(429, {}, { 'retry-after': '1' }) : reply(200, { success: true, result: { ok: 1 } }))
  const api = createClient({ token: TOKEN, fetchImpl: flaky, sleep: async () => {} })
  assert.deepEqual((await api.get('/x')).result, { ok: 1 })
  assert.equal(api.calls, 2)
  const down = createClient({ token: TOKEN, fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }) } })
  const r = await down.get('/x')
  assert.equal(r.state, 'error')
  assert.equal(r.message, 'falha de rede (ENOTFOUND)')
})

test('lista paginada: junta as páginas e para na última', async () => {
  const pages = { 1: Array.from({ length: 100 }, (_, i) => ({ id: i })), 2: [{ id: 100 }] }
  const calls = []
  const impl = async (url) => { const u = new URL(url); calls.push(u.search); return reply(200, { success: true, result: pages[u.searchParams.get('page')] ?? [], result_info: { total_pages: 2 } }) }
  const api = createClient({ token: TOKEN, fetchImpl: impl })
  const r = await api.list('/zones/z1/dns_records')
  assert.equal(r.result.length, 101)
  assert.equal(r.truncated, false)
  assert.deepEqual(calls, ['?page=1&per_page=100', '?page=2&per_page=100'])
})

// ─── CLI ───────────────────────────────────────────────────────────────────

const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } })

test('CLI sem token sai com 2 (INCONCLUSIVO) e explica o que falta', () => {
  const r = cli(['--zone', 'exemplo.com', '--worker', 'app'])
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stdout, /INCONCLUSIVO: defina CLOUDFLARE_AUDIT_TOKEN/)
})

test('CLI recusa opção desconhecida, --skip inválido e token por argumento', () => {
  assert.equal(cli(['--zone', 'exemplo.com', '--skip', 'tudo']).status, 2)
  const r = cli(['--zone', 'exemplo.com', '--token', 'abc'])
  assert.equal(r.status, 2)
  assert.match(r.stdout, /opção desconhecida: --token/)
})
