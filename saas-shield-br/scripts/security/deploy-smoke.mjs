#!/usr/bin/env node
/**
 * deploy-smoke.mjs — prova por HTTP o que um ambiente publicado responde de verdade. A configuração
 * diz o que deveria acontecer; este script mostra o que acontece. Serve para Cloudflare, Vercel ou
 * qualquer hospedagem.
 *
 *   node deploy-smoke.mjs --url https://staging.exemplo.com
 *       [--protected /api/me]...     rota de SERVIDOR que exige sessão: sem sessão tem de dar 401/403 ou redirecionar
 *       [--dynamic /api/health]...   rota respondida por código (Worker, SSR, function): headers, cache e CORS
 *       [--alt-url https://app.conta.workers.dev]...  endereço que NÃO pode servir o app (workers.dev,
 *                                    preview, cópia antiga em *.vercel.app)
 *       [--staging]                  ambiente de teste: cobra `X-Robots-Tag: noindex`
 *       [--json] [--report arquivo.json]
 *
 * O que confere:
 *   1. Headers de segurança no HTML (CSP, HSTS, anti-clickjacking, nosniff, Referrer-Policy, Permissions-Policy)
 *      e, nas rotas --dynamic, nas respostas geradas por código (onde `_headers` e `vercel.json` podem não valer).
 *   2. Rota protegida sem sessão: 200 com conteúdo é rota aberta. É a prova de que o middleware roda.
 *   3. Source maps: `<script>.map` dos scripts da página não pode devolver o mapa.
 *   4. Arquivos sensíveis: `/.env`, `/.dev.vars`, `/.git/config`, `/wrangler.jsonc` e parecidos.
 *   5. Endereço alternativo (--alt-url) servindo o app fora do domínio oficial.
 *   6. http:// redireciona para https://.
 *   7. CORS das rotas --dynamic com uma origem desconhecida.
 *   8. Cache: HTML e resposta dinâmica não podem ser cacheáveis por cache compartilhado.
 *
 * São só requisições GET, sem sessão, sem carga de ataque. Rode contra ambiente SEU (staging ou a sua
 * produção). O script nunca guarda nem imprime o corpo das respostas. Rota de tela de um SPA devolve
 * o mesmo index.html para qualquer um e não prova proteção nenhuma: em --protected vão endpoints de
 * servidor (ou páginas renderizadas no servidor).
 *
 * Severidade: P0/P1 bloqueiam (exit 1). URL que não responde, rota de prova inexistente ou resposta
 * bloqueada antes de chegar ao app: INCONCLUSIVO (exit 2). exit 0 = PASS ou PASS_WITH_WARNINGS.
 *
 * Sem dependências; Node LTS com suporte (22+). Copiado sem mudança para scripts/security/ dos projetos.
 */

import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const BLOCKING = new Set(['P0', 'P1'])
const SEV_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 }
const HSTS_MIN_AGE = 15552000 // 180 dias
const PROBE_ORIGIN = 'https://deploy-smoke.invalid'
// O workers.dev barra clientes com User-Agent padrão de biblioteca (erro 1010) antes de chegar ao Worker.
const USER_AGENT = 'Mozilla/5.0 (compatible; deploy-smoke/1.0; verificacao de seguranca do proprio dono)'
const BODY_CAP = 256 * 1024
export const SENSITIVE_PATHS = ['/.env', '/.env.local', '/.env.production', '/.dev.vars', '/.git/config', '/.git/HEAD', '/wrangler.jsonc', '/wrangler.toml', '/.npmrc', '/.vercel/project.json']

export class Inconclusive extends Error {}

const finding = (id, severity, target, title, detail, fix) => ({ id, severity, target, title, detail, fix })

// ─── HTTP (só GET, sem seguir redirect) ────────────────────────────────────

async function readCapped(res, max) {
  const reader = res.body?.getReader?.()
  if (!reader) return String((await res.text?.()) ?? '').slice(0, max)
  const chunks = []
  let size = 0
  while (size < max) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
  }
  try { await reader.cancel() } catch { /* já terminou */ }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, max).toString('utf8')
}

export function createHttp({ fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  let requests = 0
  async function get(url, headers = {}) {
    requests++
    try {
      const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers }, signal: AbortSignal.timeout(timeoutMs) })
      const h = (name) => res.headers?.get?.(name) ?? null
      return { url, status: res.status, header: h, body: await readCapped(res, BODY_CAP) }
    } catch (e) {
      return { url, status: 0, header: () => null, body: '', error: e?.cause?.code ?? e?.name ?? 'erro' }
    }
  }
  return { get, get requests() { return requests } }
}

// ─── regras (funções puras) ────────────────────────────────────────────────

export function parseCsp(value) {
  const out = new Map()
  for (const part of String(value ?? '').split(';')) {
    const [name, ...tokens] = part.trim().split(/\s+/).filter(Boolean)
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), tokens.map((t) => t.toLowerCase()))
  }
  return out
}

export const looksLikeHtml = (contentType, body) => /text\/html/i.test(contentType ?? '') || /^\s*(<!doctype html|<html)/i.test(body ?? '')

/** Cacheável por cache compartilhado (CDN, proxy)? */
export function sharedCacheable(cacheControl) {
  const cc = String(cacheControl ?? '').toLowerCase()
  if (!cc || /\b(no-store|private|no-cache)\b/.test(cc)) return false
  const age = (name) => { const m = new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(cc); return m ? Number(m[1]) : null }
  if ((age('s-maxage') ?? 0) > 0) return true
  return (age('max-age') ?? 0) > 0
}

/** kind: 'html' (documento do app) ou 'dynamic' (resposta gerada por código). */
export function evaluateHeaders(res, { kind = 'html', https = true, staging = false } = {}) {
  const f = []
  const t = new URL(res.url).pathname
  const html = kind === 'html' || looksLikeHtml(res.header('content-type'), res.body)
  const where = kind === 'dynamic' ? ' na resposta gerada por código' : ''
  const fixWhere = kind === 'dynamic'
    ? 'Aplique o header no código (wrapper do Worker, `headers()` do next.config ou middleware): `_headers` e `vercel.json` podem não valer para resposta gerada por código.'
    : 'Cloudflare: `public/_headers`. Vercel: `headers` do `vercel.json`. Next: `headers()` do next.config ou middleware.'

  const hsts = res.header('strict-transport-security')
  if (https && !hsts) f.push(finding('sem-hsts', 'P2', t, `sem Strict-Transport-Security${where}`, 'Sem HSTS, a primeira visita por http:// pode ser interceptada antes do redirect.', fixWhere))
  else if (https && hsts) {
    const m = /max-age\s*=\s*(\d+)/i.exec(hsts)
    if (!m || Number(m[1]) < HSTS_MIN_AGE) f.push(finding('hsts-curto', 'P3', t, `HSTS com max-age ${m ? m[1] : 'ausente'}`, 'max-age curto reabre a janela de downgrade a cada expiração.', 'Use pelo menos 15552000 (180 dias).'))
  }
  if ((res.header('x-content-type-options') ?? '').toLowerCase() !== 'nosniff') f.push(finding('sem-nosniff', 'P3', t, `sem X-Content-Type-Options: nosniff${where}`, 'O navegador pode interpretar um arquivo enviado como script.', fixWhere))

  if (html) {
    const cspHeader = res.header('content-security-policy')
    const csp = parseCsp(cspHeader)
    if (!cspHeader) {
      const ro = res.header('content-security-policy-report-only')
      f.push(ro
        ? finding('csp-so-report-only', 'P3', t, 'CSP só em modo report-only', 'Report-only registra a violação mas não bloqueia nada.', 'Depois de limpar os relatórios, publique como `Content-Security-Policy`.')
        : finding('sem-csp', 'P2', t, `sem Content-Security-Policy${where}`, 'Sem CSP, um XSS executa qualquer script e envia dados para qualquer destino.', fixWhere))
    } else {
      const script = csp.get('script-src') ?? csp.get('default-src') ?? []
      const strict = script.some((s) => s.startsWith("'nonce-") || s.startsWith("'sha") || s === "'strict-dynamic'")
      const weak = [script.includes("'unsafe-inline'") && !strict ? "'unsafe-inline'" : null, script.includes("'unsafe-eval'") ? "'unsafe-eval'" : null].filter(Boolean)
      if (!csp.has('script-src') && !csp.has('default-src')) weak.push('sem script-src nem default-src')
      if (weak.length) f.push(finding('csp-fraca', 'P2', t, `CSP permite ${weak.join(' e ')} em script`, 'Com isso a CSP deixa de barrar script injetado.', "Tire `'unsafe-inline'`/`'unsafe-eval'` de `script-src` (use nonce ou hash se precisar de script inline)."))
    }
    const xfo = (res.header('x-frame-options') ?? '').toLowerCase()
    const fa = csp.get('frame-ancestors')
    if (!['deny', 'sameorigin'].includes(xfo) && !fa) f.push(finding('sem-anti-clickjacking', 'P2', t, `sem X-Frame-Options nem frame-ancestors${where}`, 'A página pode ser embutida num iframe de outro site para induzir cliques.', "Mande `X-Frame-Options: DENY` e `frame-ancestors 'none'` na CSP."))
    if (!res.header('referrer-policy')) f.push(finding('sem-referrer-policy', 'P3', t, 'sem Referrer-Policy', 'A URL completa (com ids e tokens de query) vai no Referer para sites de terceiros.', 'Mande `Referrer-Policy: strict-origin-when-cross-origin`.'))
    if (!res.header('permissions-policy')) f.push(finding('sem-permissions-policy', 'P3', t, 'sem Permissions-Policy', 'Câmera, microfone e geolocalização ficam disponíveis para script injetado.', 'Mande `Permissions-Policy: camera=(), microphone=(), geolocation=()`.'))
    if (staging && !/noindex/i.test(res.header('x-robots-tag') ?? '')) f.push(finding('staging-indexavel', 'P3', t, 'staging sem X-Robots-Tag: noindex', 'O ambiente de teste pode aparecer em buscador.', 'Mande `X-Robots-Tag: noindex` em staging.'))
  }
  return f
}

export function evaluateCacheability(res, { kind }) {
  const t = new URL(res.url).pathname
  const cc = res.header('cache-control')
  if (res.status !== 200) return []
  if (kind === 'html') {
    return sharedCacheable(cc) ? [finding('html-em-cache', 'P2', t, `HTML cacheável (Cache-Control: ${cc})`, 'Um HTML antigo continua sendo servido depois do deploy (headers e scripts velhos); se a página tem conteúdo de usuário, vai para outro visitante.', 'HTML fica em `max-age=0, must-revalidate`. Cache longo só em arquivo com hash (`/assets/*`).')] : []
  }
  if (sharedCacheable(cc)) return [finding('resposta-dinamica-em-cache', 'P1', t, `resposta dinâmica cacheável (Cache-Control: ${cc})`, 'Resposta que varia por usuário ou empresa, guardada num cache compartilhado, é entregue a outra pessoa.', 'Devolva `Cache-Control: no-store` (ou `private`) em toda resposta que depende de quem chama.')]
  if (!cc) return [finding('resposta-dinamica-sem-cache-control', 'P2', t, 'resposta dinâmica sem Cache-Control', 'Sem o header, quem decide é o cache no caminho. Com o Workers Cache ligado, um 200 sem Cache-Control fica 2 horas guardado.', 'Devolva `Cache-Control: no-store` nas respostas de API.')]
  return []
}

export function evaluateCors(res) {
  const t = new URL(res.url).pathname
  const acao = res.header('access-control-allow-origin')
  const cred = (res.header('access-control-allow-credentials') ?? '').toLowerCase() === 'true'
  if (acao === PROBE_ORIGIN) {
    return [cred
      ? finding('cors-reflete-origem-com-credenciais', 'P1', t, 'CORS devolve qualquer origem e aceita credenciais', 'Qualquer site aberto no navegador do usuário lê a resposta autenticada por cookie desta rota.', 'Responda só para a lista exata de origens do ambiente; nunca reflita o header Origin.')
      : finding('cors-reflete-origem', 'P2', t, 'CORS devolve qualquer origem', 'A rota reflete o header Origin. Sem credenciais o dano é menor, mas a lista de origens não está sendo aplicada.', 'Responda só para a lista exata de origens do ambiente.')]
  }
  if (acao === '*' && cred) return [finding('cors-curinga-com-credenciais', 'P2', t, 'CORS com `*` e Allow-Credentials: true', 'O navegador recusa essa combinação, mas ela mostra uma configuração de CORS sem lista de origens.', 'Use a lista exata de origens do ambiente.')]
  return []
}

/** URLs de script da mesma origem referenciados no HTML (no máximo `max`). */
export function extractScripts(html, baseUrl, max = 6) {
  const base = new URL(baseUrl)
  const out = new Set()
  const re = /<(?:script\b[^>]*?\bsrc|link\b[^>]*?\brel=["']?modulepreload["']?[^>]*?\bhref)\s*=\s*["']?([^"'\s>]+)/gi
  for (const m of String(html ?? '').matchAll(re)) {
    let u
    try { u = new URL(m[1], base) } catch { continue }
    if (u.origin === base.origin && /\.(m?js)$/.test(u.pathname)) out.add(u.origin + u.pathname)
    if (out.size >= max) break
  }
  return [...out]
}

export const looksLikeSourceMap = (body) => /^\s*\{/.test(body ?? '') && /"version"\s*:\s*\d/.test(body) && /"(sources|mappings|sourcesContent)"\s*:/.test(body)

/** O corpo tem a cara do arquivo pedido? (devolve true/false; o conteúdo nunca sai daqui) */
export function sensitiveSignature(path, body) {
  const b = String(body ?? '')
  if (/\.git\/config$/.test(path)) return /\[(core|remote|branch)\b/.test(b)
  if (/\.git\/HEAD$/.test(path)) return /^ref:\s*refs\//.test(b) || /^[0-9a-f]{40}\s*$/.test(b)
  if (/\.env|\.dev\.vars/.test(path)) return /^\s*(export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=/m.test(b)
  if (/wrangler\.(jsonc|toml)$/.test(path)) return /compatibility_date|"?main"?\s*[:=]|"?name"?\s*[:=]/.test(b)
  if (/\.npmrc$/.test(path)) return /_authToken|registry\s*=/.test(b)
  if (/project\.json$/.test(path)) return /"(projectId|orgId)"/.test(b)
  return false
}

const isRedirect = (s) => s >= 300 && s < 400
const blockedBeforeApp = (res) => res.status === 403 && /error code:\s*1010|cf-error-code|Attention Required/i.test(res.body)

/** Rota protegida pedida sem sessão. shell = corpo do documento principal (para reconhecer o index.html do SPA). */
export function classifyProtected(res, shell) {
  const t = new URL(res.url).pathname
  if (res.status === 0) return { notVerified: `${t}: sem resposta (${res.error})` }
  if (blockedBeforeApp(res)) return { notVerified: `${t}: barrado pela borda antes de chegar ao app (403); a prova não vale` }
  if (res.status === 401 || res.status === 403) return { checked: `${t}: sem sessão responde ${res.status}` }
  if (isRedirect(res.status)) {
    const loc = res.header('location') ?? ''
    let same = false
    try { same = new URL(loc, res.url).href === new URL(res.url).href } catch { /* location inválido */ }
    return same ? { notVerified: `${t}: redireciona para si mesma (${res.status})` } : { checked: `${t}: sem sessão redireciona (${res.status})` }
  }
  if (res.status === 404 || res.status === 405) return { notVerified: `${t}: responde ${res.status} neste ambiente; escolha uma rota que exista para a prova valer` }
  if (res.status >= 500) return { notVerified: `${t}: erro ${res.status}` }
  if (res.status === 200 && shell && res.body === shell && looksLikeHtml(res.header('content-type'), res.body)) {
    return { notVerified: `${t}: devolveu o index.html do SPA. Rota de tela não prova proteção; informe um endpoint de servidor` }
  }
  return { finding: finding('rota-protegida-aberta', 'P1', t, `rota protegida responde ${res.status} sem sessão`, 'O servidor entregou conteúdo a quem não está autenticado: o middleware ou a checagem de sessão não está rodando neste ambiente.', 'Confira se o middleware/proxy executa no adaptador em uso (OpenNext, vinext) e valide a sessão no servidor em toda rota. Depois rode esta prova de novo.') }
}

export function classifyAlt(res) {
  if (res.status === 0) return { checked: `${res.url}: não responde (${res.error})` }
  if (blockedBeforeApp(res)) return { notVerified: `${res.url}: barrado pela borda (403) antes de chegar ao Worker; confira no painel se o endereço está desligado` }
  if (isRedirect(res.status) && /cloudflareaccess\.com|\/cdn-cgi\/access\//.test(res.header('location') ?? '')) return { checked: `${res.url}: atrás do Cloudflare Access` }
  if (res.status === 200 || isRedirect(res.status)) {
    return { finding: finding('endereco-alternativo-publico', 'P2', res.url, `o endereço responde ${res.status} fora do domínio oficial`, 'O app está acessível por um endereço que não passa pela sua zona (sem WAF, rate limit nem as regras do domínio) ou por uma cópia antiga com configuração antiga.', 'Cloudflare: `"workers_dev": false` e `"preview_urls": false` no wrangler, ou Access. Vercel: Deployment Protection, ou apague o projeto antigo.') }
  }
  return { checked: `${res.url}: não serve o app (${res.status})` }
}

// ─── execução ──────────────────────────────────────────────────────────────

const checkPath = (p) => { if (!/^\/[^\s]*$/.test(p)) throw new Inconclusive(`caminho inválido: ${p} (comece com /)`); return p }

export async function smoke({ url, protectedPaths = [], dynamicPaths = [], altUrls = [], staging = false, fetchImpl } = {}) {
  let base
  try { base = new URL(url) } catch { throw new Inconclusive('informe --url https://<seu-ambiente>') }
  if (!/^https?:$/.test(base.protocol)) throw new Inconclusive('--url precisa ser http:// ou https://')
  for (const a of altUrls) { try { if (!/^https?:$/.test(new URL(a).protocol)) throw new Error() } catch { throw new Inconclusive(`--alt-url inválida: ${a}`) } }
  protectedPaths.forEach(checkPath)
  dynamicPaths.forEach(checkPath)
  const https = base.protocol === 'https:'
  const http = createHttp({ fetchImpl })
  const findings = []
  const checked = []
  const notVerified = []
  const take = (r) => { if (r.finding) findings.push(r.finding); if (r.checked) checked.push(r.checked); if (r.notVerified) notVerified.push(r.notVerified) }

  // 1. Documento principal (segue até 3 redirects da mesma origem, ex.: / → /login)
  let doc = await http.get(base.href)
  for (let hop = 0; hop < 3 && isRedirect(doc.status); hop++) {
    let next
    try { next = new URL(doc.header('location') ?? '', doc.url) } catch { break }
    if (next.origin !== base.origin) break
    doc = await http.get(next.href)
  }
  if (doc.status === 0) throw new Inconclusive(`${base.href} não respondeu (${doc.error})`)
  if (blockedBeforeApp(doc)) throw new Inconclusive(`${base.href} barrou o script antes de chegar ao app (403)`)
  if (doc.status !== 200 || !looksLikeHtml(doc.header('content-type'), doc.body)) notVerified.push(`documento principal: ${new URL(doc.url).pathname} respondeu ${doc.status} sem HTML; headers do app não conferidos`)
  else {
    const before = findings.length
    findings.push(...evaluateHeaders(doc, { kind: 'html', https, staging }), ...evaluateCacheability(doc, { kind: 'html' }))
    checked.push(`headers do HTML em ${new URL(doc.url).pathname}: ${findings.length - before} achado(s)`)
  }
  const shell = doc.status === 200 ? doc.body : null

  // 2. Rotas geradas por código: headers, cache e CORS
  for (const p of dynamicPaths) {
    const res = await http.get(new URL(p, base).href, { Origin: PROBE_ORIGIN })
    if (res.status === 0 || res.status === 404 || res.status >= 500 || blockedBeforeApp(res)) { notVerified.push(`${p}: ${res.status === 0 ? `sem resposta (${res.error})` : `respondeu ${res.status}`}; headers da resposta dinâmica não conferidos`); continue }
    const before = findings.length
    findings.push(...evaluateHeaders(res, { kind: 'dynamic', https, staging: false }), ...evaluateCacheability(res, { kind: 'dynamic' }), ...evaluateCors(res))
    checked.push(`resposta dinâmica ${p} (${res.status}): ${findings.length - before} achado(s)`)
  }

  // 3. Rotas protegidas sem sessão
  for (const p of protectedPaths) {
    const res = await http.get(new URL(p, base).href)
    take(classifyProtected(res, shell))
    if (res.status === 200) findings.push(...evaluateCacheability(res, { kind: 'dynamic' }).filter((x) => x.id === 'resposta-dinamica-em-cache'))
  }

  // 4. Source maps dos scripts da página
  const scripts = shell ? extractScripts(shell, doc.url) : []
  let maps = 0
  for (const s of scripts) {
    const res = await http.get(`${s}.map`)
    if (res.status === 200 && looksLikeSourceMap(res.body)) { maps++; findings.push(finding('source-map-publico', 'P1', new URL(s).pathname + '.map', 'source map público', 'O mapa devolve o código-fonte original do front (nomes, comentários, rotas internas).', 'Gere com `sourcemap: "hidden"`, envie ao Sentry e apague os `.map` antes do deploy; `.assetsignore` com `*.map` na Cloudflare.')) }
  }
  if (scripts.length) checked.push(`source maps: ${scripts.length} script(s) testado(s), ${maps} mapa(s) público(s)`)
  else if (shell) notVerified.push('source maps: nenhum <script src> da mesma origem no HTML para testar')

  // 5. Arquivos sensíveis
  let exposed = 0
  for (const p of SENSITIVE_PATHS) {
    const res = await http.get(new URL(p, base).href)
    if (res.status !== 200 || !res.body || looksLikeHtml(res.header('content-type'), res.body)) continue
    exposed++
    findings.push(sensitiveSignature(p, res.body)
      ? finding('arquivo-sensivel-publico', 'P0', p, 'arquivo de configuração ou segredo servido publicamente', 'O conteúdo tem o formato do arquivo real. Trate todo segredo que estiver nele como vazado.', 'Tire o arquivo da pasta publicada, rotacione os segredos e rode o secret-scan no histórico.')
      : finding('resposta-inesperada-em-caminho-sensivel', 'P2', p, 'o caminho responde 200 com conteúdo que não é HTML', 'Não tem o formato do arquivo esperado, mas algo está sendo servido nesse caminho.', 'Abra o caminho e confirme o que é; arquivos com ponto não deveriam estar na pasta publicada.'))
  }
  checked.push(`arquivos sensíveis: ${SENSITIVE_PATHS.length} caminho(s) testado(s), ${exposed} respondendo`)

  // 6. Endereços que não podem servir o app
  for (const a of altUrls) take(classifyAlt(await http.get(a)))

  // 7. http → https
  if (https) {
    const plain = await http.get(`http://${base.host}/`)
    if (plain.status === 200) findings.push(finding('http-sem-redirect', 'P2', `http://${base.host}/`, 'o app responde em http:// sem redirecionar', 'Login e sessão podem trafegar em texto puro para quem digitar o endereço sem https.', 'Cloudflare: Always Use HTTPS na zona. Vercel redireciona sozinho em domínio próprio.'))
    else if (isRedirect(plain.status) && /^https:\/\//i.test(plain.header('location') ?? '')) checked.push('http:// redireciona para https://')
    else if (plain.status === 0) checked.push(`http:// não responde (${plain.error})`)
    else notVerified.push(`http://: respondeu ${plain.status} sem redirecionar para https://`)
  } else notVerified.push('a URL informada é http://: HSTS e redirect para https não foram conferidos')

  findings.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.id.localeCompare(b.id))
  const blocking = findings.filter((x) => BLOCKING.has(x.severity)).length
  const verdict = blocking ? 'FAIL' : notVerified.length ? 'INCONCLUSIVE' : findings.length ? 'PASS_WITH_WARNINGS' : 'PASS'
  const notRun = [protectedPaths.length ? null : 'rota protegida sem sessão (--protected)', dynamicPaths.length ? null : 'headers, cache e CORS de resposta gerada por código (--dynamic)', altUrls.length ? null : 'endereço alternativo (--alt-url)'].filter(Boolean)
  return { url: base.href, verdict, blocking, findings, checked, notVerified, notRun, requests: http.requests }
}

export function format(r) {
  const icon = { FAIL: '🚨', INCONCLUSIVE: '❔', PASS_WITH_WARNINGS: '🟡', PASS: '✅' }[r.verdict]
  const lines = [`🔎 deploy-smoke — ${r.url} · ${r.requests} requisições GET`, `${icon} Veredito: ${r.verdict}${r.blocking ? ` (${r.blocking} bloqueante(s))` : ''}`]
  const show = (title, list) => {
    if (!list.length) return
    lines.push('', title)
    for (const f of list) {
      lines.push(`  - [${f.severity}] ${f.target} — ${f.title} (${f.id})`)
      lines.push(`      ${f.detail}`)
      lines.push(`      Como corrigir: ${f.fix}`)
    }
  }
  show('🚨 Bloqueantes (P0/P1)', r.findings.filter((f) => BLOCKING.has(f.severity)))
  show('🟡 Atenção (P2/P3)', r.findings.filter((f) => !BLOCKING.has(f.severity)))
  if (r.checked.length) { lines.push('', '✅ Conferido'); for (const c of r.checked) lines.push(`  - ${c}`) }
  if (r.notVerified.length) { lines.push('', '❔ Não verificado (resultado não pode ser PASS)'); for (const n of r.notVerified) lines.push(`  - ${n}`) }
  if (r.notRun.length) { lines.push('', '➖ Provas que não rodaram (faltou o argumento)'); for (const n of r.notRun) lines.push(`  - ${n}`) }
  lines.push('', 'Pronto quando: 0 P0/P1, nada em "não verificado" e as provas que o projeto precisa rodaram. App com servidor (Worker, SSR, Next) pede --protected e --dynamic.')
  return lines.join('\n')
}

async function main(argv) {
  const opt = { url: null, protectedPaths: [], dynamicPaths: [], altUrls: [], staging: false, json: false, report: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Inconclusive(`${a} pede um valor`); return v }
    const many = () => val().split(',').map((s) => s.trim()).filter(Boolean)
    if (a === '--url') opt.url = val()
    else if (a === '--protected') opt.protectedPaths.push(...many())
    else if (a === '--dynamic') opt.dynamicPaths.push(...many())
    else if (a === '--alt-url') opt.altUrls.push(...many())
    else if (a === '--staging') opt.staging = true
    else if (a === '--json') opt.json = true
    else if (a === '--report') opt.report = val()
    else throw new Inconclusive(`opção desconhecida: ${a}`)
  }
  if (!opt.url) throw new Inconclusive('informe --url https://<seu-ambiente>')
  const r = await smoke(opt)
  if (opt.report) writeFileSync(opt.report, JSON.stringify(r, null, 2) + '\n')
  process.stdout.write((opt.json ? JSON.stringify(r, null, 2) : format(r)) + '\n')
  return r.verdict === 'FAIL' ? 1 : r.verdict === 'INCONCLUSIVE' ? 2 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exit(await main(process.argv.slice(2)))
  } catch (e) {
    if (!(e instanceof Inconclusive)) throw e
    process.stdout.write(`INCONCLUSIVO: ${e.message}\n`)
    process.exit(2)
  }
}
