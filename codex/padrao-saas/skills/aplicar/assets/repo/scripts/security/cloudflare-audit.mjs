#!/usr/bin/env node
/**
 * cloudflare-audit.mjs — confere pela API, SÓ COM LEITURA, o que vive no painel da Cloudflare:
 * zona (SSL/TLS, HTTPS, WAF, rate limit, cache), DNS, exposição dos Workers (workers.dev, previews,
 * domínio próprio, Access), secrets por nome e tokens da conta.
 *
 *   CLOUDFLARE_AUDIT_TOKEN=<token só leitura> node cloudflare-audit.mjs --zone exemplo.com
 *       [--root .] [--config wrangler.jsonc] [--worker <nome>]... [--staging-worker <nome>]...
 *       [--production-host app.exemplo.com]... [--staging-host staging.exemplo.com]...
 *       [--account <id>] [--skip waf,cache,dns,workers,access,tokens]
 *       [--today AAAA-MM-DD] [--json] [--report arquivo.json]
 *
 * Token: variável CLOUDFLARE_AUDIT_TOKEN (recomendado: token próprio, só leitura, com validade) ou
 * CLOUDFLARE_API_TOKEN. Nunca por argumento. Permissões de leitura usadas (nomes da tela de criação
 * de token):
 *   zona   Zone Read · Zone Settings Read · Zone WAF Read · Cache Rules Read · DNS Read
 *   conta  Workers Scripts Read · Access: Apps and Policies Read · Account API Tokens Read
 * Permissão que falta vira "não verificado" e o resultado é INCONCLUSIVO, nunca PASS. Para deixar
 * uma categoria de fora de propósito, use --skip: ela aparece no relatório como pulada.
 *
 * Workers: sem --worker, os nomes saem do wrangler.jsonc/wrangler.json (--config ou o da raiz): o
 * nome do topo é produção e cada `env.<x>` é `<nome>-<x>` (production/prod = produção; o resto,
 * staging). wrangler.toml não é lido: informe --worker e --staging-worker.
 *
 * O script só faz GET em api.cloudflare.com. Não altera nada e não imprime token, valor de secret
 * nem e-mail; de secret e de token lê só o nome. Não cobre: Pages, regras no nível da conta, Bot
 * Management, nem o conteúdo das políticas do Access (um app com política Bypass para todos não
 * protege: confira no painel).
 *
 * Severidade: P0/P1 bloqueiam (exit 1). Sem token, zona não encontrada, permissão faltando ou erro
 * de rede: INCONCLUSIVO (exit 2). exit 0 = PASS ou PASS_WITH_WARNINGS.
 *
 * Sem dependências; Node LTS com suporte (22+). Copiado sem mudança para scripts/security/ dos projetos.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const API = 'https://api.cloudflare.com/client/v4'
const BLOCKING = new Set(['P0', 'P1'])
const SEV_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 }
export const CATEGORIES = ['waf', 'cache', 'dns', 'workers', 'access', 'tokens']
const HSTS_MIN_AGE = 15552000 // 180 dias
const DAY = 86400000

export class Inconclusive extends Error {}

// ─── cliente da API (só GET) ───────────────────────────────────────────────

export function createClient({ token, fetchImpl = globalThis.fetch, base = API, timeoutMs = 15000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let calls = 0
  async function get(path) {
    for (let attempt = 0; ; attempt++) {
      calls++
      let res
      try {
        res = await fetchImpl(base + path, { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      } catch (e) {
        return { state: 'error', status: 0, result: null, info: null, message: `falha de rede (${e?.cause?.code ?? e?.name ?? 'erro'})` }
      }
      if (res.status === 429 && attempt === 0) {
        await sleep(Math.min(Number(res.headers?.get?.('retry-after')) || 2, 10) * 1000)
        continue
      }
      let body = null
      try { body = await res.json() } catch { /* resposta sem JSON */ }
      const ok = res.status >= 200 && res.status < 300 && body?.success !== false
      const state = ok ? 'ok' : res.status === 404 ? 'absent' : res.status === 401 || res.status === 403 ? 'denied' : 'error'
      const message = ok ? '' : (body?.errors ?? []).map((e) => `${e.code ?? ''} ${String(e.message ?? '').slice(0, 160)}`.trim()).join('; ') || `HTTP ${res.status}`
      return { state, status: res.status, result: body?.result ?? null, info: body?.result_info ?? null, message }
    }
  }
  // Só para endpoints que documentam page/per_page (dns_records, tokens).
  async function list(path, { perPage = 100, maxPages = 20 } = {}) {
    const out = []
    for (let page = 1; page <= maxPages; page++) {
      const r = await get(`${path}${path.includes('?') ? '&' : '?'}page=${page}&per_page=${perPage}`)
      if (r.state !== 'ok') return page === 1 ? r : { state: 'ok', status: 200, result: out, truncated: true, message: '' }
      const items = Array.isArray(r.result) ? r.result : []
      out.push(...items)
      const total = r.info?.total_pages
      if (items.length < perPage || (total && page >= total)) return { state: 'ok', status: 200, result: out, truncated: false, message: '' }
    }
    return { state: 'ok', status: 200, result: out, truncated: true, message: '' }
  }
  return { get, list, get calls() { return calls } }
}

// ─── configuração do Wrangler (JSONC) ──────────────────────────────────────

/** JSON com comentários e vírgula sobrando, como o wrangler.jsonc. */
export function parseJsonc(text) {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
    } else if (c === '"') { inString = true; out += c }
    else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n' }
    else if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++ }
    else out += c
  }
  // vírgula antes de } ou ] (fora de string: as strings já passaram intactas acima, então refaz a varredura)
  let clean = ''
  inString = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inString) {
      clean += c
      if (c === '\\') clean += out[++i] ?? ''
      else if (c === '"') inString = false
    } else if (c === '"') { inString = true; clean += c }
    else if (c === ',') {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (out[j] !== '}' && out[j] !== ']') clean += c
    } else clean += c
  }
  return JSON.parse(clean)
}

const hostOfPattern = (p) => String(p ?? '').replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').toLowerCase()

/** Unidades de deploy declaradas no wrangler.jsonc: o topo (produção) e cada `env`. */
export function readWranglerConfig(file) {
  if (/\.toml$/i.test(file)) throw new Inconclusive('wrangler.toml não é lido por este script: informe --worker e --staging-worker')
  let cfg
  try { cfg = parseJsonc(readFileSync(file, 'utf8')) } catch (e) { throw new Inconclusive(`não consegui ler ${file}: ${e.message}`) }
  if (!cfg?.name) throw new Inconclusive(`${file} não tem "name"`)
  const routesOf = (c) => (Array.isArray(c.routes) ? c.routes : c.route ? [c.route] : null)
  const unit = (c, name, role, env) => {
    const routes = routesOf(c) ?? routesOf(cfg) ?? [] // routes é herdável
    return {
      name,
      role,
      env,
      fromConfig: true,
      workersDev: c.workers_dev ?? cfg.workers_dev, // herdável
      previewUrls: c.preview_urls ?? cfg.preview_urls, // herdável
      hosts: [...new Set(routes.map((r) => hostOfPattern(typeof r === 'string' ? r : r?.pattern)).filter((h) => h && !h.includes('*')))],
      requiredSecrets: c.secrets?.required ?? [], // vars e secrets NÃO são herdados
      varNames: Object.keys(c.vars ?? {}),
    }
  }
  const units = [unit(cfg, cfg.name, 'production', null)]
  for (const [env, c] of Object.entries(cfg.env ?? {})) {
    units.push(unit(c ?? {}, c?.name ?? `${cfg.name}-${env}`, /^(production|prod)$/i.test(env) ? 'production' : 'staging', env))
  }
  return { file, units }
}

// ─── Access ────────────────────────────────────────────────────────────────

function appTargets(app) {
  const dest = Array.isArray(app?.destinations) ? app.destinations : []
  // `destinations` substitui `self_hosted_domains` quando existe
  if (dest.length) return dest.map((d) => ({ type: d.type ?? 'public', uri: d.uri, workerId: d.worker_id }))
  return [app?.domain, ...(app?.self_hosted_domains ?? [])].filter(Boolean).map((uri) => ({ type: 'public', uri }))
}

/** O destino cobre o host inteiro? Destino com caminho (ex.: host/admin) protege só o caminho. */
function coversWholeHost(uri, host) {
  const raw = String(uri ?? '').replace(/^https?:\/\//, '').toLowerCase()
  const slash = raw.indexOf('/')
  const pattern = slash === -1 ? raw : raw.slice(0, slash)
  const path = slash === -1 ? '' : raw.slice(slash)
  if (path && path !== '/' && path !== '/*') return false
  if (!pattern) return false
  if (pattern === host) return true
  if (!pattern.includes('*')) return false
  const re = new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^.]+') + '$')
  return re.test(host)
}

export function accessCoversHost(apps, host) {
  const h = String(host ?? '').toLowerCase()
  return (apps ?? []).some((app) => appTargets(app).some((t) => t.type === 'public' && coversWholeHost(t.uri, h)))
}

/** scope 'all' = produção e previews do Worker; 'preview' = só previews e Version URLs. */
export function accessCoversWorker(apps, ids, scope) {
  const idSet = new Set((ids ?? []).filter(Boolean))
  return (apps ?? []).some((app) => appTargets(app).some((t) => {
    if (t.type === 'all_workers') return true
    if (t.type === 'worker' && idSet.has(t.workerId)) return true
    if (scope === 'preview' && (t.type === 'all_preview_workers' || (t.type === 'preview_worker' && idSet.has(t.workerId)))) return true
    return false
  }))
}

// ─── regras (funções puras: recebem o que a API devolveu) ──────────────────

const finding = (id, severity, target, title, detail, fix) => ({ id, severity, target, title, detail, fix })

export function evaluateZone(zone) {
  const f = []
  if (zone.status && zone.status !== 'active') f.push(finding('zona-inativa', 'P1', zone.name, `zona com status "${zone.status}"`, 'Zona que não está ativa não recebe as proteções nem as regras configuradas.', 'Conclua a ativação da zona (nameservers) antes de apontar produção para ela.'))
  if (zone.paused === true) f.push(finding('zona-pausada', 'P1', zone.name, 'Cloudflare pausada nesta zona', 'Com a zona pausada só o DNS funciona: WAF, rate limit, TLS da borda e regras ficam desligados.', 'Reative a Cloudflare na zona (Overview → Advanced Actions).'))
  return f
}

export function evaluateZoneSettings(s, zoneName) {
  const f = []
  if (s.ssl === 'off') f.push(finding('ssl-desligado', 'P1', zoneName, 'modo de criptografia Off', 'Com Off a Cloudflare redireciona HTTPS para HTTP: sessão e senha trafegam em texto puro.', 'SSL/TLS → Overview: Full (strict).'))
  else if (s.ssl === 'flexible') f.push(finding('ssl-flexible', 'P1', zoneName, 'modo de criptografia Flexible', 'Entre a Cloudflare e um servidor de origem a conexão é HTTP. Hostname servido só por Worker não tem esse trecho, mas qualquer hostname com origem na mesma zona tem.', 'SSL/TLS → Overview: Full (strict), com certificado válido na origem.'))
  else if (s.ssl === 'full') f.push(finding('ssl-full-sem-validacao', 'P2', zoneName, 'modo de criptografia Full (sem validar o certificado da origem)', 'Full aceita qualquer certificado na origem, inclusive de um intermediário.', 'Instale um certificado válido (ou Origin CA) na origem e mude para Full (strict).'))
  if (s.always_use_https !== undefined && s.always_use_https !== 'on') f.push(finding('https-nao-forcado', 'P2', zoneName, 'Always Use HTTPS desligado', 'Requisição em http:// é atendida sem redirecionar.', 'SSL/TLS → Edge Certificates → Always Use HTTPS.'))
  if (s.min_tls_version !== undefined && Number.parseFloat(s.min_tls_version) < 1.2) f.push(finding('tls-minimo-baixo', 'P2', zoneName, `Minimum TLS Version em ${s.min_tls_version}`, 'TLS 1.0 e 1.1 têm falhas conhecidas e saíram do suporte dos navegadores.', 'SSL/TLS → Edge Certificates → Minimum TLS Version: 1.2.'))
  if (s.tls_1_3 === 'off') f.push(finding('tls13-desligado', 'P3', zoneName, 'TLS 1.3 desligado', 'Sem impacto de segurança imediato com TLS 1.2 no mínimo; 1.3 é mais rápido e tira cifras antigas.', 'SSL/TLS → Edge Certificates → TLS 1.3.'))
  if (s.development_mode === 'on') f.push(finding('modo-desenvolvimento', 'P3', zoneName, 'Development Mode ligado', 'O cache da zona está sendo ignorado (desliga sozinho em 3 horas).', 'Desligue em Caching → Configuration se não for intencional.'))
  const hsts = s.security_header?.strict_transport_security
  if (hsts?.enabled && Number(hsts.max_age) < HSTS_MIN_AGE) f.push(finding('hsts-curto', 'P3', zoneName, `HSTS do painel com max-age ${hsts.max_age}`, 'max-age curto reabre a janela de downgrade a cada expiração.', 'Use pelo menos 15552000 (180 dias); 63072000 para entrar na lista de preload.'))
  return f
}

const enabledRules = (ruleset) => (ruleset?.rules ?? []).filter((r) => r.enabled !== false)
const short = (s, n = 90) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }

/** Expressão que não restringe por caminho nem por extensão: alcança HTML e API. */
export function isBroadExpression(expression) {
  const e = String(expression ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!e || e === 'true' || e === '(true)') return true
  if (/starts_with\(\s*http\.request\.uri\.path\s*,\s*"\/"\s*\)/.test(e)) return true
  if (/http\.request\.uri\.path\s+(wildcard|matches)\s+r?"(\/\*|\^\/|\/\.\*|\.\*)"/.test(e)) return true
  return !/(http\.request\.uri|http\.request\.full_uri|raw\.http\.request\.uri|raw\.http\.request\.full_uri)/.test(e)
}

export function evaluateWaf({ ratelimit, custom }, zoneName) {
  const f = []
  if (ratelimit && enabledRules(ratelimit).length === 0) f.push(finding('sem-rate-limit-na-zona', 'P2', zoneName, 'nenhuma regra de rate limiting ativa na zona', 'Se há código seu atendendo requisição (Worker, origem), nada limita abuso por IP na borda.', 'Crie a regra em Security → WAF → Rate limiting rules (plano Free: 1 regra) ou use o binding `ratelimits` do Worker. Login e OTP continuam limitados no Supabase.'))
  const skips = custom ? enabledRules(custom).filter((r) => r.action === 'skip') : []
  if (skips.length) f.push(finding('waf-regra-skip', 'P2', zoneName, `${skips.length} regra(s) custom com ação Skip`, `Regra Skip desliga proteções para o que casar: ${skips.slice(0, 3).map((r) => `"${short(r.description || r.expression, 60)}"`).join(', ')}${skips.length > 3 ? ` +${skips.length - 3}` : ''}.`, 'Confira se cada Skip ainda é necessário e se a expressão é estreita (IP fixo, caminho exato).'))
  return f
}

export function evaluateCache({ cacheRules, pageRules }, zoneName) {
  const f = []
  for (const r of cacheRules ? enabledRules(cacheRules) : []) {
    if (r.action === 'set_cache_settings' && r.action_parameters?.cache === true && isBroadExpression(r.expression)) {
      f.push(finding('cache-rule-ampla', 'P1', zoneName, `Cache Rule torna cacheável tudo o que casa "${short(r.expression, 70)}"`, 'A regra não restringe por caminho nem por extensão: HTML e API de um servidor de origem podem ir para o cache e ser entregues a outro visitante. (Resposta gerada por Worker não passa pelo cache da zona.)', 'Restrinja a expressão a arquivos estáticos (extensão ou /assets/) ou exclua rotas autenticadas e /api.'))
    }
  }
  for (const r of pageRules ?? []) {
    if (r.status !== 'active') continue
    if ((r.actions ?? []).some((a) => a.id === 'cache_level' && a.value === 'cache_everything')) {
      const target = r.targets?.[0]?.constraint?.value ?? '?'
      f.push(finding('page-rule-cache-everything', 'P1', zoneName, `Page Rule "Cache Everything" em ${short(target, 70)}`, 'Cache Everything guarda HTML e respostas de API de um servidor de origem. Se o padrão alcança rota autenticada, um usuário recebe a página de outro.', 'Restrinja o padrão a conteúdo público e estático, ou remova a Page Rule.'))
    }
  }
  return f
}

export function evaluateDns(records, { productionHosts = [] } = {}) {
  const f = []
  const prod = new Set(productionHosts.map((h) => h.toLowerCase()))
  const open = (records ?? []).filter((r) => ['A', 'AAAA', 'CNAME'].includes(r.type) && r.proxied === false)
  for (const r of open.filter((x) => prod.has(String(x.name).toLowerCase()))) {
    f.push(finding('producao-sem-proxy', 'P2', r.name, `registro ${r.type} de produção sem proxy (DNS only)`, 'O tráfego vai direto ao destino: não passa por WAF, rate limit nem pelo TLS da Cloudflare, e o endereço de origem fica público.', 'Ligue o proxy no registro (nuvem laranja) ou use Custom Domain do Worker.'))
  }
  const others = open.filter((x) => !prod.has(String(x.name).toLowerCase()))
  if (others.length) f.push(finding('dns-sem-proxy', 'P3', `${others.length} registro(s)`, 'registros A/AAAA/CNAME sem proxy', `Não passam pelas proteções da zona: ${others.slice(0, 12).map((r) => r.name).join(', ')}${others.length > 12 ? ` +${others.length - 12}` : ''}.`, 'Confirme que cada um é intencional (e-mail, verificação de domínio, serviço que não é HTTP).'))
  return f
}

/**
 * unit: { name, role, workersDev?, previewUrls?, hosts?, requiredSecrets?, varNames? }
 * live: { subdomain: {enabled, previews_enabled}, hosts: [..], secretNames: [..] | null, ids: [..] }
 * ctx:  { apps: [..] | null, accountSubdomain, zoneProtections: number }
 */
export function evaluateWorker(unit, live, ctx = {}) {
  const f = []
  const prod = unit.role === 'production'
  const apps = ctx.apps ?? []
  const accessNote = ctx.apps ? '' : ' (Access não conferido)'
  const devUrl = ctx.accountSubdomain ? `https://${unit.name}.${ctx.accountSubdomain}.workers.dev` : `${unit.name}.<subdomínio>.workers.dev`
  const coveredAll = accessCoversWorker(apps, live.ids, 'all') || (ctx.accountSubdomain ? accessCoversHost(apps, `${unit.name}.${ctx.accountSubdomain}.workers.dev`) : false)
  const coveredPreview = coveredAll || accessCoversWorker(apps, live.ids, 'preview')

  if (live.subdomain?.enabled && !coveredAll) {
    const drift = unit.workersDev === false ? ' O arquivo de configuração diz `workers_dev: false`: foi religado pelo painel ou o deploy saiu de outra configuração.' : ''
    const behindAccess = (live.hosts ?? []).filter((h) => accessCoversHost(apps, h))
    const bypass = behindAccess.length
      ? ` ${behindAccess.join(', ')} está atrás do Access, mas este endereço não: é um caminho que contorna o login.`
      : ctx.zoneProtections > 0 ? ` As ${ctx.zoneProtections} regra(s) de WAF e rate limit da zona não valem nesse endereço.` : ''
    f.push(finding('workers-dev-publico', behindAccess.length || (prod && ctx.zoneProtections > 0) ? 'P1' : 'P2', unit.name, `${prod ? 'produção' : 'staging'} responde em ${devUrl} sem Access${accessNote}`, `O workers.dev é uma zona da Cloudflare, não a sua: regras, WAF e rate limit da sua zona não o alcançam.${bypass}${drift}`, 'Defina `"workers_dev": false` no wrangler e publique de novo; ou proteja o Worker com Cloudflare Access.'))
  }
  if (live.subdomain?.previews_enabled && !coveredPreview) {
    f.push(finding('previews-publicos', prod ? 'P1' : 'P2', unit.name, `Version URLs e previews públicos${accessNote}`, prod ? 'Cada versão enviada ganha uma URL pública que roda com os bindings e secrets de produção: é código ainda não revisado com credencial real.' : 'Qualquer pessoa com a URL abre o ambiente de staging.', 'Defina `"preview_urls": false` no wrangler e publique de novo; ou proteja os previews com Cloudflare Access.'))
  }
  if (prod && unit.fromConfig && unit.workersDev === undefined && live.subdomain && !live.subdomain.enabled) {
    f.push(finding('workers-dev-implicito', 'P3', unit.name, '`workers_dev` não está explícito na configuração', 'Hoje está desligado, mas o valor é inferido das rotas: sem a chave, uma mudança de rota pode religar.', 'Escreva `"workers_dev": false` e `"preview_urls": false` no wrangler.'))
  }
  if (prod && live.hosts && live.hosts.length === 0 && live.subdomain?.enabled) {
    f.push(finding('producao-sem-dominio-proprio', 'P2', unit.name, 'produção atende só pelo workers.dev', 'Sem Custom Domain nem route, o app não passa pela sua zona.', 'Adicione o Custom Domain em `routes` (`"custom_domain": true`) e desligue o workers.dev.'))
  }
  for (const h of unit.hosts ?? []) {
    if (live.hosts && !live.hosts.includes(h)) f.push(finding('dominio-declarado-ausente', 'P2', unit.name, `${h} está no wrangler mas não aponta para este Worker`, 'O domínio declarado não aparece nos Custom Domains nem nas routes do Worker publicado.', 'Publique de novo e confira o Custom Domain no painel do Worker.'))
  }
  if (live.secretNames) {
    const have = new Set(live.secretNames)
    const missing = (unit.requiredSecrets ?? []).filter((n) => !have.has(n))
    if (missing.length) f.push(finding('secret-obrigatorio-ausente', 'P2', unit.name, `secret obrigatório ausente: ${missing.join(', ')}`, 'Está em `secrets.required` e não existe no Worker publicado.', `npx wrangler secret put <NOME>${unit.env ? ` --env ${unit.env}` : ''}`))
    const clash = (unit.varNames ?? []).filter((n) => have.has(n))
    if (clash.length) f.push(finding('var-sobrescreve-secret', 'P1', unit.name, `\`vars\` com o mesmo nome de um secret: ${clash.join(', ')}`, 'No próximo deploy a variável substitui o secret, o secret é apagado e o valor passa a ficar em texto puro no arquivo e no painel.', 'Tire a chave de `vars`. Se o valor que está no arquivo é o segredo real, rotacione.'))
  }
  return f
}

const WRITE_GROUP = /\b(Write|Edit|Admin|Editor)$/
const TOKEN_ADMIN = /API Tokens (Write|Edit)$/

export function evaluateTokens(tokens, { today, currentId } = {}) {
  const f = []
  const info = []
  const now = Date.parse(`${today}T00:00:00Z`)
  for (const t of tokens ?? []) {
    if (t.status && t.status !== 'active') continue
    const name = short(t.name || t.id || 'sem nome', 60)
    const groups = (t.policies ?? []).filter((p) => p.effect !== 'deny').flatMap((p) => (p.permission_groups ?? []).map((g) => g.name).filter(Boolean))
    const writes = [...new Set(groups.filter((g) => WRITE_GROUP.test(g)))]
    const exp = t.expires_on ? Date.parse(t.expires_on) : null
    if (!t.expires_on) f.push(finding('token-sem-validade', 'P2', name, 'token ativo sem data de validade', 'Token que nunca expira continua valendo depois de vazar ou de a pessoa sair.', 'Recrie o token com validade (ex.: 90 dias) e registre a rotação no calendário de manutenção.'))
    else if (exp - now < 14 * DAY) f.push(finding('token-expira-logo', 'P3', name, `token expira em ${String(t.expires_on).slice(0, 10)}`, 'O deploy ou a auditoria que usa este token para de funcionar na data.', 'Rotacione antes do vencimento.'))
    if (groups.some((g) => TOKEN_ADMIN.test(g))) f.push(finding('token-cria-token', 'P1', name, 'token com escrita em API Tokens', 'Quem tiver este token cria outros tokens com qualquer permissão: equivale a acesso total à conta.', 'Recrie o token sem "API Tokens Write". Token de deploy só precisa das permissões do Worker.'))
    if (currentId && t.id === currentId && writes.length) f.push(finding('token-de-auditoria-com-escrita', 'P2', name, 'o token usado nesta auditoria tem escrita', `Grupos de escrita: ${writes.slice(0, 6).join(', ')}${writes.length > 6 ? ` +${writes.length - 6}` : ''}. Auditoria só precisa de leitura.`, 'Crie um token só leitura para CLOUDFLARE_AUDIT_TOKEN.'))
    const used = t.last_used_on ? Date.parse(t.last_used_on) : null
    const issued = t.issued_on ? Date.parse(t.issued_on) : null
    if (issued && now - issued > 90 * DAY && (!used || now - used > 90 * DAY)) f.push(finding('token-sem-uso', 'P3', name, 'token ativo sem uso há mais de 90 dias', 'Credencial parada é superfície de ataque sem benefício.', 'Revogue o token se nada mais depende dele.'))
    info.push(`token "${name}": ${writes.length ? `${writes.length} grupo(s) de escrita (${writes.slice(0, 4).join(', ')}${writes.length > 4 ? '…' : ''})` : 'só leitura'}; ${t.expires_on ? `expira em ${String(t.expires_on).slice(0, 10)}` : 'sem validade'}`)
  }
  return { findings: f, info }
}

// ─── auditoria ─────────────────────────────────────────────────────────────

const maskId = (id) => (id ? `${String(id).slice(0, 6)}…` : '?')
const enc = encodeURIComponent

export async function audit({
  token, zone: zoneName, account, units = [], productionHosts = [], stagingHosts = [], skip = [],
  today = new Date().toISOString().slice(0, 10), fetchImpl, usingDeployToken = false, sleep,
} = {}) {
  if (!token) throw new Inconclusive('defina CLOUDFLARE_AUDIT_TOKEN com um token só leitura (permissões no cabeçalho deste script)')
  if (/^cfk_/.test(token)) throw new Inconclusive('isso é uma Global API Key, não um token: crie um token só leitura para a auditoria')
  if (!zoneName) throw new Inconclusive('informe --zone <domínio da zona>')
  const skipped = new Set(skip)
  const api = createClient({ token, fetchImpl, sleep })
  const findings = []
  const checked = []
  const notVerified = []
  const info = []
  const unverified = (what, r) => notVerified.push(`${what}: ${r.state === 'denied' ? 'sem permissão' : r.message || 'erro'}${r.state === 'denied' ? ` (${r.status})` : ''}`)

  // 1. Zona
  const zr = await api.get(`/zones?name=${enc(zoneName)}`)
  if (zr.state !== 'ok') throw new Inconclusive(`não consegui ler a zona ${zoneName}: ${zr.state === 'denied' ? 'token sem "Zone Read" ou inválido' : zr.message}`)
  const zone = (zr.result ?? []).find((z) => String(z.name).toLowerCase() === zoneName.toLowerCase())
  if (!zone) throw new Inconclusive(`zona ${zoneName} não encontrada com este token (confira o nome e os recursos do token)`)
  const accountId = account ?? zone.account?.id
  findings.push(...evaluateZone(zone))
  checked.push(`zona ${zone.name}: status ${zone.status}${zone.paused ? ', pausada' : ''}, plano ${zone.plan?.name ?? '?'}`)

  // 2. Configurações da zona
  const wanted = ['ssl', 'always_use_https', 'min_tls_version', 'tls_1_3', 'security_header', 'development_mode']
  const settings = {}
  const all = await api.get(`/zones/${zone.id}/settings`)
  if (all.state === 'ok') for (const s of all.result ?? []) settings[s.id] = s.value
  for (const id of wanted) {
    if (settings[id] !== undefined) continue
    const one = await api.get(`/zones/${zone.id}/settings/${id}`)
    if (one.state === 'ok') settings[id] = one.result?.value
    else unverified(`zona: ${id}`, one)
  }
  findings.push(...evaluateZoneSettings(settings, zone.name))
  if (settings.ssl !== undefined) checked.push(`SSL/TLS: modo ${settings.ssl}; Always Use HTTPS ${settings.always_use_https ?? '?'}; TLS mínimo ${settings.min_tls_version ?? '?'}`)
  const hsts = settings.security_header?.strict_transport_security
  if (hsts) info.push(`HSTS no painel: ${hsts.enabled ? `ligado (max-age ${hsts.max_age}${hsts.include_subdomains ? ', includeSubDomains' : ''}${hsts.preload ? ', preload' : ''})` : 'desligado'}. Mande o HSTS de um lugar só (painel ou \`_headers\`) e confira o header com o deploy-smoke.`)

  // 3. WAF e rate limit
  let zoneProtections = 0
  if (skipped.has('waf')) info.push('pulado a pedido (--skip): waf')
  else {
    const phases = {}
    for (const [key, phase] of [['ratelimit', 'http_ratelimit'], ['custom', 'http_request_firewall_custom']]) {
      const r = await api.get(`/zones/${zone.id}/rulesets/phases/${phase}/entrypoint`)
      if (r.state === 'ok') phases[key] = r.result
      else if (r.state === 'absent') phases[key] = { rules: [] } // fase sem regra nenhuma
      else unverified(`WAF: fase ${phase}`, r)
    }
    findings.push(...evaluateWaf(phases, zone.name))
    const rl = enabledRules(phases.ratelimit).length
    const cr = enabledRules(phases.custom).length
    zoneProtections = rl + cr
    if (phases.ratelimit && phases.custom) checked.push(`WAF: ${cr} regra(s) custom ativa(s), ${rl} de rate limiting`)
  }

  // 4. Cache
  if (skipped.has('cache')) info.push('pulado a pedido (--skip): cache')
  else {
    const cr = await api.get(`/zones/${zone.id}/rulesets/phases/http_request_cache_settings/entrypoint`)
    const pr = await api.get(`/zones/${zone.id}/pagerules`)
    const cacheRules = cr.state === 'ok' ? cr.result : cr.state === 'absent' ? { rules: [] } : null
    const pageRules = pr.state === 'ok' ? pr.result ?? [] : pr.state === 'absent' ? [] : null
    if (!cacheRules) unverified('cache: Cache Rules', cr)
    if (!pageRules) unverified('cache: Page Rules', pr)
    findings.push(...evaluateCache({ cacheRules, pageRules }, zone.name))
    if (cacheRules && pageRules) checked.push(`cache: ${enabledRules(cacheRules).length} Cache Rule(s) e ${pageRules.filter((p) => p.status === 'active').length} Page Rule(s) ativa(s)`)
  }

  // 5. Access (antes dos Workers: a exposição depende dele)
  let apps = null
  if (skipped.has('access')) info.push('pulado a pedido (--skip): access')
  else if (!accountId) notVerified.push('Access: conta não identificada (informe --account)')
  else {
    const ar = await api.get(`/accounts/${accountId}/access/apps`)
    if (ar.state === 'ok') {
      apps = ar.result ?? []
      if ((ar.info?.total_pages ?? 1) > 1) notVerified.push(`Access: a lista veio paginada (${apps.length} de ${ar.info.total_count}); confira o restante no painel`)
      checked.push(`Access: ${apps.length} aplicação(ões)`)
    } else if (ar.state === 'absent') { apps = []; checked.push('Access: nenhuma aplicação (Zero Trust não configurado)') }
    else unverified('Access: aplicações', ar)
  }
  for (const h of stagingHosts) {
    if (apps && !accessCoversHost(apps, h)) findings.push(finding('staging-sem-access', 'P3', h, 'staging público', 'Qualquer pessoa com o endereço abre o ambiente de teste (e o código ainda não revisado).', 'Proteja o hostname com Cloudflare Access e mande `X-Robots-Tag: noindex`.'))
  }

  // 6. Workers
  const next = []
  const liveHosts = new Set()
  if (skipped.has('workers')) info.push('pulado a pedido (--skip): workers')
  else if (!units.length) notVerified.push('Workers: nenhum nome informado (use --worker, --staging-worker ou um wrangler.jsonc)')
  else if (!accountId) notVerified.push('Workers: conta não identificada (informe --account)')
  else {
    const sr = await api.get(`/accounts/${accountId}/workers/scripts`)
    const scripts = sr.state === 'ok' ? sr.result ?? [] : null
    if (!scripts) unverified('Workers: lista de scripts', sr)
    const sub = await api.get(`/accounts/${accountId}/workers/subdomain`)
    const accountSubdomain = sub.state === 'ok' ? sub.result?.subdomain : null
    const dr = await api.get(`/accounts/${accountId}/workers/domains`)
    const domains = dr.state === 'ok' ? dr.result ?? [] : null
    if (!domains) unverified('Workers: Custom Domains', dr)
    else if ((dr.info?.total_pages ?? 1) > 1) notVerified.push(`Workers: a lista de Custom Domains veio paginada (${domains.length} de ${dr.info.total_count}); confira o restante no painel`)
    const rr = await api.get(`/zones/${zone.id}/workers/routes`)
    const routes = rr.state === 'ok' ? rr.result ?? [] : null
    if (!routes) unverified('Workers: routes da zona', rr)

    for (const unit of units) {
      const script = scripts?.find((s) => s.id === unit.name)
      if (scripts && !script) { notVerified.push(`Worker ${unit.name}: não existe nesta conta (nome ou conta errados, ou ainda não publicado)`); continue }
      const sd = await api.get(`/accounts/${accountId}/workers/scripts/${enc(unit.name)}/subdomain`)
      if (sd.state !== 'ok') { unverified(`Worker ${unit.name}: workers.dev e previews`, sd); continue }
      const hosts = domains && routes
        ? [...new Set([...domains.filter((d) => d.service === unit.name).map((d) => String(d.hostname).toLowerCase()), ...routes.filter((r) => r.script === unit.name).map((r) => hostOfPattern(r.pattern)).filter((h) => h && !h.includes('*'))])]
        : null
      for (const h of hosts ?? []) liveHosts.add(h)
      let secretNames = null
      if ((unit.requiredSecrets?.length ?? 0) + (unit.varNames?.length ?? 0) > 0) {
        const sc = await api.get(`/accounts/${accountId}/workers/scripts/${enc(unit.name)}/secrets`)
        if (sc.state === 'ok') secretNames = (sc.result ?? []).map((s) => s.name).filter(Boolean) // só o nome
        else unverified(`Worker ${unit.name}: nomes dos secrets`, sc)
      }
      const live = { subdomain: sd.result ?? {}, hosts, secretNames, ids: [unit.name, script?.tag].filter(Boolean) }
      findings.push(...evaluateWorker(unit, live, { apps, accountSubdomain, zoneProtections }))
      checked.push(`Worker ${unit.name} (${unit.role === 'production' ? 'produção' : 'staging'}): workers.dev ${live.subdomain.enabled ? 'ligado' : 'desligado'}, previews ${live.subdomain.previews_enabled ? 'ligados' : 'desligados'}${hosts ? `, domínios: ${hosts.join(', ') || 'nenhum'}` : ''}`)
      if (accountSubdomain && hosts?.length) next.push(`node scripts/security/deploy-smoke.mjs --url https://${hosts[0]} --alt-url https://${unit.name}.${accountSubdomain}.workers.dev`)
    }
  }

  // 7. DNS
  if (skipped.has('dns')) info.push('pulado a pedido (--skip): dns')
  else {
    const dn = await api.list(`/zones/${zone.id}/dns_records`)
    if (dn.state === 'ok') {
      const prodHosts = [...new Set([...productionHosts, ...units.filter((u) => u.role === 'production').flatMap((u) => u.hosts ?? [])])]
      findings.push(...evaluateDns(dn.result, { productionHosts: prodHosts }))
      checked.push(`DNS: ${dn.result.length} registro(s)${dn.truncated ? ' (lista truncada)' : ''}`)
      if (dn.truncated) notVerified.push('DNS: zona com mais registros do que o script lê; confira o restante no painel')
    } else unverified('DNS: registros', dn)
  }

  // 8. Tokens
  if (skipped.has('tokens')) info.push('pulado a pedido (--skip): tokens')
  else {
    let current = await api.get('/user/tokens/verify')
    if (current.state !== 'ok' && accountId) current = await api.get(`/accounts/${accountId}/tokens/verify`)
    const currentId = current.state === 'ok' ? current.result?.id : null
    const tl = accountId ? await api.list(`/accounts/${accountId}/tokens`) : null
    // Token em uso sem validade: quando a lista da conta responde e o contém, o achado sai de lá (com o nome).
    const listed = tl?.state === 'ok' && tl.result.some((t) => t.id === currentId)
    if (current.state === 'ok' && !current.result?.expires_on && !listed) findings.push(finding('token-de-auditoria-sem-validade', 'P2', 'token em uso', 'o token usado nesta auditoria não tem validade', 'Token de auditoria fica em variável de ambiente e em CI: sem validade, um vazamento vale para sempre.', 'Recrie com validade e rotacione pelo calendário de manutenção.'))
    if (tl?.state === 'ok') {
      const ev = evaluateTokens(tl.result, { today, currentId })
      findings.push(...ev.findings)
      info.push(...ev.info)
      checked.push(`tokens da conta: ${tl.result.filter((t) => !t.status || t.status === 'active').length} ativo(s)`)
    } else if (tl) unverified('tokens da conta (validade e escopo do token de deploy)', tl)
    else notVerified.push('tokens da conta: conta não identificada (informe --account)')
  }
  if (usingDeployToken) info.push('A auditoria usou CLOUDFLARE_API_TOKEN. Prefira um token só leitura em CLOUDFLARE_AUDIT_TOKEN, para não ampliar o token de deploy.')

  findings.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.id.localeCompare(b.id))
  const blocking = findings.filter((x) => BLOCKING.has(x.severity)).length
  const verdict = blocking ? 'FAIL' : notVerified.length ? 'INCONCLUSIVE' : findings.length ? 'PASS_WITH_WARNINGS' : 'PASS'
  return { zone: zone.name, account: maskId(accountId), today, verdict, blocking, findings, checked, notVerified, info, next, hosts: [...liveHosts], apiCalls: api.calls }
}

export function format(r) {
  const icon = { FAIL: '🚨', INCONCLUSIVE: '❔', PASS_WITH_WARNINGS: '🟡', PASS: '✅' }[r.verdict]
  const lines = [`☁️ cloudflare-audit — zona ${r.zone} · conta ${r.account} · ${r.today}`, `${icon} Veredito: ${r.verdict}${r.blocking ? ` (${r.blocking} bloqueante(s))` : ''}`]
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
  if (r.checked.length) { lines.push('', '✅ Conferido pela API'); for (const c of r.checked) lines.push(`  - ${c}`) }
  if (r.notVerified.length) { lines.push('', '❔ Não verificado (resultado não pode ser PASS)'); for (const n of r.notVerified) lines.push(`  - ${n}`) }
  if (r.info.length) { lines.push('', 'ℹ️ Para sua decisão'); for (const i of r.info) lines.push(`  - ${i}`) }
  if (r.next.length) { lines.push('', '➡️ Prove por HTTP (a API diz o que está configurado; o deploy-smoke mostra o que responde)'); for (const n of r.next) lines.push(`  ${n}`) }
  lines.push('', 'Pronto quando: 0 P0/P1, nada em "não verificado" e este script sai com 0. A API não mostra o conteúdo das políticas do Access nem o que o app devolve: rode também o deploy-smoke.')
  return lines.join('\n')
}

function main(argv, env = process.env) {
  const opt = { root: '.', zone: null, account: env.CLOUDFLARE_ACCOUNT_ID || undefined, config: null, workers: [], stagingWorkers: [], productionHosts: [], stagingHosts: [], skip: [], json: false, report: null, today: undefined }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Inconclusive(`${a} pede um valor`); return v }
    if (a === '--zone') opt.zone = val()
    else if (a === '--root') opt.root = val()
    else if (a === '--account') opt.account = val()
    else if (a === '--config') opt.config = val()
    else if (a === '--worker') opt.workers.push(val())
    else if (a === '--staging-worker') opt.stagingWorkers.push(val())
    else if (a === '--production-host') opt.productionHosts.push(val().toLowerCase())
    else if (a === '--staging-host') opt.stagingHosts.push(val().toLowerCase())
    else if (a === '--skip') opt.skip.push(...val().split(',').map((s) => s.trim()).filter(Boolean))
    else if (a === '--json') opt.json = true
    else if (a === '--report') opt.report = val()
    else if (a === '--today') opt.today = val()
    else throw new Inconclusive(`opção desconhecida: ${a}`)
  }
  const bad = opt.skip.filter((s) => !CATEGORIES.includes(s))
  if (bad.length) throw new Inconclusive(`--skip aceita: ${CATEGORIES.join(', ')} (recebido: ${bad.join(', ')})`)

  let units = [...opt.workers.map((name) => ({ name, role: 'production' })), ...opt.stagingWorkers.map((name) => ({ name, role: 'staging' }))]
  const configFile = opt.config ? resolve(opt.config) : ['wrangler.jsonc', 'wrangler.json'].map((f) => join(resolve(opt.root), f)).find((f) => existsSync(f))
  if (configFile) {
    const declared = readWranglerConfig(configFile).units
    // nomes passados por argumento filtram; sem argumento, vale o arquivo inteiro
    units = units.length ? units.map((u) => ({ ...(declared.find((d) => d.name === u.name) ?? {}), ...u })) : declared
  }
  const token = env.CLOUDFLARE_AUDIT_TOKEN || env.CLOUDFLARE_API_TOKEN
  return audit({ token, zone: opt.zone, account: opt.account, units, productionHosts: opt.productionHosts, stagingHosts: opt.stagingHosts, skip: opt.skip, today: opt.today, usingDeployToken: !env.CLOUDFLARE_AUDIT_TOKEN && !!env.CLOUDFLARE_API_TOKEN }).then((r) => {
    if (opt.report) writeFileSync(opt.report, JSON.stringify(r, null, 2) + '\n')
    process.stdout.write((opt.json ? JSON.stringify(r, null, 2) : format(r)) + '\n')
    return r.verdict === 'FAIL' ? 1 : r.verdict === 'INCONCLUSIVE' ? 2 : 0
  })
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
