// Pure decision logic for Claudia's accounts: no `$`, no I/O, so tests can call it directly.

import { LEVELS,type Level } from './prompt'

export type Mode = 'switch' | 'wait' | 'off'

export type Settings = {
	/** switch: change accounts at the threshold; wait: one account, wait at the threshold; off: watch only */
	mode: Mode
	/** account ids by priority, first is the primary; accounts not listed follow, by name */
	order: string[]
	/** percent (1-100) at which an account counts as full */
	threshold: number
	/** go back to the primary as soon as it is free again */
	returnToPrimary: boolean
	overdrive: boolean
	fire: boolean
	autoContinue: boolean
	continueText: string
	/** lazy mode level, off for none */
	lazy: Level
	/** send the edited system prompt file */
	promptEdit: boolean
	/** give the lazy rules to subagents too */
	lazySubagents: boolean
	/** add the codebase map to the first message */
	lazyMap: boolean
	/** system prompt sections never sent */
	promptOff: string[]
	/** Claudia's row above the prompt */
	band: boolean
	/** Claudia's row in the status line */
	statusLine: boolean
	toasts: boolean
}

export const DEFAULTS: Settings = {
	mode: 'switch',
	order: [],
	threshold: 95,
	returnToPrimary: true,
	overdrive: false,
	fire: true,
	autoContinue: true,
	continueText: 'continue',
	lazy: 'full',
	promptEdit: false,
	lazySubagents: true,
	lazyMap: true,
	promptOff: [],
	band: true,
	statusLine: true,
	toasts: true,
}

/** Token files an older layout kept beside the settings, read as accounts of these names. */
export const LEGACY_ACCOUNTS = ['ultra','pro'] as const

/** Marker that only the light worker's system prompt carries. */
export const LIGHT_MARKER = 'CLAUDIA-LIGHT-WORKER'

/** The session's own login, used when no account token is present. */
export const BASE = 'session'

export type Win = { util: number; resetAt: number }

export type Usage = {
	windows: Record<string,Win>
	/** ms epoch until which the account was refused outright (429), 0 if not */
	limitedUntil: number
	/** the token file was refused by the API (401) */
	badToken: boolean
	updatedAt: number
}

export type SessionLimit = { kind: string; percentUsed: number; resetsAt?: string }

/** The engine's own last reading of the session's login, as a Usage; null when it has none. */
export function sessionUsage(limits: readonly SessionLimit[],prev: Usage | undefined,now: number): Usage | null {
	if (!limits.length) return null
	const windows: Record<string,Win> = {}
	for (const l of limits) {
		const name = l.kind === 'five_hour' ? '5h' : l.kind === 'seven_day' ? '7d' : l.kind
		const at = l.resetsAt ? Date.parse(l.resetsAt) : 0
		windows[name] = { util: round1(l.percentUsed),resetAt: Number.isFinite(at) ? at : 0 }
	}
	return { windows,limitedUntil: prev?.limitedUntil ?? 0,badToken: false,updatedAt: now }
}

export const emptyUsage = (): Usage => ({ windows: {},limitedUntil: 0,badToken: false,updatedAt: 0 })

export function normalizeSettings(raw: unknown): Settings {
	const s: Settings = { ...DEFAULTS,order: [...DEFAULTS.order],promptOff: [] }
	if (raw === null || typeof raw !== 'object') return s
	const r = raw as Record<string,unknown>
	if (r.mode === 'switch' || r.mode === 'wait' || r.mode === 'off') s.mode = r.mode
	if (Array.isArray(r.order)) s.order = [...new Set(r.order.filter((x): x is string => typeof x === 'string' && accountId(x) === x))]
	if (typeof r.threshold === 'number' && Number.isFinite(r.threshold)) s.threshold = clamp(Math.round(r.threshold),50,100)
	for (const k of ['returnToPrimary','overdrive','fire','autoContinue','promptEdit','lazySubagents','lazyMap','band','statusLine','toasts'] as const) {
		if (typeof r[k] === 'boolean') s[k] = r[k]
	}
	if (typeof r.continueText === 'string' && r.continueText.trim() !== '') s.continueText = r.continueText.trim().slice(0,200)
	if ((LEVELS as readonly unknown[]).includes(r.lazy)) s.lazy = r.lazy as Level
	if (Array.isArray(r.promptOff)) s.promptOff = [...new Set(r.promptOff.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(0,200)
	return s
}

/** An account's id from a name or an email: lower case letters, digits, . _ - */
export function accountId(name: string): string {
	const id = name
		.trim()
		.toLowerCase()
		.replace(/@.*$/,'')
		.replace(/[^a-z0-9._-]+/g,'-')
		.replace(/^[-.]+|[-.]+$/g,'')
		.slice(0,40)
	return id === BASE ? `${BASE}-2` : id
}

/** The accounts in priority order: the order kept for those that exist, then the rest by name. */
export const orderOf = (order: readonly string[],ids: readonly string[]) => [...order.filter(id => ids.includes(id)),...ids.filter(id => !order.includes(id)).sort()]

/** "name sk-ant-..." or a token alone. */
export function parseTokenLine(text: string): { name: string; token: string } | null {
	const token = cleanToken(text)
	if (!token) return null
	const name = text.replace(token,' ').replace(/[^\w@.\s-]/g,' ').trim().split(/\s+/)[0] ?? ''
	return { name: accountId(name),token }
}

/** An organization's API key, sent as x-api-key, rather than a Claude sign-in token. */
export const isApiKey = (token: string) => token.startsWith('sk-ant-api')

/**
 * The headers of a request moved to an account: the session's credential swapped for the account's,
 * and the OAuth beta only with a sign-in token, whichever way the session itself signs in.
 */
export function accountHeaders(original: Record<string,string>,token: string): Record<string,string> {
	const out: Record<string,string> = {}
	for (const [k,v] of Object.entries(original)) {
		const key = k.toLowerCase()
		if (key !== 'authorization' && key !== 'x-api-key') out[key] = v
	}
	const api = isApiKey(token)
	if (api) out['x-api-key'] = token
	else out['authorization'] = `Bearer ${token}`
	const betas = (out['anthropic-beta'] ?? '')
		.split(',')
		.map(b => b.trim())
		.filter(b => b && !b.startsWith('oauth-'))
	if (!api) betas.push('oauth-2025-04-20')
	if (betas.length) out['anthropic-beta'] = betas.join(',')
	else delete out['anthropic-beta']
	return out
}

export const clamp = (n: number,lo: number,hi: number) => Math.min(hi,Math.max(lo,n))

/** Pull a token out of a file's text: the first `sk-ant-...` run, BOM and spaces ignored. */
export function cleanToken(text: string): string | null {
	const m = /sk-ant-[A-Za-z0-9_\-]{20,}/.exec(text)
	return m ? m[0] : null
}

export type ParsedLimits = {
	windows: Record<string,Win>
	/** the whole account was refused for now */
	rejected: boolean
	/** ms epoch of the unified reset, 0 if none */
	resetAt: number
}

const API_LIMITS = [['rpm','requests'],['itpm','input-tokens'],['otpm','output-tokens']] as const

const UTIL_RE = /^anthropic-ratelimit-unified-([a-z0-9_]+)-utilization$/

/** Read the unified rate-limit headers of one response (names lower-case). */
export function parseRateHeaders(headers: Record<string,string>): ParsedLimits {
	const windows: Record<string,Win> = {}
	for (const [rawKey,value] of Object.entries(headers)) {
		const key = rawKey.toLowerCase()
		const m = UTIL_RE.exec(key)
		if (!m) continue
		const name = m[1]!
		const frac = Number.parseFloat(value)
		if (!Number.isFinite(frac)) continue
		const resetSec = Number.parseFloat(headers[`anthropic-ratelimit-unified-${name}-reset`] ?? '')
		const status = headers[`anthropic-ratelimit-unified-${name}-status`]
		let util = round1(frac * 100)
		if (status === 'rejected') util = Math.max(util,100)
		windows[name] = { util,resetAt: Number.isFinite(resetSec) ? resetSec * 1000 : 0 }
	}
	// an API key's organization reports per-minute limits instead: requests, input and output tokens
	for (const [name,head] of API_LIMITS) {
		const limit = Number.parseFloat(headers[`anthropic-ratelimit-${head}-limit`] ?? '')
		const left = Number.parseFloat(headers[`anthropic-ratelimit-${head}-remaining`] ?? '')
		if (!Number.isFinite(limit) || !Number.isFinite(left) || limit <= 0) continue
		const at = Date.parse(headers[`anthropic-ratelimit-${head}-reset`] ?? '')
		windows[name] = { util: round1(clamp(((limit - left) / limit) * 100,0,100)),resetAt: Number.isFinite(at) ? at : 0 }
	}
	const unifiedReset = Number.parseFloat(headers['anthropic-ratelimit-unified-reset'] ?? '')
	return {
		windows,
		rejected: headers['anthropic-ratelimit-unified-status'] === 'rejected',
		resetAt: Number.isFinite(unifiedReset) ? unifiedReset * 1000 : 0,
	}
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Fold one response's reading into what we knew. */
export function applyReading(prev: Usage | undefined,parsed: ParsedLimits,status: number,now: number,retryAfterSec?: number): Usage {
	const next: Usage = prev ? { ...prev,windows: { ...prev.windows } } : emptyUsage()
	// a window that has reset and was not reported again tells nothing any more
	for (const [name,w] of Object.entries(next.windows)) if (w.resetAt > 0 && now >= w.resetAt && !(name in parsed.windows)) delete next.windows[name]
	for (const [name,w] of Object.entries(parsed.windows)) next.windows[name] = w
	next.updatedAt = now
	next.badToken = false
	if (status === 429 || parsed.rejected) {
		let until = parsed.resetAt > now ? parsed.resetAt : 0
		if (until === 0 && retryAfterSec !== undefined && Number.isFinite(retryAfterSec) && retryAfterSec > 0) until = now + retryAfterSec * 1000
		next.limitedUntil = until > 0 ? until : now + 5 * 60_000
	} else if (status >= 200 && status < 300) {
		next.limitedUntil = 0
	}
	return next
}

/** A window that has passed its reset counts as empty. */
export const effectiveUtil = (w: Win,now: number) => (w.resetAt > 0 && now >= w.resetAt ? 0 : w.util)

export function isAvailable(u: Usage | undefined,threshold: number,now: number): boolean {
	if (!u) return true
	if (u.badToken) return false
	if (u.limitedUntil > now) return false
	for (const w of Object.values(u.windows)) if (effectiveUtil(w,now) >= threshold) return false
	return true
}

/** When the account is usable again: 0 if it is now, Infinity if never known (bad token). */
export function freeAt(u: Usage | undefined,threshold: number,now: number): number {
	if (!u) return 0
	if (u.badToken) return Number.POSITIVE_INFINITY
	let at = u.limitedUntil > now ? u.limitedUntil : 0
	for (const w of Object.values(u.windows)) {
		if (effectiveUtil(w,now) >= threshold) at = Math.max(at,w.resetAt > now ? w.resetAt : now + 60_000)
	}
	return at
}

export type PickOptions = { kind: 'heavy' | 'light'; current: string | null }

/**
 * The account a request goes on, or null when every candidate is full.
 * `accounts` are the routable ids in priority order.
 */
export function pickAccount(s: Settings,accounts: readonly string[],usage: Record<string,Usage>,now: number,opts: PickOptions): string | null {
	if (accounts.length === 0) return null
	const ok = (id: string) => isAvailable(usage[id],s.threshold,now)
	if (s.mode === 'off') return accounts[0]!
	if (s.mode === 'wait') return ok(accounts[0]!) ? accounts[0]! : null
	if (s.overdrive && opts.kind === 'light') {
		return [...accounts].reverse().find(ok) ?? null
	}
	if (!s.returnToPrimary && opts.current && accounts.includes(opts.current) && ok(opts.current)) return opts.current
	return accounts.find(ok) ?? null
}

/** The account that frees up first and when, among those the mode may use. */
export function earliestFree(s: Settings,accounts: readonly string[],usage: Record<string,Usage>,now: number): { id: string; at: number } | null {
	const pool = s.mode === 'wait' ? accounts.slice(0,1) : accounts
	let best: { id: string; at: number } | null = null
	for (const id of pool) {
		const at = freeAt(usage[id],s.threshold,now)
		if (!Number.isFinite(at)) continue
		if (best === null || at < best.at) best = { id,at }
	}
	return best
}

/** Which Messages API call an engine request is: a model reply, a token count, or neither. */
export function apiKind(url: string,method: string | undefined): 'messages' | 'count' | null {
	if ((method ?? 'GET').toUpperCase() !== 'POST') return null
	const q = url.indexOf('?')
	const path = (q >= 0 ? url.slice(0,q) : url).replace(/\/+$/,'')
	if (/\/v1\/messages$/.test(path)) return 'messages'
	if (/\/v1\/messages\/count_tokens$/.test(path)) return 'count'
	return null
}

/** Is this an engine request for a model reply (`POST /v1/messages`, not count_tokens)? */
export const isMessagesRequest = (url: string,method: string | undefined) => apiKind(url,method) === 'messages'

/** Does the request's system prompt carry the light worker's marker? */
export function isLightRequest(body: string): boolean {
	if (!body.includes(LIGHT_MARKER)) return false
	try {
		const parsed = JSON.parse(body) as { system?: unknown }
		const sys = parsed.system
		if (typeof sys === 'string') return sys.includes(LIGHT_MARKER)
		if (Array.isArray(sys)) {
			return sys.some(b => b !== null && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' && ((b as { text: string }).text).includes(LIGHT_MARKER))
		}
	} catch {
		return false
	}
	return false
}

export const LABELS: Record<string,string> = { ultra: 'ULTRA',pro: 'PRO',[BASE]: 'LOGIN' }
export const label = (id: string | null | undefined) => (id ? LABELS[id] ?? id.toUpperCase() : '—')

/** "2 h 14 min", "14 min", "<1 min", "3 d 2 h" */
export function fmtDuration(ms: number): string {
	if (!Number.isFinite(ms)) return '—'
	if (ms < 60_000) return '<1 min'
	const totalMin = Math.round(ms / 60_000)
	const d = Math.floor(totalMin / 1440)
	const h = Math.floor((totalMin % 1440) / 60)
	const m = totalMin % 60
	if (d > 0) return `${d} d ${h} h`
	if (h > 0) return `${h} h ${m} min`
	return `${m} min`
}

/** Local wall clock, "14:32" (with the day when it is not today). */
export function fmtClock(ms: number,now: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return '—'
	const d = new Date(ms)
	const hh = String(d.getHours()).padStart(2,'0')
	const mm = String(d.getMinutes()).padStart(2,'0')
	const sameDay = new Date(now).toDateString() === d.toDateString()
	if (sameDay) return `${hh}:${mm}`
	const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
	return `${days[d.getDay()]} ${hh}:${mm}`
}

/** Window names as the menu shows them. */
export const windowLabel = (name: string) => (/^(rpm|itpm|otpm)$/.test(name) ? name.toUpperCase() : name.replace(/_/g,' '))

/** Sort windows 5h, 7d, then the rest. */
export function sortWindows(names: string[]): string[] {
	const order = ['5h','7d','rpm','itpm','otpm']
	const rank = (n: string) => (order.includes(n) ? order.indexOf(n) : order.length)
	return [...names].sort((a,b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function bar(pct: number,width: number): { fill: string; rest: string } {
	const w = Math.max(1,width)
	const n = clamp(Math.round((clamp(pct,0,100) / 100) * w),0,w)
	return { fill: '█'.repeat(n),rest: '░'.repeat(w - n) }
}
