import { atom,read,update } from 'claude-code'
import type { EngineInterface,HttpResponse,Register } from 'claude-code'

import type { ClaudiaAccountView,ClaudiaPage,ClaudiaProvView,ClaudiaSectionView,ClaudiaView } from '../types'
import * as L from './logic'
import { MENU_ID,NAV,renderMenu,type MenuActions } from './menu'
import * as Q from './prompt'
import * as O from './oauth'
import * as P from './providers'
import { renderBand,renderStatusLine } from './status'
import { navStep } from './ui'

const COMMAND = 'claudia'
const LIGHT_AGENT = 'light'

const LIGHT_PROMPT = `${L.LIGHT_MARKER}
You are Claudia Overdrive's light worker. Do the small, well-defined task you are given quickly and completely:
finding and reading files, searching code, summarizing, simple well-defined edits, running commands and tests, writing docs.
Do not widen the scope. When done, report briefly and clearly what you did and what you found.`

const LIGHT_DESCRIPTION =
	'Claudia Overdrive light worker (runs on the second account). Use it for light work: searching, reading, summarizing, running tests and simple, well-defined edits. Several can run in parallel.'

const OVERDRIVE_SECTION = `# Claudia Overdrive is on
Two Claude accounts are working for this session at the same time. You run on the heavy account; the \`claudia:${LIGHT_AGENT}\` subagent runs on the second account.
- Delegate light, well-scoped work to \`claudia:${LIGHT_AGENT}\` subagents: finding and reading files, searching code, summarizing, running commands and tests, writing docs, simple well-defined edits.
- Launch several of them in parallel when there are independent light tasks.
- Keep the heavy work yourself: architecture, hard debugging, complex code, decisions.
- Give each subagent a precise, self-contained task and the exact files or commands involved.`

const RESUME_NOTE = `Claudia note: the usage limit has reset and this "continue" was sent automatically by the Claudia plugin, not typed by the user.
Your previous message starting with "⏸ Claudia" was Claudia's automatic pause notice, not your own answer: the work it interrupted is NOT done.
Pick up exactly where the conversation stopped: finish the user's last request or the task in progress (re-check the last tool results if needed). Do not ask what to continue.`

const INITIAL_VIEW: ClaudiaView = {
	settings: { ...L.DEFAULTS,order: [...L.DEFAULTS.order] },
	accounts: [],
	active: null,
	light: null,
	pausedUntil: 0,
	pausedFor: null,
	lastEvent: 'Ready.',
	lastEventAt: 0,
	now: 0,
	page: 'accounts',
	providers: [],
	activeProv: null,
	sel: null,
	slot: 'model',
	filter: '',
	matches: [],
	addSeq: 0,
	dir: '',
	promptInfo: '',
	connect: null,
	renaming: null,
	sections: [],
	stats: { cost: 0,context: 0,contextPct: 0,turns: 0,busyMs: 0 },
}

const VIEW = atom({ plugin: 'claudia',key: 'view' } as const,INITIAL_VIEW,{ shape: 'view-3' })

type Pause = { until: number; forId: string | null; seq: number; cancel: (() => void) | null }

type Runtime = {
	settings: L.Settings
	tokens: Record<string,string>
	usage: Record<string,L.Usage>
	active: string | null
	lightActive: string | null
	pause: Pause
	lastEvent: string
	lastEventAt: number
	dir: string
	engineAutoContinue: boolean
	loaded: boolean
	/** when each account last crossed the threshold, so one crossing is told once */
	warned: Record<string,number>
	readyPromise: Promise<void> | null
	/** readings not yet written to the store */
	dirty: boolean
	persistTimer: { cancel: () => void } | null
	viewTimer: { cancel: () => void } | null
	conf: P.Conf
	/** providers.json as last read, so an edit is parsed once */
	confText: string
	balance: Record<string,string>
	/** the last connection test of each provider */
	tested: Record<string,string>
	/** the engine's own user agent, for the claude-code profile */
	ua: string
	sid: string
	page: ClaudiaPage
	sel: string | null
	slot: 'model' | 'smallModel'
	filter: string
	addSeq: number
	skill: string
	promptOrig: Record<string,string>
	promptInfo: string
	/** set while the prompt is exported, so the export holds the engine's own sections */
	exporting: boolean
	/** the engine's sections at the last render, for the section list */
	secs: Omit<ClaudiaSectionView,'off'>[]
	/** a browser sign-in waiting for its code */
	login: O.Pending | null
	/** the account whose name is being edited */
	renaming: string | null
	/** the key holding the menu's focus ring, as ui.focus last said */
	focus: string | null
	turnStart: number
	turns: number
	busyMs: number
	cost: number
	context: number
	contextPct: number
}

type Resp = { status: number; ok: boolean; headers: Record<string,string>; text: string }

// One runtime per loaded copy of the module: a reload starts it over, while
// settings and usage come back from the store.
const rt: Runtime = {
	settings: { ...L.DEFAULTS,order: [...L.DEFAULTS.order] },
	tokens: {},
	usage: {},
	active: null,
	lightActive: null,
	pause: { until: 0,forId: null,seq: 0,cancel: null },
	lastEvent: 'Ready.',
	lastEventAt: 0,
	dir: '',
	engineAutoContinue: false,
	loaded: false,
	warned: {},
	readyPromise: null,
	dirty: false,
	persistTimer: null,
	viewTimer: null,
	conf: { active: null,providers: [] },
	confText: '',
	balance: {},
	tested: {},
	ua: '',
	sid: '',
	page: 'accounts',
	sel: null,
	slot: 'model',
	filter: '',
	addSeq: 0,
	skill: '',
	promptOrig: {},
	promptInfo: '',
	exporting: false,
	secs: [],
	login: null,
	renaming: null,
	focus: null,
	turnStart: 0,
	turns: 0,
	busyMs: 0,
	cost: 0,
	context: 0,
	contextPct: 0,
}

const join = (a: string,b: string) => `${a.replace(/[\\/]+$/,'')}/${b}`
const provPath = () => join(rt.dir,'providers.json')
const promptPath = () => join(rt.dir,'system-prompt.md')
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

function randomId(): string {
	const hex = (n: number) => Array.from({ length: n },() => Math.floor(Math.random() * 16).toString(16)).join('')
	return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`
}

// ---------- loading and saving ----------

async function resolveDirs($: EngineInterface) {
	const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
	const own = await $.env.get('CLAUDIA_HOME')
	rt.dir = own && own.trim() !== '' ? own : join(home,'.claudia')
}

const accountsDir = () => join(rt.dir,'accounts')

/** Every token file: one per account under accounts/, and the older ultra.txt and pro.txt beside them. */
async function loadTokens($: EngineInterface) {
	const found: Record<string,string> = {}
	const read = async (id: string,path: string) => {
		try {
			const token = L.cleanToken(await $.fs.read(path))
			if (token && !found[id]) found[id] = token
		} catch {
			// no file, or not readable: no account
		}
	}
	const files = await $.fs.list(accountsDir()).catch(() => [])
	for (const f of files) {
		const id = f.name.replace(/\.txt$/i,'')
		if (f.kind === 'file' && /\.txt$/i.test(f.name) && L.accountId(id) === id) await read(id,join(accountsDir(),f.name))
	}
	for (const id of L.LEGACY_ACCOUNTS) await read(id,join(rt.dir,`${id}.txt`))
	for (const id of Object.keys(found)) {
		const u = rt.usage[id]
		if (rt.tokens[id] !== found[id] && u?.badToken) rt.usage[id] = { ...u,badToken: false }
	}
	rt.tokens = found
}

/** Reads providers.json when it changed; a broken edit keeps the last good one and says so. */
async function loadConf($: EngineInterface) {
	let text: string
	try {
		if (!(await $.fs.exists(provPath()))) {
			rt.conf = { active: null,providers: [] }
			rt.confText = ''
			return
		}
		text = await $.fs.read(provPath())
	} catch {
		return
	}
	if (text === rt.confText) return
	rt.confText = text
	try {
		rt.conf = P.normConf(JSON.parse(text.replace(/^﻿/,'')))
	} catch (err) {
		event($,`providers.json is not valid, keeping the last good one: ${errText(err)}`,true)
	}
	if (rt.sel && !prov(rt.sel)) rt.sel = null
}

async function saveConf($: EngineInterface) {
	const text = P.confText(rt.conf)
	await $.fs.write(provPath(),text)
	rt.confText = text
}

function mergeUsage(stored: unknown) {
	if (stored === null || typeof stored !== 'object') return
	for (const [id,u] of Object.entries(stored as Record<string,unknown>)) {
		if (u === null || typeof u !== 'object') continue
		const cand = u as L.Usage
		if (typeof cand.updatedAt !== 'number' || cand.windows === null || typeof cand.windows !== 'object') continue
		const mine = rt.usage[id]
		if (!mine || cand.updatedAt > mine.updatedAt) {
			rt.usage[id] = {
				windows: { ...cand.windows },
				limitedUntil: typeof cand.limitedUntil === 'number' ? cand.limitedUntil : 0,
				badToken: cand.badToken === true,
				updatedAt: cand.updatedAt,
			}
		}
	}
}

async function load($: EngineInterface) {
	await resolveDirs($)
	rt.settings = L.normalizeSettings(await $.store.get('settings'))
	mergeUsage(await $.store.get('usage'))
	const last = (await $.store.get('last')) as { active?: unknown; lightActive?: unknown } | undefined
	if (last && typeof last.active === 'string') rt.active = last.active
	if (last && typeof last.lightActive === 'string') rt.lightActive = last.lightActive
	const orig = await $.store.get('promptOrig')
	if (orig !== null && typeof orig === 'object') rt.promptOrig = orig as Record<string,string>
	rt.sid = await $.session.id().catch(() => randomId())
	try {
		rt.skill = await $.fs.read(join($.plugin.root,'skills/lazy/SKILL.md'))
	} catch {
		rt.skill = ''
	}
	await loadTokens($)
	await loadConf($)
	rt.loaded = true
}

async function readEngineAutoContinue($: EngineInterface) {
	try {
		const rows = await $.config.list()
		rt.engineAutoContinue = rows.find(r => r.key === 'autoContinueAtUsageLimit')?.value === true
	} catch {
		rt.engineAutoContinue = false
	}
}

function ready($: EngineInterface): Promise<void> {
	if (!rt.readyPromise) {
		rt.readyPromise = load($).catch(() => {
			rt.loaded = true
		})
	}
	return rt.readyPromise
}

async function saveSettings($: EngineInterface) {
	await $.store.set('settings',rt.settings)
}

async function persistUsage($: EngineInterface) {
	try {
		const dirty = rt.dirty
		rt.dirty = false
		const mine = rt.usage
		mergeUsage(await $.store.get('usage'))
		// keep our fresher readings over what another session wrote meanwhile
		for (const [id,u] of Object.entries(mine)) if (!rt.usage[id] || rt.usage[id]!.updatedAt <= u.updatedAt) rt.usage[id] = u
		await $.store.set('usage',rt.usage)
		if (dirty) await $.store.set('last',{ active: rt.active,lightActive: rt.lightActive,at: Date.now() })
	} catch {
		rt.dirty = true
	}
}

async function flush($: EngineInterface) {
	if (!rt.dirty) return
	rt.persistTimer?.cancel()
	rt.persistTimer = null
	await persistUsage($)
}

function schedulePersist($: EngineInterface) {
	if (rt.persistTimer) return
	rt.persistTimer = $.clock.after(1500,() => {
		rt.persistTimer = null
		void persistUsage($)
	})
}

// ---------- the view the UI draws ----------

const prov = (id: string | null) => (id ? rt.conf.providers.find(p => p.id === id) ?? null : null)
const activeProv = () => prov(rt.conf.active)
const ctx = (): P.Ctx => ({ ua: rt.ua,sid: rt.sid })

/** The connected accounts in priority order. */
const accounts = () => L.orderOf(rt.settings.order,Object.keys(rt.tokens))

function routable(): string[] {
	const ids = accounts()
	return ids.length > 0 ? ids : [L.BASE]
}

function accountViews(now: number): ClaudiaAccountView[] {
	const s = rt.settings
	return routable().map(id => {
		const u = rt.usage[id]
		const hasToken = id === L.BASE ? true : rt.tokens[id] !== undefined
		let state = 'unknown'
		if (!hasToken) state = 'no-token'
		else if (u?.badToken) state = 'bad-token'
		else if (u && u.limitedUntil > now) state = 'limited'
		else if (u && !L.isAvailable(u,s.threshold,now)) state = 'full'
		else if (u && u.updatedAt > 0) state = 'ready'
		const windows = u
			? L.sortWindows(Object.keys(u.windows)).map(name => {
					const w = u.windows[name]!
					return { name,util: L.effectiveUtil(w,now),resetAt: w.resetAt }
				})
			: []
		const free = L.freeAt(u,s.threshold,now)
		const kind = id === L.BASE ? 'login' : L.isApiKey(rt.tokens[id] ?? '') ? 'org' : 'plan'
		return { id,label: L.label(id),kind,hasToken,state,windows,freeAt: Number.isFinite(free) ? free : -1,updatedAt: u?.updatedAt ?? 0 }
	})
}

const hostOf = (url: string) => {
	try {
		const u = new URL(url)
		return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
	} catch {
		return url
	}
}

function provViews(): ClaudiaProvView[] {
	return rt.conf.providers.map(p => ({
		id: p.id,
		format: p.format,
		url: hostOf(p.endpoint || p.url),
		auth: p.auth,
		mimic: p.mimic,
		userAgent: p.userAgent,
		model: p.model,
		smallModel: p.smallModel,
		models: p.models.length,
		balance: rt.balance[p.id] ?? '',
		hasKey: p.key !== '',
		maxTokens: p.maxTokens,
		baseUrl: p.url,
		endpoint: p.endpoint,
		modelsUrl: p.modelsUrl,
		balanceUrl: p.balanceUrl,
		balancePath: p.balancePath,
		stream: p.stream,
		systemAs: p.systemAs,
		headers: Object.keys(p.headers).length ? JSON.stringify(p.headers) : '',
		body: Object.keys(p.body).length ? JSON.stringify(p.body) : '',
		modelMap: Object.keys(p.modelMap).length ? JSON.stringify(p.modelMap) : '',
		requestUrl: P.requestUrl(p),
		modelList: p.models,
		tested: rt.tested[p.id] ?? '',
	}))
}

function matches(): string[] {
	const p = prov(rt.sel)
	if (!p) return []
	const f = rt.filter.trim().toLowerCase()
	return p.models.filter(m => m.toLowerCase().includes(f)).slice(0,8)
}

function buildView(now: number): ClaudiaView {
	return {
		settings: { ...rt.settings,order: [...rt.settings.order] },
		accounts: accountViews(now),
		active: rt.active,
		light: rt.settings.overdrive ? rt.lightActive : null,
		pausedUntil: rt.pause.until,
		pausedFor: rt.pause.forId,
		lastEvent: rt.lastEvent,
		lastEventAt: rt.lastEventAt,
		now,
		page: rt.page,
		providers: provViews(),
		activeProv: rt.conf.active,
		sel: rt.sel,
		slot: rt.slot,
		filter: rt.filter,
		matches: matches(),
		addSeq: rt.addSeq,
		dir: rt.dir,
		promptInfo: rt.promptInfo,
		connect: rt.login ? { url: rt.login.url,startedAt: rt.login.startedAt } : null,
		renaming: rt.renaming,
		sections: rt.secs.map(x => ({ ...x,off: rt.settings.promptOff.includes(x.id) })),
		stats: { cost: rt.cost,context: rt.context,contextPct: rt.contextPct,turns: rt.turns,busyMs: rt.busyMs },
	}
}

async function publish($: EngineInterface) {
	const view = buildView(Date.now())
	await update($,VIEW,() => view)
	// a field is drawn under a new key once it is cleared: the focus follows it there
	const k = rt.focus
	const m = k?.match(/^(.*)-(\d+)$/)
	if (k && m && !NAV.btns.has(k) && NAV.rows.some(r => r.includes(k)) && Number(m[2]) !== rt.addSeq) focusOn($,`${m[1]}-${rt.addSeq}`)
}

/** Moves the menu's focus ring and scrolls to it; an element the next drawing brings is waited for. */
function focusOn($: EngineInterface,key: string) {
	rt.focus = key
	void $.ui
		.focus({ requestId: MENU_ID,key })
		.then(r => (r.deny ? undefined : $.ui.scroll({ in: MENU_ID,to: { key } })))
		.catch(() => undefined)
}

function schedulePublish($: EngineInterface) {
	if (rt.viewTimer) return
	rt.viewTimer = $.clock.after(250,() => {
		rt.viewTimer = null
		void publish($).catch(() => undefined)
	})
}

function event($: EngineInterface,text: string,toast: boolean) {
	rt.lastEvent = text
	rt.lastEventAt = Date.now()
	if (toast && rt.settings.toasts) {
		try {
			$.ui.toast(`Claudia ▸ ${text}`)
		} catch {
			// toasts are best effort
		}
	}
	schedulePublish($)
}

// ---------- account routing ----------

function recordReading($: EngineInterface,id: string,res: Resp) {
	const now = Date.now()
	const parsed = L.parseRateHeaders(res.headers)
	if (Object.keys(parsed.windows).length === 0 && !parsed.rejected && res.status !== 429) return
	const retry = Number.parseFloat(res.headers['retry-after'] ?? '')
	const u = L.applyReading(rt.usage[id],parsed,res.status,now,Number.isFinite(retry) ? retry : undefined)
	rt.usage[id] = u
	rt.dirty = true
	if (!L.isAvailable(u,rt.settings.threshold,now)) {
		if (now - (rt.warned[id] ?? 0) > 10 * 60_000) {
			rt.warned[id] = now
			const top = Math.max(0,...Object.values(u.windows).map(w => L.effectiveUtil(w,now)))
			event($,`${L.label(id)} is full (${Math.round(top)}%).`,false)
		}
	} else {
		delete rt.warned[id]
	}
	schedulePersist($)
	schedulePublish($)
}

function asResp(r: unknown): Resp | null {
	if (r === null || typeof r !== 'object') return null
	const box = r as { value?: unknown }
	const v = (box.value !== undefined && box.value !== null && typeof box.value === 'object' ? box.value : r) as Partial<Resp>
	if (typeof v.status !== 'number') return null
	return { status: v.status,ok: v.ok === true,headers: v.headers ?? {},text: v.text ?? '' }
}

function noteActive($: EngineInterface,kind: 'heavy' | 'light',id: string) {
	if (kind === 'heavy') {
		if (rt.active !== null && rt.active !== id) event($,`Switched ${L.label(rt.active)} → ${L.label(id)}.`,true)
		rt.active = id
	} else {
		rt.lightActive = id
	}
	rt.dirty = true
	schedulePublish($)
}

function markBadToken($: EngineInterface,id: string) {
	rt.usage[id] = { ...(rt.usage[id] ?? L.emptyUsage()),badToken: true,updatedAt: Date.now() }
	rt.dirty = true
	event($,L.isApiKey(rt.tokens[id] ?? '') ? `${L.label(id)} API key was refused (401). Paste a new one on the Accounts page.` : `${L.label(id)} token was refused (401). Connect it again on the Accounts page.`,true)
	schedulePersist($)
}

// ---------- waiting when every account is full ----------

function anyFree(now: number): boolean {
	const s = rt.settings
	const accounts = routable()
	if (s.mode === 'wait') return L.isAvailable(rt.usage[accounts[0]!],s.threshold,now)
	return accounts.some(id => L.isAvailable(rt.usage[id],s.threshold,now))
}

function schedulePause($: EngineInterface,now: number): number {
	const s = rt.settings
	const ef = L.earliestFree(s,routable(),rt.usage,now)
	const until = (ef ? Math.max(ef.at,now) : now + 30 * 60_000) + 60_000
	if (rt.pause.cancel && Math.abs(rt.pause.until - until) < 90_000) return rt.pause.until
	rt.pause.cancel?.()
	const seq = rt.pause.seq + 1
	const timer = $.clock.after(Math.max(1000,until - now),() => {
		void resume($,seq)
	})
	rt.pause = { until,forId: ef?.id ?? null,seq,cancel: () => timer.cancel() }
	const who = ef ? L.label(ef.id) : 'An account'
	event(
		$,
		`Accounts are full. ${who} frees at ${L.fmtClock(until,now)} (${L.fmtDuration(until - now)}).${s.autoContinue ? ' I will continue on my own then.' : ''}`,
		true,
	)
	return until
}

async function resume($: EngineInterface,seq: number) {
	if (rt.pause.seq !== seq) return
	rt.pause = { until: 0,forId: null,seq,cancel: null }
	const s = rt.settings
	if (!s.autoContinue || s.mode === 'off') {
		event($,'The limit has reset. You can continue.',true)
		return
	}
	event($,`The limit has reset. Sending "${s.continueText}".`,true)
	try {
		await $.prompt.submit({ text: s.continueText })
	} catch {
		event($,'Could not send the automatic continue. Type "continue" to go on.',true)
	}
}

// ---------- providers ----------

const answer = (status: number,text: string,headers: Record<string,string> = {}): { value: HttpResponse } => ({
	value: { status,ok: status >= 200 && status < 300,headers: { 'content-type': 'application/json',...headers },text },
})

const errResp = (status: number,message: string) => {
	const a = P.errAnswer(status,message)
	return answer(a.status,a.text)
}

type FetchEvent = { url: string; init?: { method?: string; headers?: Record<string,string>; body?: unknown; compress?: unknown } }

/** An engine model request, sent to the active provider and answered as the Messages API would. */
async function viaProvider($: EngineInterface,e: FetchEvent,send: (e: FetchEvent) => Promise<unknown>,p: P.Prov,kind: 'messages' | 'count'): Promise<unknown> {
	if (p.format === 'anthropic') {
		const u = new URL(e.url)
		const rest = u.pathname.replace(/^.*\/v1\/messages/,'') + u.search
		let body = e.init?.body
		let model = ''
		if (typeof body === 'string') {
			try {
				const j = JSON.parse(body) as Record<string,unknown>
				model = String(j.model ?? '')
				const want = P.pickModel(p,model)
				const capped = P.capTokens(j,p)
				if (want !== model || capped !== j) {
					body = JSON.stringify({ ...capped,model: want })
					model = want
				}
			} catch {
				// not JSON: sent as it came
			}
		}
		const url = P.callUrl(p,model,true,rest)
		const official = new URL(url).hostname === 'api.anthropic.com'
		const init = { ...e.init,headers: P.anthHeaders(e.init?.headers ?? {},p,ctx()),body,compress: official ? e.init?.compress : undefined }
		const r = await send({ ...e,url,init })
		const res = asResp(r)
		if (res && (res.status === 401 || res.status === 403)) event($,`${p.id}: key refused (${res.status}).`,true)
		return r
	}
	if (kind === 'count') return errResp(404,'count_tokens is not available on this provider')
	if (typeof e.init?.body !== 'string') return errResp(400,'Claudia: could not read the request body.')
	let req: Record<string,unknown>
	try {
		req = JSON.parse(e.init.body) as Record<string,unknown>
	} catch {
		return errResp(400,'Claudia: the request body is not JSON.')
	}
	const asked = String(req.model ?? '')
	const model = P.pickModel(p,asked)
	if (model === asked && !p.model) return errResp(400,`Claudia ▸ no model chosen for ${p.id}: /claudia → Providers → Main model.`)
	const names = P.nameMap(req)
	const body = P.toProvider(req,p,model,ctx())
	const stream = p.format === 'gemini' ? P.wantsStream(p) : body.stream === true
	const text = JSON.stringify(body)
	if (text.length > 4_000_000) return errResp(400,'Claudia: the request is over the 4 MiB limit. Run /compact.')
	const headers = P.ownHeaders(p,ctx(),{ 'content-type': 'application/json',accept: stream ? 'text/event-stream' : 'application/json' })
	let r: HttpResponse
	try {
		r = await $.http.fetch(P.callUrl(p,model,stream),{ method: 'POST',headers,body: text,timeoutMs: 600_000 })
	} catch (err) {
		return errResp(502,`Claudia ▸ ${p.id} connection error: ${errText(err)}`)
	}
	if (!r.ok) {
		if (r.status === 401 || r.status === 403) event($,`${p.id}: key refused (${r.status}).`,true)
		const a = P.errAnswer(r.status,`Claudia ▸ ${p.id} (${r.status}): ${P.errMessage(r.text)}`)
		const retry = r.headers['retry-after']
		return answer(a.status,a.text,retry ? { 'retry-after': retry } : {})
	}
	let m: P.Msg
	try {
		m = P.fromProvider(p,r.text,r.headers['content-type'] ?? '',names)
	} catch (err) {
		return err instanceof P.ProvError ? errResp(400,`Claudia ▸ ${p.id}: ${err.message}`) : errResp(502,`Claudia ▸ could not read the answer of ${p.id}: ${errText(err)}`)
	}
	return req.stream === true ? answer(200,P.toSse(m,model),{ 'content-type': 'text/event-stream' }) : answer(200,P.toJson(m,model))
}

async function fetchModels($: EngineInterface,id: string) {
	const p = prov(id)
	if (!p) return
	const extra: Record<string,string> = p.format === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}
	try {
		const r = await $.http.fetch(P.modelsUrl(p),{ headers: P.ownHeaders(p,ctx(),{ accept: 'application/json',...extra }),timeoutMs: 20_000 })
		if (!r.ok) {
			event($,`${p.id}: could not fetch models (${r.status}) ${P.errMessage(r.text).slice(0,160)}`,true)
			return
		}
		const list = P.parseModels(r.text)
		const cur = prov(id)
		if (!cur) return
		cur.models = list
		await saveConf($)
		event($,list.length ? `${p.id}: ${list.length} models.${cur.model || p.format === 'anthropic' ? '' : ' Pick the main model.'}` : `${p.id}: the model list is empty.`,false)
	} catch (err) {
		event($,`${p.id}: could not fetch models: ${errText(err)}`,true)
	}
	await publish($)
}

async function refreshBalance($: EngineInterface,id: string) {
	const p = prov(id)
	if (!p) return
	const spec = P.balanceSpec(p,new Date())
	const headers = P.ownHeaders(p,ctx(),{ accept: 'application/json' })
	const get = (url: string) => $.http.fetch(url,{ headers,timeoutMs: 15_000 })
	try {
		if (spec.kind === 'none') rt.balance[id] = spec.why
		else if (spec.kind === 'one') {
			const r = await get(spec.url)
			rt.balance[id] = r.ok ? spec.read(JSON.parse(r.text)) ?? 'unreadable' : `unavailable (${r.status})`
		} else {
			const [a,b] = await Promise.all([get(spec.sub),get(spec.usage)])
			rt.balance[id] = a.ok && b.ok ? P.oneApiBalance(JSON.parse(a.text),JSON.parse(b.text)) ?? 'unknown' : 'unknown'
		}
	} catch {
		rt.balance[id] = 'unavailable'
	}
	await publish($)
}

async function addProvider($: EngineInterface,text: string) {
	await loadConf($)
	const r = P.parseAdd(text,rt.conf.providers.map(p => p.id))
	rt.addSeq++
	if ('error' in r) {
		event($,r.error,false)
		await publish($)
		return
	}
	rt.conf.providers.push(r.prov)
	rt.sel = r.prov.id
	rt.filter = ''
	await saveConf($)
	event($,`Added ${r.prov.id} (${r.prov.format}). Fetching models...`,false)
	await publish($)
	await fetchModels($,r.prov.id)
	await refreshBalance($,r.prov.id)
}

/** Change the selected provider and write the file. */
async function editSel($: EngineInterface,fn: (p: P.Prov) => void,note: string) {
	await loadConf($)
	const p = prov(rt.sel)
	if (!p) {
		event($,'Select or add a provider first.',false)
		return
	}
	fn(p)
	Object.assign(p,P.normProv(p))
	await saveConf($)
	event($,note,false)
	await publish($)
}

const cycle = <T,>(list: readonly T[],cur: T): T => list[(list.indexOf(cur) + 1) % list.length]!

async function useProvider($: EngineInterface,id: string | null) {
	await loadConf($)
	if (id !== null && !prov(id)) {
		event($,`No such provider: ${id}`,false)
		return
	}
	rt.conf.active = id
	await saveConf($)
	const p = activeProv()
	if (!p) event($,'Back on the Claude accounts.',true)
	else {
		event($,`Now using ${p.id}${p.model ? ` (${p.model})` : ''}.`,true)
		if (!p.model && p.format !== 'anthropic') event($,`No main model chosen for ${p.id}.`,true)
		void refreshBalance($,p.id)
	}
	await publish($)
}

// ---------- system prompt file and lazy mode ----------

async function exportPrompt($: EngineInterface) {
	rt.exporting = true
	let secs: readonly Q.Sec[]
	try {
		secs = (await $.prompt.compose()).sections
	} finally {
		rt.exporting = false
	}
	const path = promptPath()
	if (await $.fs.exists(path)) await $.fs.write(`${path}.bak`,await $.fs.read(path))
	await $.fs.write(path,Q.exportPrompt(secs))
	rt.promptOrig = Q.origOf(secs)
	await $.store.set('promptOrig',rt.promptOrig)
}

async function readPromptInfo($: EngineInterface) {
	try {
		if (!(await $.fs.exists(promptPath()))) {
			rt.promptInfo = 'no file'
			return
		}
		const d = Q.promptDiff(Q.parsePrompt(await $.fs.read(promptPath())),rt.promptOrig)
		rt.promptInfo = d.whole
			? 'the whole file is the system prompt'
			: d.changed + d.dropped + d.added === 0
				? 'no changes'
				: `${d.changed} changed, ${d.dropped} removed, ${d.added} added`
	} catch {
		rt.promptInfo = 'unreadable'
	}
}

async function editedSections($: EngineInterface,secs: readonly Q.Sec[]): Promise<Q.Sec[]> {
	let text: string
	try {
		text = await $.fs.read(promptPath())
	} catch {
		return [...secs]
	}
	return Q.applyPrompt(secs,Q.parsePrompt(text),rt.promptOrig)
}

const lazySection = () => (rt.settings.lazy !== 'off' && rt.skill ? Q.lazyText(rt.skill,rt.settings.lazy) : '')

async function openFile($: EngineInterface,path: string): Promise<boolean> {
	const win = (await $.env.get('OS')) === 'Windows_NT'
	const tries = win ? [['cmd','/c','start','',path.replace(/\//g,'\\')]] : [['xdg-open',path],['open',path]]
	for (const argv of tries) {
		try {
			if ((await $.process.run(argv,{ timeoutMs: 10_000 })).exitCode === 0) return true
		} catch {
			// next opener
		}
	}
	return false
}

async function openPrompt($: EngineInterface) {
	if (!(await $.fs.exists(promptPath()))) await exportPrompt($)
	const ok = await openFile($,promptPath())
	await readPromptInfo($)
	event($,ok ? `Opened: ${promptPath()}` : `Open and edit: ${promptPath()}`,!ok)
	await publish($)
}

async function setLazy($: EngineInterface,level: Q.Level) {
	await changeSettings($,s => void (s.lazy = level),level === 'off' ? 'Lazy mode is off.' : `Lazy mode: ${level}.`)
	$.ui.invalidate('prompt.context')
}

/** `git grep` for definition lines: no file read one by one. */
async function codeMap($: EngineInterface): Promise<string> {
	try {
		const r = await $.process.run(['git','grep','-I','-E','--no-color',...Q.GREP_PATS.flatMap(x => ['-e',x])],{ timeoutMs: 5000 })
		if (r.exitCode > 1) return ''
		return Q.buildMap(r.stdout.split('\n').slice(0,50_000))
	} catch {
		return ''
	}
}

// ---------- the menu's actions ----------

async function changeSettings($: EngineInterface,fn: (s: L.Settings) => void,note: string) {
	const s = { ...rt.settings,order: [...rt.settings.order] }
	fn(s)
	rt.settings = L.normalizeSettings(s)
	await saveSettings($)
	event($,note,false)
	await publish($)
}

async function toggleOverdrive($: EngineInterface) {
	const on = !rt.settings.overdrive
	await changeSettings($,s => void (s.overdrive = on),on ? `OVERDRIVE on: heavy work on ${L.label(routable()[0])}, light work on ${L.label(routable()[routable().length - 1])}.` : 'Overdrive off.')
	if (on && routable().length < 2) event($,'Overdrive needs two connected accounts.',true)
}

async function reloadTokens($: EngineInterface) {
	await loadTokens($)
	const ids = Object.keys(rt.tokens)
	event($,ids.length === 0 ? `No accounts in ${accountsDir()}` : `${ids.length} accounts: ${ids.map(L.label).join(', ')}.`,false)
	await publish($)
}

async function togglePromptEdit($: EngineInterface) {
	const on = !rt.settings.promptEdit
	if (on && !(await $.fs.exists(promptPath()))) await exportPrompt($)
	await changeSettings($,s => void (s.promptEdit = on),on ? `Edited prompt on: ${promptPath()}` : 'Claude Code is back on its own prompt.')
	await readPromptInfo($)
	await publish($)
}

/** Cost, context and the login's usage from the engine itself; the call is free. */
async function readSession($: EngineInterface) {
	try {
		const u = await $.session.usage()
		rt.cost = u.cost?.usd ?? rt.cost
		rt.context = u.context.tokens ?? rt.context
		rt.contextPct = u.context.percent ?? rt.contextPct
		if (routable()[0] === L.BASE) {
			const prev = rt.usage[L.BASE]
			// a header reading of the last minute is newer and has every window
			if (!prev || Date.now() - prev.updatedAt > 60_000) {
				const seen = L.sessionUsage(u.rateLimits,prev,Date.now())
				if (seen) rt.usage[L.BASE] = seen
			}
		}
	} catch {
		// no figures yet
	}
}

/** Saves a token as an account, under its name or the next free "account-N". */
async function saveAccount($: EngineInterface,name: string,token: string): Promise<string> {
	let id = L.accountId(name) || 'account'
	const base = id
	for (let n = 2; rt.tokens[id] !== undefined && rt.tokens[id] !== token; n++) id = `${base}-${n}`
	if (!name) {
		id = 'account-1'
		for (let n = 2; rt.tokens[id] !== undefined; n++) id = `account-${n}`
	}
	await $.fs.write(join(accountsDir(),`${id}.txt`),`${token}\n`)
	await loadTokens($)
	return id
}

async function addToken($: EngineInterface,text: string) {
	await ready($)
	rt.addSeq++
	const t = L.parseTokenLine(text)
	if (!t) event($,'That is not a Claude token or API key (sk-ant-…).',false)
	else if (t.token.startsWith('sk-ant-admin')) event($,'An admin key cannot send requests: use a normal API key (sk-ant-api03-…).',false)
	else if (L.isApiKey(t.token)) await connectOrg($,t.name,t.token)
	else event($,`Connected ${L.label(await saveAccount($,t.name,t.token))}.`,false)
	await publish($)
}

/** An organization's API key, checked with a free request before it is saved, named after the organization when none is given. */
async function connectOrg($: EngineInterface,name: string,key: string) {
	try {
		const r = await $.http.fetch('https://api.anthropic.com/v1/models?limit=1',{ headers: { 'x-api-key': key,'anthropic-version': '2023-06-01',accept: 'application/json' },timeoutMs: 20_000 })
		if (!r.ok) {
			event($,r.status === 401 || r.status === 403 ? `That API key was refused (${r.status}).` : `Could not check the key (${r.status}): ${P.errMessage(r.text).slice(0,120)}`,true)
			return
		}
		const org = r.headers['anthropic-organization-id'] ?? ''
		const id = await saveAccount($,name || (org ? `org-${org.slice(0,8)}` : 'org'),key)
		event($,`Connected organization ${L.label(id)}. It sends with its API key and is billed to the organization.`,true)
	} catch (err) {
		event($,`Could not check the key: ${errText(err)}`,true)
	}
}

/** A new name for an account: its file moves, and its place in the order, its readings and its role go with it. */
async function renameAccount($: EngineInterface,old: string,text: string) {
	await ready($)
	rt.addSeq++
	const id = L.accountId(text)
	const token = rt.tokens[old]
	if (!token || !id || id === old) {
		rt.renaming = null
		focusOn($,`ren-${old}`)
		return publish($)
	}
	if (rt.tokens[id] !== undefined || id === L.BASE) {
		event($,`${L.label(id)} is taken: pick another name.`,false)
		return publish($)
	}
	const to = join(accountsDir(),`${id}.txt`)
	const inFolder = join(accountsDir(),`${old}.txt`)
	if (await $.fs.exists(inFolder)) await $.fs.rename(inFolder,to)
	else {
		// an older ultra.txt or pro.txt moves into the accounts folder under its new name
		await $.fs.write(to,`${token}\n`)
		const legacy = join(rt.dir,`${old}.txt`)
		if (await $.fs.exists(legacy)) await $.fs.remove(legacy)
	}
	const swap = (x: string) => (x === old ? id : x)
	if (rt.usage[old]) {
		rt.usage[id] = rt.usage[old]!
		delete rt.usage[old]
		await $.store.set('usage',rt.usage)
	}
	if (rt.active === old) rt.active = id
	if (rt.lightActive === old) rt.lightActive = id
	rt.renaming = null
	focusOn($,`ren-${id}`)
	await loadTokens($)
	await changeSettings($,s => void (s.order = (s.order.includes(old) ? s.order : accounts()).map(swap)),`Renamed ${L.label(old)} to ${L.label(id)}.`)
}

async function removeAccount($: EngineInterface,id: string) {
	await ready($)
	for (const path of [join(accountsDir(),`${id}.txt`),join(rt.dir,`${id}.txt`)]) if (await $.fs.exists(path)) await $.fs.remove(path)
	await loadTokens($)
	await changeSettings($,s => void (s.order = s.order.filter(x => x !== id)),`Removed ${L.label(id)}.`)
}

async function openUrl($: EngineInterface,url: string): Promise<boolean> {
	const win = (await $.env.get('OS')) === 'Windows_NT'
	// rundll32 takes the address as one argument: cmd would cut it at the first &
	const tries = win ? [['rundll32','url.dll,FileProtocolHandler',url]] : [['xdg-open',url],['open',url]]
	for (const argv of tries) {
		try {
			if ((await $.process.run(argv,{ timeoutMs: 10_000 })).exitCode === 0) return true
		} catch {
			// next opener
		}
	}
	return false
}

async function connectAccount($: EngineInterface) {
	await ready($)
	rt.login = await O.start(Date.now())
	rt.addSeq++
	const ok = await openUrl($,rt.login.url)
	event($,ok ? 'Authorize in the browser, then paste the code it shows.' : 'Open the link below, authorize, then paste the code it shows.',false)
	await publish($)
	focusOn($,`code-${rt.addSeq}`)
}

async function finishConnect($: EngineInterface,text: string) {
	const p = rt.login
	rt.addSeq++
	const c = O.parseCode(text)
	if (!p || !c) {
		event($,p ? 'Paste the whole code the page shows.' : 'Press Connect first.',false)
		return publish($)
	}
	if (c.state && c.state !== p.state) {
		event($,'That code belongs to another sign-in. Press Connect again.',true)
		return publish($)
	}
	try {
		const r = await $.http.fetch(O.TOKEN_URL,{ method: 'POST',headers: { 'content-type': 'application/json',accept: 'application/json' },body: O.tokenBody(p,c.code,c.state || p.state),timeoutMs: 30_000 })
		const got = r.ok ? O.readToken(r.text) : null
		if (!got) throw new Error(r.ok ? 'no token in the answer' : `${r.status} ${P.errMessage(r.text)}`)
		rt.login = null
		focusOn($,'connect')
		const id = await saveAccount($,got.email,got.token)
		event($,`Connected ${L.label(id)}${got.email ? ` (${got.email})` : ''}.`,true)
	} catch (err) {
		event($,`Sign-in failed: ${errText(err).slice(0,140)}. Try again, or paste a token from claude setup-token.`,true)
	}
	await publish($)
}

/** The official flow in a terminal window of its own, for when the browser sign-in can't finish here. */
async function setupTokenWindow($: EngineInterface) {
	const win = (await $.env.get('OS')) === 'Windows_NT'
	const tries = win
		? [['cmd','/c','start','Claude setup-token','cmd','/k','claude','setup-token']]
		: [['osascript','-e','tell application "Terminal" to do script "claude setup-token"'],['x-terminal-emulator','-e','claude setup-token']]
	for (const argv of tries) {
		try {
			if ((await $.process.run(argv,{ timeoutMs: 10_000 })).exitCode === 0) {
				event($,'claude setup-token opened in a new window: paste the token it prints into "Or paste a token".',false)
				return publish($)
			}
		} catch {
			// next terminal
		}
	}
	event($,'Run claude setup-token in a terminal and paste the token here.',true)
	await publish($)
}

type TextField = 'url' | 'endpoint' | 'modelsUrl' | 'balanceUrl' | 'balancePath'
type JsonField = 'headers' | 'body' | 'modelMap'

function parseJsonField(text: string): Record<string,unknown> | string {
	if (text.trim() === '') return {}
	try {
		const v: unknown = JSON.parse(text)
		return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string,unknown>) : 'needs a JSON object: {"name": "value"}'
	} catch (err) {
		return `not valid JSON: ${errText(err)}`
	}
}

async function setProvJson($: EngineInterface,field: JsonField,text: string) {
	const v = parseJsonField(text)
	if (typeof v === 'string') {
		event($,`${field} ${v}`,false)
		rt.addSeq++
		await publish($)
		return
	}
	await editSel($,p => void ((p as Record<JsonField,unknown>)[field] = v),`${field} set.`)
}

async function toggleSection($: EngineInterface,id: string) {
	const off = rt.settings.promptOff.includes(id)
	await changeSettings($,s => void (s.promptOff = off ? s.promptOff.filter(x => x !== id) : [...s.promptOff,id]),off ? `Section ${id} is sent again.` : `Section ${id} is no longer sent.`)
}

async function runSkill($: EngineInterface,name: string) {
	try {
		await $.command.run({ command: `claudia:${name}` })
		event($,`Started /claudia:${name}.`,false)
	} catch (err) {
		event($,`Could not start /claudia:${name}: ${errText(err)}`,true)
	}
}

const statsText = () =>
	[
		`Claudia session · lazy ${rt.settings.lazy}`,
		`- cost: $${rt.cost.toFixed(2)}`,
		`- context: ${rt.context} tokens (${Math.round(rt.contextPct)}%)`,
		`- turns: ${rt.turns}`,
		`- agent time: ${L.fmtDuration(rt.busyMs)}`,
		`- provider: ${rt.conf.active ?? 'Claude accounts'}`,
	].join('\n')

async function addFromCatalog($: EngineInterface,entryId: string) {
	await loadConf($)
	const c = P.CATALOG.find(x => x.id === entryId)
	const p = P.fromCatalog(entryId,rt.conf.providers.map(x => x.id))
	if (!c || !p) return
	rt.conf.providers.push(p)
	rt.sel = p.id
	rt.filter = ''
	rt.addSeq++
	await saveConf($)
	event($,`Added ${c.name} as ${p.id}. ${c.note ?? 'Paste its key below.'}`,false)
	await publish($)
	if (p.auth === 'none') await fetchModels($,p.id)
}

async function renameProvider($: EngineInterface,text: string) {
	await loadConf($)
	const p = prov(rt.sel)
	const id = text.trim().replace(/[^\w.-]/g,'-')
	rt.addSeq++
	if (!p || !id || id === p.id) return publish($)
	if (prov(id)) {
		event($,`${id} is taken.`,false)
		return publish($)
	}
	const old = p.id
	p.id = id
	if (rt.conf.active === old) rt.conf.active = id
	rt.sel = id
	for (const m of [rt.balance,rt.tested]) if (old in m) (m[id] = m[old]!),delete m[old]
	await saveConf($)
	event($,`Renamed ${old} to ${id}.`,false)
	await publish($)
}

/** One tiny request through the same path real ones take: key, address, format and model at once. */
async function testProvider($: EngineInterface,id: string) {
	const p = prov(id)
	if (!p) return
	const asked = 'claude-haiku-5-5'
	const model = P.pickModel(p,asked)
	if (model === asked && p.format !== 'anthropic') {
		rt.tested[id] = 'pick a main model first'
		return publish($)
	}
	rt.tested[id] = 'testing…'
	await publish($)
	const started = Date.now()
	try {
		let text: string
		if (p.format === 'anthropic') {
			const oauth = p.key.startsWith('sk-ant-oat')
			const headers = P.ownHeaders(p,ctx(),{ 'content-type': 'application/json','anthropic-version': '2023-06-01',...(oauth ? { 'anthropic-beta': 'oauth-2025-04-20' } : {}) })
			// a subscription token only answers what reads as Claude Code
			const body = { ...P.PING,model,...(oauth ? { system: "You are Claude Code, Anthropic's official CLI for Claude." } : {}) }
			const r = await $.http.fetch(P.callUrl(p,model,false),{ method: 'POST',headers,body: JSON.stringify(body),timeoutMs: 60_000 })
			if (!r.ok) throw new Error(`${r.status} ${P.errMessage(r.text)}`)
			const j = JSON.parse(r.text) as { content?: { type: string; text?: string }[] }
			text = (j.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('')
		} else {
			const body = P.toProvider({ ...P.PING,model },p,model,ctx())
			const stream = p.format === 'gemini' ? P.wantsStream(p) : body.stream === true
			const headers = P.ownHeaders(p,ctx(),{ 'content-type': 'application/json',accept: stream ? 'text/event-stream' : 'application/json' })
			const r = await $.http.fetch(P.callUrl(p,model,stream),{ method: 'POST',headers,body: JSON.stringify(body),timeoutMs: 60_000 })
			if (!r.ok) throw new Error(`${r.status} ${P.errMessage(r.text)}`)
			text = P.fromProvider(p,r.text,r.headers['content-type'] ?? '',{}).text
		}
		const said = text.trim().replace(/\s+/g,' ')
		rt.tested[id] = `ok · ${Date.now() - started} ms · ${model} said "${said.length > 30 ? `${said.slice(0,29)}…` : said}"`
		event($,`${id} answered in ${Date.now() - started} ms.`,false)
	} catch (err) {
		rt.tested[id] = `failed · ${errText(err).slice(0,160)}`
		event($,`${id} test failed.`,true)
	}
	await publish($)
}

const THRESHOLD_STEPS = [80,85,90,95,98,100]

function makeActions($: EngineInterface): MenuActions {
	const page = (p: ClaudiaPage) => async () => {
		rt.page = p
		if (p === 'prompt') await readPromptInfo($)
		await publish($)
	}
	return {
		page,
		cycleMode: () => changeSettings($,s => void (s.mode = s.mode === 'switch' ? 'wait' : s.mode === 'wait' ? 'off' : 'switch'),'Mode changed.'),
		setMode: (m: L.Mode) => changeSettings($,s => void (s.mode = m),`Mode: ${m === 'off' ? 'watch only' : m}.`),
		setFirst: (id: string) => changeSettings($,s => void (s.order = [id,...accounts().filter(x => x !== id)]),`${L.label(id)} is the primary account.`),
		setThreshold: (n: number) => changeSettings($,s => void (s.threshold = n),`Switching at ${n}%.`),
		swapOrder: () => {
			const ids = accounts()
			return changeSettings($,s => void (s.order = [...ids.slice(1),...ids.slice(0,1)]),ids.length > 1 ? `${L.label(ids[1])} is the primary account.` : 'Connect a second account to switch.')
		},
		cycleThreshold: () =>
			changeSettings(
				$,
				s => {
					const i = THRESHOLD_STEPS.indexOf(s.threshold)
					s.threshold = i < 0 ? 95 : THRESHOLD_STEPS[(i + 1) % THRESHOLD_STEPS.length]!
				},
				'Threshold changed.',
			),
		toggleReturn: () => changeSettings($,s => void (s.returnToPrimary = !s.returnToPrimary),'Return to primary changed.'),
		toggleOverdrive: () => toggleOverdrive($),
		toggleFire: () => changeSettings($,s => void (s.fire = !s.fire),'Fire effect changed.'),
		toggleAutoContinue: () => changeSettings($,s => void (s.autoContinue = !s.autoContinue),'Auto continue changed.'),
		reloadTokens: () => reloadTokens($),
		addProvider: (text: string) => addProvider($,text),
		selectProvider: async (id: string) => {
			rt.sel = id
			rt.filter = ''
			await publish($)
		},
		useProvider: () => useProvider($,rt.sel !== null && rt.conf.active !== rt.sel ? rt.sel : null),
		setChoice: (field: 'format' | 'auth' | 'mimic' | 'systemAs',value: string) =>
			editSel(
				$,
				p => {
					;(p as Record<string,unknown>)[field] = value
					if (field === 'format') p.auth = P.defaultAuth(p.format)
				},
				`${field} : ${value || 'auto'}.`,
			),
		cycleFormat: () => editSel($,p => void ((p.format = cycle(P.FORMATS,p.format)),(p.auth = P.defaultAuth(p.format))),'Format changed.'),
		cycleAuth: () => editSel($,p => void (p.auth = cycle(P.AUTHS,p.auth)),'Key header changed.'),
		cycleMimic: () => editSel($,p => void (p.mimic = cycle(P.MIMICS,p.mimic)),'Mimicked client changed.'),
		setUserAgent: (ua: string) => editSel($,p => void (p.userAgent = ua.trim()),ua.trim() ? 'User-Agent set.' : 'User-Agent back to default.'),
		setMaxTokens: (v: string) => {
			const n = Number.parseInt(v.trim() || '0',10)
			return editSel($,p => void (p.maxTokens = Number.isFinite(n) && n > 0 ? n : 0),Number.isFinite(n) && n > 0 ? `max_tokens capped at ${n}.` : 'max_tokens as Claude Code asks.')
		},
		setKey: async (key: string) => {
			rt.addSeq++
			await editSel($,p => void (p.key = key.trim()),key.trim() ? 'Key saved. Fetching models...' : 'Key removed.')
			const id = rt.sel
			if (id && key.trim()) {
				await fetchModels($,id)
				await refreshBalance($,id)
			}
		},
		addFromCatalog: (entryId: string) => addFromCatalog($,entryId),
		useProviderId: (id: string) => useProvider($,id || null),
		renameProvider: (text: string) => renameProvider($,text),
		testProvider: async () => {
			if (rt.sel) await testProvider($,rt.sel)
		},
		focusSlot: async (slot: 'model' | 'smallModel') => {
			rt.slot = slot
			await publish($)
		},
		filterModels: async (text: string) => {
			rt.filter = text
			await publish($)
		},
		setModel: async (model: string) => {
			const slot = rt.slot
			rt.filter = ''
			await editSel($,p => void (p[slot] = model.trim()),`${slot === 'model' ? 'Main' : 'Small'} model: ${model.trim() || 'default'}.`)
		},
		fetchModels: async () => {
			if (rt.sel) await fetchModels($,rt.sel)
		},
		refreshBalance: async () => {
			if (rt.sel) await refreshBalance($,rt.sel)
		},
		removeProvider: async () => {
			await loadConf($)
			const id = rt.sel
			if (!id) return
			rt.conf.providers = rt.conf.providers.filter(p => p.id !== id)
			if (rt.conf.active === id) rt.conf.active = null
			rt.sel = null
			await saveConf($)
			event($,`Removed ${id}.`,false)
			await publish($)
		},
		openProviders: async () => {
			if (!(await $.fs.exists(provPath()))) await saveConf($)
			const ok = await openFile($,provPath())
			event($,ok ? `Opened: ${provPath()}` : `Open and edit: ${provPath()}`,!ok)
		},
		togglePromptEdit: () => togglePromptEdit($),
		openPrompt: () => openPrompt($),
		exportPrompt: async () => {
			await exportPrompt($)
			await readPromptInfo($)
			event($,`Prompt exported again, the old one is ${promptPath()}.bak`,false)
			await publish($)
		},
		setLazy: (level: Q.Level) => setLazy($,level),
		toggleLazyMap: async () => {
			await changeSettings($,s => void (s.lazyMap = !s.lazyMap),rt.settings.lazyMap ? 'Codebase map off.' : 'Codebase map on (next conversation or /clear).')
			$.ui.invalidate('prompt.context')
		},
		toggleLazySubagents: () => changeSettings($,s => void (s.lazySubagents = !s.lazySubagents),rt.settings.lazySubagents ? 'Subagents no longer get the lazy rules.' : 'Subagents get the lazy rules.'),
		runSkill: (name: string) => runSkill($,name),
		copyStats: async (surface: string) => {
			const r = await $.ui.copy({ text: statsText(),surface: surface as Parameters<EngineInterface['ui']['copy']>[0]['surface'] })
			event($,r.isCopied ? 'Session stats copied.' : `Copy failed: ${'reason' in r ? r.reason : ''}`,false)
		},
		setContinueText: (text: string) => {
			rt.addSeq++
			return changeSettings($,s => void (s.continueText = text.trim() || L.DEFAULTS.continueText),`Auto continue sends "${text.trim() || L.DEFAULTS.continueText}".`)
		},
		addToken: (text: string) => addToken($,text),
		removeAccount: (id: string) => removeAccount($,id),
		startRename: async (id: string) => {
			rt.renaming = rt.renaming === id ? null : id
			rt.addSeq++
			await publish($)
			if (rt.renaming) focusOn($,`rename-${id}-${rt.addSeq}`)
		},
		renameAccount: (id: string,text: string) => renameAccount($,id,text),
		connectAccount: () => connectAccount($),
		finishConnect: (text: string) => finishConnect($,text),
		cancelConnect: async () => {
			rt.login = null
			focusOn($,'connect')
			event($,'Sign-in cancelled.',false)
			await publish($)
		},
		setupTokenWindow: () => setupTokenWindow($),
		setProvText: (field: TextField,text: string) => {
			rt.addSeq++
			return editSel($,p => void (p[field] = text.trim()),`${field} ${text.trim() ? 'set' : 'cleared'}.`)
		},
		setProvJson: (field: JsonField,text: string) => setProvJson($,field,text),
		toggleStream: () => editSel($,p => void (p.stream = !p.stream),'Streaming changed.'),
		cycleSystemAs: () => editSel($,p => void (p.systemAs = cycle(['','instructions','developer'] as const,p.systemAs)),'System prompt placement changed.'),
		toggleSection: (id: string) => toggleSection($,id),
		restoreSections: () => changeSettings($,s => void (s.promptOff = []),'Every section is sent again.'),
		toggleBand: () => changeSettings($,s => void (s.band = !s.band),rt.settings.band ? 'Band hidden.' : 'Band shown above the prompt.'),
		toggleStatusLine: () => changeSettings($,s => void (s.statusLine = !s.statusLine),rt.settings.statusLine ? 'Status line row hidden.' : 'Status line row shown.'),
		toggleToasts: () => changeSettings($,s => void (s.toasts = !s.toasts),rt.settings.toasts ? 'Toasts off.' : 'Toasts on.'),
		openFolder: async () => {
			const ok = await openFile($,rt.dir)
			event($,ok ? `Opened ${rt.dir}` : `Open ${rt.dir}`,!ok)
		},
		openMenu: async (p: ClaudiaPage) => {
			rt.page = p
			await publish($)
			await $.ui.open({ id: MENU_ID,title: 'Claudia',focus: true,closeOnEscape: true,rows: 40 })
		},
		close: () => $.ui.close({ id: MENU_ID }).then(() => undefined),
	}
}

function statusText(): string {
	const now = Date.now()
	const lines = accountViews(now).map(a => {
		const w = a.windows.map(x => `${L.windowLabel(x.name)} ${Math.round(x.util)}%`).join(' · ') || 'no data'
		return `${a.id === rt.active ? '▶' : ' '} ${a.label}: ${a.hasToken ? w : 'no token'} [${a.state}]`
	})
	const s = rt.settings
	lines.push(`Mode : ${s.mode} · Order : ${s.order.map(L.label).join(' → ')} · Threshold : ${s.threshold}% · Overdrive : ${s.overdrive ? 'ON' : 'off'}`)
	const p = activeProv()
	lines.push(p ? `Provider : ${p.id} (${p.format}) · model : ${p.model || 'as asked'} · balance : ${rt.balance[p.id] || '?'}` : 'Provider : Claude accounts')
	lines.push(`Lazy mode : ${s.lazy} · Edited prompt : ${s.promptEdit ? 'on' : 'off'}`)
	if (rt.pause.until > now) lines.push(`Waiting : ${L.fmtClock(rt.pause.until,now)} (${L.fmtDuration(rt.pause.until - now)})`)
	return lines.join('\n')
}

async function refresh($: EngineInterface) {
	try {
		mergeUsage(await $.store.get('usage'))
		rt.settings = L.normalizeSettings(await $.store.get('settings'))
		await loadTokens($)
		await loadConf($)
		await readSession($)
		if (rt.page === 'prompt') await readPromptInfo($)
	} catch {
		// next tick
	}
	await publish($).catch(() => undefined)
}

async function startSession($: EngineInterface) {
	await ready($)
	await readEngineAutoContinue($)
	try {
		await $.command.register({ name: COMMAND,description: 'Claudia: accounts, providers, system prompt and lazy mode' })
	} catch {
		// registered already
	}
	try {
		await $.agent.register({ name: LIGHT_AGENT,description: LIGHT_DESCRIPTION,prompt: LIGHT_PROMPT,model: 'sonnet' })
	} catch {
		// overdrive works without the worker; the model then keeps all work
	}
	$.clock.every(30_000,() => {
		void refresh($)
	})
	const p = activeProv()
	if (p) void refreshBalance($,p.id)
	await readSession($)
	await publish($)
}

async function routeRequest(
	$: EngineInterface,
	e: { url: string; init?: { method?: string; headers?: Record<string,string>; body?: unknown } },
	send: (headers: Record<string,string> | null) => Promise<unknown>,
): Promise<unknown> {
	const s = rt.settings
	const original = e.init?.headers ?? {}
	const hasAuth = Object.keys(original).some(k => /^(authorization|x-api-key)$/i.test(k))
	const accounts = routable()

	// Nothing to route: the session's own login. Still read its usage.
	if (accounts[0] === L.BASE || !hasAuth) {
		const r = await send(null)
		const res = asResp(r)
		if (res) recordReading($,L.BASE,res)
		return r
	}

	const body = typeof e.init?.body === 'string' ? e.init.body : ''
	const kind: 'heavy' | 'light' = s.overdrive && L.isLightRequest(body) ? 'light' : 'heavy'
	let id = L.pickAccount(s,accounts,rt.usage,Date.now(),{ kind,current: kind === 'heavy' ? rt.active : rt.lightActive })
	// Every account past the threshold but the step gate let this through (a
	// subagent racing it): send on the one that frees first.
	if (id === null) id = L.earliestFree(s,accounts,rt.usage,Date.now())?.id ?? accounts[0]!

	const tried = new Set<string>()
	const sendOn = async (target: string) => {
		tried.add(target)
		const token = rt.tokens[target]
		const r = await send(token ? L.accountHeaders(original,token) : null)
		return { r,res: asResp(r) }
	}

	let { r,res } = await sendOn(id)
	for (let hop = 0; hop < 4 && res; hop++) {
		if (res.status === 401) {
			markBadToken($,id)
			const alt = accounts.find(a => !tried.has(a) && L.isAvailable(rt.usage[a],s.threshold,Date.now()))
			if (alt) {
				id = alt
				;({ r,res } = await sendOn(id))
				continue
			}
			// No other account: the session's own login keeps the work going.
			r = await send(null)
			res = asResp(r)
			id = L.BASE
			break
		}
		recordReading($,id,res)
		if (res.status === 429 && s.mode === 'switch') {
			const alt = L.pickAccount(s,accounts.filter(a => !tried.has(a)),rt.usage,Date.now(),{ kind,current: null })
			if (!alt) break
			event($,`${L.label(id)} hit its limit → request resent on ${L.label(alt)}.`,true)
			id = alt
			;({ r,res } = await sendOn(id))
			continue
		}
		break
	}
	if (res && id !== L.BASE && res.status !== 401) noteActive($,kind,id)
	return r
}

function pauseText(now: number,until: number): string {
	const s = rt.settings
	return `⏸ Claudia: accounts are at the ${s.threshold}% limit. At ${L.fmtClock(until,now)} (in ${L.fmtDuration(until - now)}) ${
		s.autoContinue ? 'I will continue where I stopped.' : 'you can continue.'
	}`
}

async function gateStep($: EngineInterface): Promise<string | null> {
	await ready($)
	const now = Date.now()
	if (activeProv() || rt.settings.mode === 'off' || anyFree(now)) return null
	const until = schedulePause($,now)
	return pauseText(now,until)
}

async function afterTurn($: EngineInterface,reason: string) {
	await flush($)
	if (reason === 'error' && rt.loaded && !activeProv() && rt.settings.mode !== 'off' && !anyFree(Date.now()) && !rt.engineAutoContinue) {
		schedulePause($,Date.now())
	}
}

function dropPendingResume($: EngineInterface) {
	if (rt.pause.cancel && anyFree(Date.now())) {
		rt.pause.cancel()
		rt.pause = { until: 0,forId: null,seq: rt.pause.seq + 1,cancel: null }
		schedulePublish($)
	}
}

const display = (text: string) => ({ text,isTextDisplayOnly: true as const })

async function runCommand($: EngineInterface,args: string) {
	await ready($)
	await loadConf($)
	const [word = '',...rest] = args.trim().split(/\s+/)
	const arg = word.toLowerCase()
	const tail = rest.join(' ')
	if (arg === 'overdrive') {
		await toggleOverdrive($)
		return display(rt.settings.overdrive ? 'Claudia OVERDRIVE on.' : 'Claudia Overdrive off.')
	}
	if (arg === 'status') return display(statusText())
	if (arg === 'login' || arg === 'connect') {
		await connectAccount($)
		rt.page = 'accounts'
		await publish($)
		await $.ui.open({ id: MENU_ID,title: 'Claudia',focus: true,closeOnEscape: true,rows: 40 })
		focusOn($,`code-${rt.addSeq}`)
		return display(`Authorize in the browser, then paste the code into the Claudia panel. Link: ${rt.login?.url ?? ''}`)
	}
	if (arg === 'mode') {
		const want = tail.toLowerCase()
		if (!want) return display(`Lazy mode : ${rt.settings.lazy}. Change it: /claudia mode off|lite|full|ultra`)
		if (!(Q.LEVELS as readonly string[]).includes(want)) return display('Level: off, lite, full or ultra.')
		await setLazy($,want as Q.Level)
		return display(`Lazy mode : ${want}.`)
	}
	if (arg === 'prompt') {
		const want = tail.toLowerCase()
		if (want === 'on' || want === 'off') {
			if ((want === 'on') !== rt.settings.promptEdit) await togglePromptEdit($)
			return display(`Edited prompt ${rt.settings.promptEdit ? 'on' : 'off'} · ${promptPath()} · ${rt.promptInfo}`)
		}
		await openPrompt($)
		return display(`${promptPath()} · edited prompt ${rt.settings.promptEdit ? 'on' : 'off (turn it on: /claudia prompt on)'}`)
	}
	if (arg === 'provider') {
		const id = tail.trim()
		if (!id) return display(`Providers : ${rt.conf.providers.map(p => (p.id === rt.conf.active ? `[${p.id}]` : p.id)).join(', ') || 'none'}`)
		await useProvider($,['off','claude'].includes(id.toLowerCase()) ? null : id)
		return display(activeProv() ? `Provider : ${rt.conf.active}` : 'Provider : Claude accounts')
	}
	if (arg === 'model') {
		const p = activeProv()
		if (!p) return display('Pick a provider first: /claudia provider <id>')
		rt.sel = p.id
		rt.slot = 'model'
		await editSel($,x => void (x.model = tail.trim()),`Main model: ${tail.trim() || 'as asked'}.`)
		return display(`${p.id} main model : ${tail.trim() || 'whatever Claude Code asks for'}`)
	}
	await publish($)
	await $.ui.open({ id: MENU_ID,title: 'Claudia',focus: true,closeOnEscape: true,rows: 40 })
	return display('Claudia menu opened.')
}

const overdriveOn = () => !activeProv() && rt.settings.overdrive && routable().length >= 2

export const register: Register = on => {
	on('http.fetch',async ($,e,next) => {
		const kind = next.origin.plugin === 'engine' ? L.apiKind(e.url,e.init?.method) : null
		if (!kind) return next(e)
		await ready($)
		const ua = Object.entries(e.init?.headers ?? {}).find(([k]) => k.toLowerCase() === 'user-agent')?.[1]
		if (ua && !rt.ua) rt.ua = ua
		await loadConf($)
		const p = activeProv()
		if (p) return viaProvider($,e,x => next(x as typeof e),p,kind) as ReturnType<typeof next>
		if (kind === 'count') return next(e)
		return routeRequest($,e,headers => (headers ? next({ ...e,init: { ...e.init,headers } }) : next(e))) as ReturnType<typeof next>
	}).catch(($,e,next) => {
		// a provider was chosen: never fall back to sending the conversation to Anthropic
		if (rt.conf.active && next.origin.plugin === 'engine' && L.apiKind(e.url,e.init?.method)) return errResp(502,'Claudia: the request could not be sent to the provider.')
		return next(e)
	})

	on('turn.step',async function* ($,e,next) {
		const text = await gateStep($)
		if (text === null) return yield* next(e)
		yield { kind: 'text',index: 0,text }
		yield { kind: 'stop',stopReason: 'end_turn',usage: null }
		return { turnId: e.turnId,index: e.index,answer: text,toolUses: [],stopReason: 'end_turn',usage: null }
	})

	on('turn.start',async ($,e,next) => {
		rt.turnStart = Date.now()
		return next(e)
	}).catch(($,e,next) => next(e))

	on('turn.complete',async ($,e,next) => {
		const r = await next(e)
		if (rt.turnStart) {
			rt.busyMs += Date.now() - rt.turnStart
			rt.turns++
			rt.turnStart = 0
		}
		await afterTurn($,e.reason)
		await readSession($)
		schedulePublish($)
		return r
	})

	on('prompt.submit',async ($,e,next) => {
		if (e.origin.kind === 'composer') {
			// A prompt the person types while we wait takes over from our pending "continue".
			dropPendingResume($)
			const lv = /^\/claudia:lazy\s+(off|lite|full|ultra)\b/i.exec(e.text.trim())?.[1]?.toLowerCase() as Q.Level | undefined
			if (lv) await setLazy($,lv)
			else if (Q.isOffPhrase(e.text)) await setLazy($,'off')
		}
		// Our own "continue" tells the model what happened, out of the person's sight.
		if (e.origin.kind === 'plugin' && e.origin.name === 'claudia') return next({ ...e,context: [...(e.context ?? []),RESUME_NOTE] })
		return next(e)
	}).catch(($,e,next) => next(e))

	on('prompt.compose',async ($,e,next) => {
		const r = await next(e)
		if (rt.exporting) return r
		await ready($)
		const seen = r.sections.map(x => ({ id: x.id,chars: x.text.length,scope: x.scope }))
		if (seen.map(x => x.id).join() !== rt.secs.map(x => x.id).join()) schedulePublish($)
		rt.secs = seen
		let secs: Q.Sec[] = [...r.sections]
		if (rt.settings.promptEdit) secs = await editedSections($,secs)
		if (rt.settings.promptOff.length) secs = secs.filter(x => !rt.settings.promptOff.includes(x.id))
		if (overdriveOn()) secs.push({ id: 'claudia:overdrive',text: OVERDRIVE_SECTION,scope: 'session' })
		const lazy = lazySection()
		if (lazy) secs.push({ id: 'claudia:lazy',text: lazy,scope: 'session' })
		return { ...r,sections: secs }
	})

	on('prompt.context',async ($,e,next) => {
		const r = await next(e)
		await ready($)
		if (rt.settings.lazy === 'off' || !rt.settings.lazyMap) return r
		const map = await codeMap($)
		return map ? { ...r,blocks: [...r.blocks,{ name: 'codebaseMap',text: map }] } : r
	}).catch(($,e,next) => next(e))

	on('agent.spawn',async ($,e,next) => {
		await ready($)
		const lazy = rt.settings.lazySubagents ? lazySection() : ''
		return next(lazy ? { ...e,prompt: `${lazy}\n\n---\n\n${e.prompt}` } : e)
	}).catch(($,e,next) => next(e))

	on('agent.offer',{ agent: `claudia:${LIGHT_AGENT}` },async ($,e,next) => (overdriveOn() ? next(e) : { isOffered: false })).catch(($,e,next) =>
		next(e),
	)

	on('ui.render',{ component: 'Pane',requestId: MENU_ID },async ($,e) => {
		// its buttons write files under the folder load() finds
		await ready($)
		const view = await read($,VIEW)
		return renderMenu($,e,view,makeActions($))
	})

	// the ring's place, for the arrows below: a click, Tab, the engine's arrows or our own moves
	on('ui.focus',{ component: 'Pane',requestId: MENU_ID },async ($,e,next) => {
		const r = await next(e)
		if (!r.deny) rt.focus = e.element ?? null
		return r
	}).catch(($,e,next) => next(e))

	// the engine walks a pane with up and down alone: on our buttons the arrows walk rows and
	// columns, and left or right on the tabs opens the next one; fields and dropdowns keep their keys
	on('ui.key',{ component: 'Pane',requestId: MENU_ID,key: ['left','right','up','down'] },async ($,e,next) => {
		const cur = rt.focus
		if (e.ctrl || e.shift || e.meta || !cur || !NAV.btns.has(cur)) return next(e)
		const to = navStep(NAV.rows,cur,e.key,`tab-${rt.page}`)
		if (!to) return next(e)
		focusOn($,to)
		if (to.startsWith('tab-') && (e.key === 'left' || e.key === 'right')) void makeActions($).page(to.slice(4) as ClaudiaPage)().catch(() => undefined)
		return {}
	}).catch(($,e,next) => next(e))

	on('ui.render',{ component: 'StatusLine' },async ($,e,next) => {
		const view = await read($,VIEW)
		const rest = await next(e)
		return view.settings.statusLine ? renderStatusLine($,e,view,rest) : rest
	}).catch(($,e,next) => next(e))

	on('ui.render',{ component: 'Underlay' },async ($,e,next) => {
		const view = await read($,VIEW)
		if (!view.settings.overdrive || !view.settings.fire || view.activeProv) return next(e)
		const tbl = $.ui.resolve(e)
		if (!('Client' in tbl)) return next(e)
		const { Box } = tbl
		return (
			<Box width="100%" height="100%">
				<tbl.Client key="fire" module="./fire.tsx" props={{ mode: 'full' }} width="100%" height="100%" />
			</Box>
		)
	}).catch(($,e,next) => next(e))

	// The band above the prompt: lazy mode's level, the session's figures and the skills; under it,
	// Overdrive's fire on the main screen, where there is no underlay.
	on('ui.render',{ component: 'AbovePrompt' },async ($,e,next) => {
		const view = await read($,VIEW)
		const props = e.props as { bodyColumns?: number; hasSurvey?: boolean }
		if (props.hasSurvey === true) return next(e)
		const tbl = $.ui.resolve(e)
		const fire = view.settings.overdrive && view.settings.fire && !view.activeProv && e.viewport?.isFullscreen !== true && 'Client' in tbl
		if (!view.settings.band && !fire) return next(e)
		const cols = Math.max(20,props.bodyColumns ?? e.viewport?.columns ?? 80)
		return (
			<tbl.Box flexDirection="column">
				{view.settings.band && renderBand($,e,view,makeActions($),cols)}
				{fire && 'Client' in tbl && <tbl.Client key="band-fire" module="./fire.tsx" props={{ mode: 'band' }} width={cols} height={3} />}
			</tbl.Box>
		)
	}).catch(($,e,next) => next(e))

	on('session.end',async ($,e,next) => {
		await flush($).catch(() => undefined)
		return next(e)
	})

	on('session.start',async ($,e,next) => {
		const r = await next(e)
		await startSession($)
		return r
	})

	on('command.run',{ command: COMMAND },async ($,e) => runCommand($,e.args)).catch(() => ({
		text: 'The Claudia menu could not open. /claudia status shows it as text.',
		isTextDisplayOnly: true as const,
	}))
}
