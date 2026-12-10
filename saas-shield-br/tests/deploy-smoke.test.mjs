// Testes do scripts/security/deploy-smoke.mjs (headers, rota protegida, source maps, arquivos sensíveis,
// endereço alternativo, http→https, CORS, cache).
// Rodar: node --test saas-shield-br/tests/*.test.mjs
// 100% local: fetch falso e, no fim, um servidor HTTP em 127.0.0.1. Nada sai da máquina.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Inconclusive, SENSITIVE_PATHS, classifyAlt, classifyProtected, evaluateCacheability, evaluateCors,
  evaluateHeaders, extractScripts, format, looksLikeSourceMap, parseCsp, sensitiveSignature,
  sharedCacheable, smoke,
} from '../scripts/security/deploy-smoke.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'scripts', 'security', 'deploy-smoke.mjs')
const BASE = 'https://app.exemplo.com'
const ids = (list) => list.map((f) => f.id)

const GOOD = {
  'content-type': 'text/html; charset=utf-8',
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'self'; script-src 'self'; frame-ancestors 'none'",
  'cache-control': 'public, max-age=0, must-revalidate',
}
const SHELL = '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body><div id="root"></div></body></html>'

const res = (url, status, headers = {}, body = '') => ({ url, status, header: (k) => headers[k.toLowerCase()] ?? null, body })

/** routes: { 'https://host/caminho': { status, headers, body } }. O que não está no mapa responde 404. */
function fakeFetch(routes) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, method: init?.method, redirect: init?.redirect, headers: init?.headers })
    const hit = routes[url]
    if (hit?.throws) throw Object.assign(new TypeError('fetch failed'), { cause: { code: hit.throws } })
    const r = hit ?? { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' }
    return { status: r.status ?? 200, headers: { get: (k) => (r.headers ?? {})[k.toLowerCase()] ?? null }, text: async () => r.body ?? '' }
  }
  return { impl, calls }
}

const site = (over = {}) => ({
  [`${BASE}/`]: { status: 200, headers: GOOD, body: SHELL },
  'http://app.exemplo.com/': { status: 301, headers: { location: `${BASE}/` } },
  ...over,
})

// ─── regras ────────────────────────────────────────────────────────────────

test('parseCsp e sharedCacheable', () => {
  const csp = parseCsp("default-src 'self'; script-src 'self' 'nonce-abc'; FRAME-ANCESTORS 'none'")
  assert.deepEqual(csp.get('script-src'), ["'self'", "'nonce-abc'"])
  assert.ok(csp.has('frame-ancestors'))
  assert.equal(sharedCacheable('public, max-age=0, must-revalidate'), false)
  assert.equal(sharedCacheable('public, max-age=3600'), true)
  assert.equal(sharedCacheable('max-age=0, s-maxage=600'), true)
  assert.equal(sharedCacheable('private, max-age=600'), false)
  assert.equal(sharedCacheable('no-store'), false)
  assert.equal(sharedCacheable(null), false)
})

test('HTML com todos os headers não gera achado', () => {
  assert.deepEqual(evaluateHeaders(res(`${BASE}/`, 200, GOOD, SHELL)), [])
})

test('HTML sem headers: CSP, HSTS e clickjacking são P2; o resto é P3', () => {
  const f = evaluateHeaders(res(`${BASE}/`, 200, { 'content-type': 'text/html' }, SHELL), { staging: true })
  assert.deepEqual(f.map((x) => `${x.id}:${x.severity}`).sort(), [
    'sem-anti-clickjacking:P2', 'sem-csp:P2', 'sem-hsts:P2', 'sem-nosniff:P3', 'sem-permissions-policy:P3', 'sem-referrer-policy:P3', 'staging-indexavel:P3',
  ])
})

test('CSP: unsafe-inline e unsafe-eval em script são fracos; nonce salva o inline; report-only avisa', () => {
  const withCsp = (csp, extra = {}) => evaluateHeaders(res(`${BASE}/`, 200, { ...GOOD, 'content-security-policy': csp, ...extra }, SHELL))
  assert.deepEqual(ids(withCsp("default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'")), ['csp-fraca'])
  assert.deepEqual(ids(withCsp("default-src 'self' 'unsafe-eval'; frame-ancestors 'none'")), ['csp-fraca'], 'sem script-src vale o default-src')
  assert.deepEqual(withCsp("script-src 'self' 'nonce-r4nd0m' 'unsafe-inline'; frame-ancestors 'none'"), [], 'com nonce o navegador ignora o unsafe-inline')
  assert.deepEqual(withCsp("default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"), [], 'unsafe-inline só em style não é achado')
  const { 'content-security-policy': _drop, ...noCsp } = GOOD
  assert.deepEqual(ids(evaluateHeaders(res(`${BASE}/`, 200, { ...noCsp, 'content-security-policy-report-only': "default-src 'self'" }, SHELL))), ['csp-so-report-only'])
  assert.deepEqual(ids(withCsp("default-src 'self'", { 'x-frame-options': null })), ['sem-anti-clickjacking'])
  assert.deepEqual(withCsp("default-src 'self'; frame-ancestors 'self'", { 'x-frame-options': null }), [], 'frame-ancestors basta')
})

test('HSTS curto é P3 e, em http://, HSTS não é cobrado', () => {
  assert.deepEqual(ids(evaluateHeaders(res(`${BASE}/`, 200, { ...GOOD, 'strict-transport-security': 'max-age=300' }, SHELL))), ['hsts-curto'])
  assert.deepEqual(evaluateHeaders(res('http://127.0.0.1:1/', 200, { ...GOOD, 'strict-transport-security': null }, SHELL), { https: false }), [])
})

test('resposta JSON gerada por código: cobra HSTS e nosniff, não cobra CSP', () => {
  const f = evaluateHeaders(res(`${BASE}/api/health`, 200, { 'content-type': 'application/json' }, '{"ok":true}'), { kind: 'dynamic' })
  assert.deepEqual(ids(f).sort(), ['sem-hsts', 'sem-nosniff'])
  assert.match(f[0].fix, /no código/)
})

test('cache: HTML cacheável é P2; resposta dinâmica cacheável é P1; sem Cache-Control é P2', () => {
  assert.deepEqual(evaluateCacheability(res(`${BASE}/`, 200, GOOD), { kind: 'html' }), [])
  assert.deepEqual(evaluateCacheability(res(`${BASE}/`, 200, { 'cache-control': 'public, max-age=3600' }), { kind: 'html' }).map((f) => `${f.id}:${f.severity}`), ['html-em-cache:P2'])
  assert.deepEqual(evaluateCacheability(res(`${BASE}/api/me`, 200, { 'cache-control': 'public, s-maxage=60' }), { kind: 'dynamic' }).map((f) => `${f.id}:${f.severity}`), ['resposta-dinamica-em-cache:P1'])
  assert.deepEqual(ids(evaluateCacheability(res(`${BASE}/api/me`, 200, {}), { kind: 'dynamic' })), ['resposta-dinamica-sem-cache-control'])
  assert.deepEqual(evaluateCacheability(res(`${BASE}/api/me`, 200, { 'cache-control': 'no-store' }), { kind: 'dynamic' }), [])
  assert.deepEqual(evaluateCacheability(res(`${BASE}/api/me`, 401, {}), { kind: 'dynamic' }), [], 'só resposta 200 conta')
})

test('CORS: origem refletida com credenciais é P1; lista fixa passa', () => {
  const probe = 'https://deploy-smoke.invalid'
  assert.deepEqual(evaluateCors(res(`${BASE}/api/x`, 200, { 'access-control-allow-origin': probe, 'access-control-allow-credentials': 'true' })).map((f) => `${f.id}:${f.severity}`), ['cors-reflete-origem-com-credenciais:P1'])
  assert.deepEqual(evaluateCors(res(`${BASE}/api/x`, 200, { 'access-control-allow-origin': probe })).map((f) => `${f.id}:${f.severity}`), ['cors-reflete-origem:P2'])
  assert.deepEqual(ids(evaluateCors(res(`${BASE}/api/x`, 200, { 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' }))), ['cors-curinga-com-credenciais'])
  assert.deepEqual(evaluateCors(res(`${BASE}/api/x`, 200, { 'access-control-allow-origin': 'https://app.exemplo.com', 'access-control-allow-credentials': 'true' })), [])
  assert.deepEqual(evaluateCors(res(`${BASE}/api/x`, 200, {})), [])
})

test('extractScripts: só scripts da mesma origem, sem query, com limite', () => {
  const html = `<script src="/assets/a.js?v=1"></script><script type=module src=/assets/b.mjs></script>
    <link rel="modulepreload" href="/assets/c.js"><script src="https://cdn.exemplo.net/x.js"></script>
    <script src="/assets/a.js"></script><link rel="stylesheet" href="/assets/s.css">`
  assert.deepEqual(extractScripts(html, `${BASE}/login`), [`${BASE}/assets/a.js`, `${BASE}/assets/b.mjs`, `${BASE}/assets/c.js`])
  assert.equal(extractScripts(html, BASE, 2).length, 2)
})

test('looksLikeSourceMap e sensitiveSignature reconhecem o formato, não o nome', () => {
  assert.equal(looksLikeSourceMap('{"version":3,"file":"a.js","sources":["../src/App.tsx"],"mappings":"AAAA"}'), true)
  assert.equal(looksLikeSourceMap(SHELL), false)
  assert.equal(looksLikeSourceMap('{"erro":"nao encontrado"}'), false)
  assert.equal(sensitiveSignature('/.env', 'CHAVE_QUALQUER=valor\n'), true)
  assert.equal(sensitiveSignature('/.dev.vars', 'export OUTRA="x"'), true)
  assert.equal(sensitiveSignature('/.env', 'nao encontrado'), false)
  assert.equal(sensitiveSignature('/.git/config', '[core]\n\trepositoryformatversion = 0'), true)
  assert.equal(sensitiveSignature('/.git/HEAD', 'ref: refs/heads/main\n'), true)
  assert.equal(sensitiveSignature('/wrangler.jsonc', '{ "name": "app", "compatibility_date": "2026-12-01" }'), true)
  assert.equal(sensitiveSignature('/.vercel/project.json', '{"projectId":"prj_x","orgId":"team_y"}'), true)
})

test('rota protegida sem sessão: 401/403/redirect passam, 200 com conteúdo é P1', () => {
  const u = `${BASE}/api/me`
  assert.match(classifyProtected(res(u, 401), SHELL).checked, /responde 401/)
  assert.match(classifyProtected(res(u, 307, { location: '/login?next=%2Fapi%2Fme' }), SHELL).checked, /redireciona \(307\)/)
  const open = classifyProtected(res(u, 200, { 'content-type': 'application/json' }, '{"email":"x"}'), SHELL)
  assert.deepEqual([open.finding.id, open.finding.severity], ['rota-protegida-aberta', 'P1'])
})

test('rota protegida: o que não prova nada fica como não verificado', () => {
  const u = `${BASE}/app/financeiro`
  assert.match(classifyProtected(res(u, 200, { 'content-type': 'text/html' }, SHELL), SHELL).notVerified, /index\.html do SPA/)
  assert.match(classifyProtected(res(u, 404), SHELL).notVerified, /responde 404/)
  assert.match(classifyProtected(res(u, 500), SHELL).notVerified, /erro 500/)
  assert.match(classifyProtected(res(u, 302, { location: u }), SHELL).notVerified, /para si mesma/)
  assert.match(classifyProtected(res(u, 403, {}, 'error code: 1010'), SHELL).notVerified, /barrado pela borda/)
  assert.match(classifyProtected({ ...res(u, 0), error: 'ENOTFOUND' }, SHELL).notVerified, /sem resposta/)
})

test('endereço alternativo: servir o app é achado; 404, Access e host que não resolve passam', () => {
  const alt = 'https://app.minhaconta.workers.dev/'
  assert.deepEqual([classifyAlt(res(alt, 200, {}, SHELL)).finding.id, classifyAlt(res(alt, 200, {}, SHELL)).finding.severity], ['endereco-alternativo-publico', 'P2'])
  assert.equal(classifyAlt(res(alt, 302, { location: '/login' })).finding.id, 'endereco-alternativo-publico')
  assert.match(classifyAlt(res(alt, 404)).checked, /não serve o app/)
  assert.match(classifyAlt(res(alt, 302, { location: 'https://time.cloudflareaccess.com/cdn-cgi/access/login/x' })).checked, /Access/)
  assert.match(classifyAlt({ ...res(alt, 0), error: 'ENOTFOUND' }).checked, /não responde/)
  assert.match(classifyAlt(res(alt, 403, {}, 'error code: 1010')).notVerified, /barrado pela borda/)
})

// ─── execução completa (fetch falso) ───────────────────────────────────────

test('ambiente em ordem: PASS, só GET, sem seguir redirect, com User-Agent próprio', async () => {
  const net = fakeFetch(site({
    [`${BASE}/api/health`]: { status: 200, headers: { ...GOOD, 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{"ok":true}' },
    [`${BASE}/api/me`]: { status: 401, headers: { 'content-type': 'application/json' }, body: '{}' },
    [`${BASE}/assets/index-abc123.js.map`]: { status: 200, headers: GOOD, body: SHELL }, // fallback de SPA: HTML, não o mapa
    [`${BASE}/.env`]: { status: 200, headers: GOOD, body: SHELL }, // idem
  }))
  const r = await smoke({ url: BASE, protectedPaths: ['/api/me'], dynamicPaths: ['/api/health'], altUrls: ['https://app.minhaconta.workers.dev/'], fetchImpl: net.impl })
  assert.equal(r.verdict, 'PASS', JSON.stringify(r, null, 1))
  assert.deepEqual(r.notRun, [])
  assert.ok(net.calls.every((c) => c.method === 'GET' && c.redirect === 'manual'))
  assert.ok(net.calls.every((c) => /deploy-smoke/.test(c.headers['User-Agent'])))
  assert.ok(net.calls.every((c) => !('Cookie' in c.headers) && !('Authorization' in c.headers)), 'a prova é sem sessão')
  assert.equal(net.calls.filter((c) => SENSITIVE_PATHS.some((p) => c.url === BASE + p)).length, SENSITIVE_PATHS.length)
  assert.match(format(r), /✅ Veredito: PASS/)
})

test('ambiente com problemas: FAIL, e o conteúdo dos arquivos não entra no relatório', async () => {
  const net = fakeFetch(site({
    [`${BASE}/`]: { status: 200, headers: { 'content-type': 'text/html' }, body: SHELL },
    [`${BASE}/api/me`]: { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' }, body: '{"email":"alguem@exemplo.com"}' },
    [`${BASE}/assets/index-abc123.js.map`]: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"version":3,"sources":["../src/SegredoDoNegocio.tsx"],"mappings":"AAAA"}' },
    [`${BASE}/.env`]: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'CHAVE_DO_PROVEDOR=VALOR-QUE-NAO-PODE-VAZAR\n' },
    'https://antigo.vercel.app/': { status: 200, headers: { 'content-type': 'text/html' }, body: SHELL },
    'http://app.exemplo.com/': { status: 200, headers: { 'content-type': 'text/html' }, body: SHELL },
  }))
  const r = await smoke({ url: BASE, protectedPaths: ['/api/me'], altUrls: ['https://antigo.vercel.app/'], fetchImpl: net.impl })
  assert.equal(r.verdict, 'FAIL')
  assert.deepEqual(r.findings.filter((f) => f.severity === 'P0' || f.severity === 'P1').map((f) => `${f.id}:${f.severity}`), [
    'arquivo-sensivel-publico:P0', 'resposta-dinamica-em-cache:P1', 'rota-protegida-aberta:P1', 'source-map-publico:P1',
  ])
  assert.ok(ids(r.findings).includes('endereco-alternativo-publico'))
  assert.ok(ids(r.findings).includes('http-sem-redirect'))
  const out = format(r) + JSON.stringify(r)
  assert.ok(!out.includes('VALOR-QUE-NAO-PODE-VAZAR'), 'valor do .env não vaza')
  assert.ok(!out.includes('alguem@exemplo.com'), 'corpo da rota não vaza')
  assert.ok(!out.includes('SegredoDoNegocio'), 'conteúdo do mapa não vaza')
})

test('prova que não vale deixa o resultado INCONCLUSIVO; prova não pedida aparece em "não rodaram"', async () => {
  const net = fakeFetch(site())
  const r = await smoke({ url: BASE, protectedPaths: ['/nao-existe'], fetchImpl: net.impl })
  assert.equal(r.verdict, 'INCONCLUSIVE')
  assert.match(r.notVerified[0], /responde 404/)
  assert.equal(r.notRun.length, 2)
  assert.match(format(r), /Provas que não rodaram/)
})

test('segue redirect da mesma origem até o HTML (/ → /login) e não sai da origem', async () => {
  const net = fakeFetch(site({
    [`${BASE}/`]: { status: 307, headers: { location: '/login' } },
    [`${BASE}/login`]: { status: 200, headers: GOOD, body: SHELL },
  }))
  const r = await smoke({ url: BASE, fetchImpl: net.impl })
  assert.equal(r.verdict, 'PASS')
  assert.match(r.checked[0], /\/login/)
  const fora = fakeFetch(site({ [`${BASE}/`]: { status: 302, headers: { location: 'https://idp.exemplo.net/login' } } }))
  const r2 = await smoke({ url: BASE, fetchImpl: fora.impl })
  assert.equal(r2.verdict, 'INCONCLUSIVE')
  assert.ok(!fora.calls.some((c) => c.url.includes('idp.exemplo.net')), 'não segue redirect para outra origem')
})

test('URL que não responde, URL inválida e caminho inválido: INCONCLUSIVO', async () => {
  await assert.rejects(smoke({ url: BASE, fetchImpl: fakeFetch({ [`${BASE}/`]: { throws: 'ENOTFOUND' } }).impl }), /não respondeu \(ENOTFOUND\)/)
  await assert.rejects(smoke({ url: 'ftp://exemplo.com' }), Inconclusive)
  await assert.rejects(smoke({ url: 'nao-e-url' }), Inconclusive)
  await assert.rejects(smoke({ url: BASE, protectedPaths: ['api/me'] }), /caminho inválido/)
  await assert.rejects(smoke({ url: BASE, altUrls: ['javascript:alert(1)'] }), /--alt-url inválida/)
})

// ─── servidor HTTP de verdade (127.0.0.1) ──────────────────────────────────

test('contra um servidor local: fetch real, leitura limitada do corpo e CLI com exit code', async (t) => {
  const big = 'x'.repeat(2 * 1024 * 1024)
  const server = createServer((req, rs) => {
    const send = (status, headers, body) => { rs.writeHead(status, headers); rs.end(body) }
    const { 'strict-transport-security': _h, ...plain } = GOOD
    if (req.url === '/') return send(200, plain, SHELL)
    if (req.url === '/api/me') return send(req.headers.cookie ? 200 : 401, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, '{}')
    if (req.url === '/api/aberta') return send(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, '{"dado":"privado"}')
    if (req.url === '/assets/index-abc123.js.map') return send(200, { 'content-type': 'application/json' }, `{"version":3,"sources":["a.ts"],"mappings":"${big}"}`)
    return send(404, { 'content-type': 'text/plain' }, 'not found')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}`

  const ok = await smoke({ url, protectedPaths: ['/api/me'] })
  assert.deepEqual(ids(ok.findings), ['source-map-publico'], 'mapa de 2 MB é reconhecido lendo só o começo')
  assert.ok(ok.checked.some((c) => /\/api\/me: sem sessão responde 401/.test(c)))
  assert.ok(ok.notVerified.some((n) => /http:\/\//.test(n)), 'em http:// o HSTS não é conferido, e o relatório diz')

  // spawn assíncrono: o servidor mora neste processo, e spawnSync o deixaria sem responder
  const cli = await new Promise((done) => {
    const child = spawn(process.execPath, [CLI, '--url', url, '--protected', '/api/aberta', '--json'])
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('close', (status) => done({ status, stdout, stderr }))
  })
  assert.equal(cli.status, 1, cli.stdout + cli.stderr)
  const json = JSON.parse(cli.stdout)
  assert.equal(json.verdict, 'FAIL')
  assert.ok(json.findings.some((f) => f.id === 'rota-protegida-aberta' && f.target === '/api/aberta'))
  assert.ok(!cli.stdout.includes('privado'))
})

test('CLI sem --url e com opção desconhecida sai com 2', () => {
  const a = spawnSync(process.execPath, [CLI], { encoding: 'utf8' })
  assert.equal(a.status, 2)
  assert.match(a.stdout, /INCONCLUSIVO: informe --url/)
  assert.equal(spawnSync(process.execPath, [CLI, '--url', BASE, '--cookie', 'x'], { encoding: 'utf8' }).status, 2)
})
