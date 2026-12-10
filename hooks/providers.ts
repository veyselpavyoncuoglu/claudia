// Providers: config, request and response translation. Pure, no $, so tests call it directly.

export const FORMATS = ['anthropic','openai','responses','gemini'] as const
export const AUTHS = ['bearer','x-api-key','api-key','x-goog-api-key','none'] as const
export const MIMICS = ['none','claude-code','codex','openai-js'] as const

export type Fmt = (typeof FORMATS)[number]
export type Auth = (typeof AUTHS)[number]
export type Mimic = (typeof MIMICS)[number]

export type Prov = {
	id: string
	format: Fmt
	url: string
	key: string
	auth: Auth
	/** whose requests to look like */
	mimic: Mimic
	userAgent: string
	/** '' keeps the model Claude Code asks for (anthropic format only) */
	model: string
	/** for haiku requests (titles, quick checks) */
	smallModel: string
	/** part of the asked model id -> model to send */
	modelMap: Record<string,string>
	models: string[]
	/** null or '' deletes a header */
	headers: Record<string,string | null>
	/** merged over the request body, null deletes a field */
	body: Record<string,unknown>
	/** full request url, {model} is replaced */
	endpoint: string
	modelsUrl: string
	balanceUrl: string
	balancePath: string
	stream: boolean
	/** responses format: where the system prompt goes, '' picks by mimic */
	systemAs: '' | 'instructions' | 'developer'
	/** caps max_tokens, 0 sends what Claude Code asks for */
	maxTokens: number
}

export type Conf = { active: string | null; providers: Prov[] }

/** What a request needs from the session. */
export type Ctx = { ua: string; sid: string }

const str = (v: unknown,d = '') => (typeof v === 'string' ? v.trim() : d)
const pick = <T extends string>(v: unknown,list: readonly T[],d: T): T => (list.includes(v as T) ? (v as T) : d)
const isObj = (v: unknown): v is Record<string,any> => v !== null && typeof v === 'object' && !Array.isArray(v)

export const defaultAuth = (f: Fmt): Auth => (f === 'anthropic' ? 'x-api-key' : f === 'gemini' ? 'x-goog-api-key' : 'bearer')

export function normProv(raw: unknown): Prov | null {
	if (!isObj(raw)) return null
	const id = str(raw.id).replace(/[^\w.-]/g,'-')
	if (!id) return null
	const format = pick(raw.format,FORMATS,'openai')
	const strMap = (v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k,x]) => k && typeof x === 'string')) : {}) as Record<string,string>
	const headers: Record<string,string | null> = {}
	if (isObj(raw.headers)) for (const [k,v] of Object.entries(raw.headers)) if (typeof v === 'string' || v === null) headers[k.toLowerCase()] = v
	return {
		id,
		format,
		url: str(raw.url).replace(/\/+$/,''),
		key: str(raw.key),
		auth: pick(raw.auth,AUTHS,defaultAuth(format)),
		mimic: pick(raw.mimic,MIMICS,'none'),
		userAgent: str(raw.userAgent),
		model: str(raw.model),
		smallModel: str(raw.smallModel),
		modelMap: strMap(raw.modelMap),
		models: Array.isArray(raw.models) ? [...new Set(raw.models.filter((m: unknown): m is string => typeof m === 'string' && m !== ''))] : [],
		headers,
		body: isObj(raw.body) ? { ...raw.body } : {},
		endpoint: str(raw.endpoint),
		modelsUrl: str(raw.modelsUrl),
		balanceUrl: str(raw.balanceUrl),
		balancePath: str(raw.balancePath),
		stream: raw.stream !== false,
		systemAs: raw.systemAs === 'instructions' || raw.systemAs === 'developer' ? raw.systemAs : '',
		maxTokens: typeof raw.maxTokens === 'number' && raw.maxTokens > 0 ? Math.floor(raw.maxTokens) : 0,
	}
}

export function normConf(raw: unknown): Conf {
	const list: Prov[] = []
	const src = isObj(raw) && Array.isArray(raw.providers) ? raw.providers : []
	for (const r of src) {
		const p = normProv(r)
		if (p && !list.some(x => x.id === p.id)) list.push(p)
	}
	const act = isObj(raw) && typeof raw.active === 'string' && list.some(p => p.id === raw.active) ? raw.active : null
	return { active: act,providers: list }
}

/** The file as the person reads it: defaults written out so every option is visible. */
export const confText = (c: Conf) => `${JSON.stringify(c,null,2)}\n`

// ---------- adding one from a pasted key or url ----------

const KEY_HINTS: [RegExp,Partial<Prov>][] = [
	[/^sk-ant-api/,{ id: 'anthropic',format: 'anthropic',url: 'https://api.anthropic.com' }],
	[/^sk-ant-oat/,{ id: 'claude',format: 'anthropic',url: 'https://api.anthropic.com',auth: 'bearer' }],
	[/^sk-or-/,{ id: 'openrouter',format: 'openai',url: 'https://openrouter.ai/api/v1' }],
	[/^AIza/,{ id: 'gemini',format: 'gemini',url: 'https://generativelanguage.googleapis.com/v1beta' }],
	[/^xai-/,{ id: 'xai',format: 'openai',url: 'https://api.x.ai/v1' }],
	[/^gsk_/,{ id: 'groq',format: 'openai',url: 'https://api.groq.com/openai/v1' }],
	[/^sk-(proj|svcacct)-/,{ id: 'openai',format: 'responses',url: 'https://api.openai.com/v1' }],
]

export type Added = { prov: Prov } | { error: string }

/** "key", "url key" or "url": a new provider, its format guessed from the url or the key. */
export function parseAdd(text: string,taken: readonly string[]): Added {
	const parts = text.trim().split(/\s+/).filter(Boolean)
	const url = parts.find(t => /^https?:\/\//i.test(t)) ?? ''
	const key = parts.find(t => t !== url) ?? ''
	if (/^sk-ant-admin/.test(key)) return { error: 'An admin key cannot call models, use a normal API key.' }
	let base: Partial<Prov> = {}
	if (url) {
		let u: URL
		try {
			u = new URL(url)
		} catch {
			return { error: 'Could not read the address.' }
		}
		const host = u.hostname.replace(/^(api|www)\./,'')
		base = { id: host.split('.')[0] || 'provider',url: url.replace(/\/+$/,''),format: 'openai' }
		const low = url.toLowerCase()
		if (low.includes('generativelanguage.googleapis.com') && !low.includes('/openai')) base.format = 'gemini'
		else if (low.includes('chatgpt.com/backend-api/codex')) Object.assign(base,{ format: 'responses',mimic: 'codex' })
		else if (/\/v1\/messages\/?$/.test(low)) Object.assign(base,{ format: 'anthropic',url: base.url!.replace(/\/v1\/messages$/i,'') })
		else if (/\/chat\/completions\/?$/.test(low)) Object.assign(base,{ format: 'openai',url: base.url!.replace(/\/chat\/completions$/i,'') })
		else if (/\/responses\/?$/.test(low)) Object.assign(base,{ format: 'responses',url: base.url!.replace(/\/responses$/i,'') })
		else if (u.hostname === 'api.anthropic.com' || /\/anthropic(\/|$)/.test(u.pathname)) base.format = 'anthropic'
	} else {
		const hint = KEY_HINTS.find(([re]) => re.test(key))
		if (!hint) return { error: key ? 'Unknown key type: paste "url key".' : 'Paste a key or an address.' }
		base = { ...hint[1] }
	}
	let id = base.id!
	for (let n = 2; taken.includes(id); n++) id = `${base.id}-${n}`
	const prov = normProv({ ...base,id,key })!
	return { prov }
}

// ---------- urls and headers ----------

function apiBase(p: Prov): string {
	const u = p.url.replace(/\/+$/,'')
	if (p.format === 'anthropic') return u.replace(/\/v1$/,'')
	let path = ''
	try {
		path = new URL(u).pathname
	} catch {
		return u
	}
	if (path === '' || path === '/') return `${u}${p.format === 'gemini' ? '/v1beta' : '/v1'}`
	return u
}

const gemId = (m: string) => m.replace(/^models\//,'')

/** Where a model request goes. `rest` is the engine's path after /v1/messages (anthropic only). */
export function callUrl(p: Prov,model: string,stream: boolean,rest = ''): string {
	if (p.endpoint) return p.endpoint.split('{model}').join(encodeURIComponent(model)) + rest
	const b = apiBase(p)
	if (p.format === 'anthropic') return `${b}/v1/messages${rest}`
	if (p.format === 'openai') return `${b}/chat/completions`
	if (p.format === 'responses') return `${b}/responses`
	return `${b}/models/${gemId(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`
}

export function modelsUrl(p: Prov): string {
	if (p.modelsUrl) return p.modelsUrl
	const b = apiBase(p)
	if (p.format === 'anthropic') return `${b}/v1/models?limit=1000`
	if (p.format === 'gemini') return `${b}/models?pageSize=1000`
	return `${b}/models`
}

export function authHeaders(p: Prov): Record<string,string> {
	if (!p.key || p.auth === 'none') return {}
	if (p.auth === 'bearer') return { authorization: `Bearer ${p.key}` }
	return { [p.auth]: p.key }
}

export const CODEX_VERSION = '0.175.0'

export function mimicHeaders(p: Prov,ctx: Ctx): Record<string,string> {
	if (p.mimic === 'claude-code') return { 'user-agent': ctx.ua || 'claude-cli/2.1.341 (external, cli)','x-app': 'cli' }
	if (p.mimic === 'codex') {
		return {
			originator: 'codex_cli_rs',
			'user-agent': `codex_cli_rs/${CODEX_VERSION} (Windows 10.0.26100; x86_64) WindowsTerminal`,
			'session-id': ctx.sid,
			'thread-id': ctx.sid,
		}
	}
	if (p.mimic === 'openai-js') {
		return {
			'user-agent': 'OpenAI/JS 5.23.2',
			'x-stainless-lang': 'js',
			'x-stainless-package-version': '5.23.2',
			'x-stainless-os': 'Windows',
			'x-stainless-arch': 'x64',
			'x-stainless-runtime': 'node',
			'x-stainless-runtime-version': 'v22.20.0',
			'x-stainless-retry-count': '0',
		}
	}
	return {}
}

/** Lower-cased merge; null or '' in `over` deletes. */
export function mergeHeaders(base: Record<string,string>,over: Record<string,string | null>): Record<string,string> {
	const out: Record<string,string> = {}
	for (const [k,v] of Object.entries(base)) out[k.toLowerCase()] = v
	for (const [k,v] of Object.entries(over)) {
		if (v === null || v === '') delete out[k.toLowerCase()]
		else out[k.toLowerCase()] = v
	}
	return out
}

/** Our own request (models, balance, translated calls): profile, user agent, auth, then the person's headers. */
export function ownHeaders(p: Prov,ctx: Ctx,base: Record<string,string> = {}): Record<string,string> {
	const ua: Record<string,string> = p.userAgent ? { 'user-agent': p.userAgent } : {}
	return mergeHeaders({ ...base,...mimicHeaders(p,ctx),...ua,...authHeaders(p) },p.headers)
}

const DROP = new Set(['authorization','x-api-key','cookie','content-length','host'])

/** An engine request moved to an anthropic-format provider: its headers, the session's credential swapped out. */
export function anthHeaders(orig: Record<string,string>,p: Prov,ctx: Ctx): Record<string,string> {
	const out: Record<string,string> = {}
	for (const [k,v] of Object.entries(orig)) if (!DROP.has(k.toLowerCase())) out[k.toLowerCase()] = v
	const beta = out['anthropic-beta']
	// the OAuth beta only goes with a subscription token
	if (beta !== undefined && !p.key.startsWith('sk-ant-oat')) {
		const kept = beta.split(',').map(s => s.trim()).filter(s => s && !s.startsWith('oauth-')).join(',')
		if (kept) out['anthropic-beta'] = kept
		else delete out['anthropic-beta']
	}
	return ownHeaders(p,ctx,out)
}

export function pickModel(p: Prov,asked: string): string {
	const low = asked.toLowerCase()
	for (const [k,v] of Object.entries(p.modelMap)) if (v && low.includes(k.toLowerCase())) return v
	if (low.includes('haiku') && p.smallModel) return p.smallModel
	return p.model || asked
}

/** Body fields over ours; null deletes. */
export function mergeBody(base: Record<string,unknown>,over: Record<string,unknown>): Record<string,unknown> {
	const out = { ...base }
	for (const [k,v] of Object.entries(over)) {
		if (v === null) delete out[k]
		else out[k] = v
	}
	return out
}

// ---------- Anthropic request -> provider request ----------

type Blk = Record<string,any>

export function sysText(s: unknown): string {
	if (typeof s === 'string') return s
	if (!Array.isArray(s)) return ''
	return s
		.filter((b: Blk) => isObj(b) && b.type === 'text' && typeof b.text === 'string' && !b.text.startsWith('x-anthropic-billing-header'))
		.map((b: Blk) => b.text)
		.join('\n\n')
}

const blocks = (c: unknown): Blk[] => (typeof c === 'string' ? [{ type: 'text',text: c }] : Array.isArray(c) ? c.filter(isObj) : [])

function hash(s: string): string {
	let h = 5381
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
	return h.toString(36).padStart(6,'0').slice(-6)
}

/** Function names other APIs accept: 64 characters of [a-zA-Z0-9_.:-]. */
export function shortName(n: string): string {
	const clean = n.replace(/[^\w.:-]/g,'_')
	return clean.length <= 64 ? clean : `${clean.slice(0,57)}_${hash(n)}`
}

const safeId = (id: unknown,i: number) => (typeof id === 'string' && id ? id.replace(/[^\w-]/g,'_') : `call_${i}_${hash(String(Math.random()))}`)

function schema(s: unknown): Record<string,unknown> {
	if (!isObj(s)) return { type: 'object',properties: {} }
	const { $schema,...rest } = s
	return rest
}

const dataUrl = (b: Blk): string | null => {
	const src = b.source
	if (!isObj(src)) return null
	if (src.type === 'base64' && typeof src.data === 'string') return `data:${src.media_type ?? 'application/octet-stream'};base64,${src.data}`
	if (src.type === 'url' && typeof src.url === 'string') return src.url
	return null
}

const docText = (b: Blk): string | null => (isObj(b.source) && b.source.type === 'text' && typeof b.source.data === 'string' ? b.source.data : null)

/** A tool result as text plus the images it carried. */
function toolResult(b: Blk): { text: string; imgs: Blk[] } {
	const parts = blocks(b.content)
	let text = parts.filter(x => x.type === 'text').map(x => x.text).join('\n')
	if (!text) text = parts.length ? '(see the image below)' : '(no output)'
	if (b.is_error === true) text = `Error: ${text}`
	return { text,imgs: parts.filter(x => x.type === 'image') }
}

/** Every function name the request uses, short form -> Claude Code's name. */
export function nameMap(req: Blk): Record<string,string> {
	const names: Record<string,string> = {}
	for (const t of Array.isArray(req.tools) ? req.tools : []) if (isObj(t) && typeof t.name === 'string') names[shortName(t.name)] = t.name
	for (const m of Array.isArray(req.messages) ? req.messages : []) {
		for (const b of blocks(m?.content)) if (b.type === 'tool_use' && typeof b.name === 'string') names[shortName(b.name)] = b.name
	}
	return names
}

const userTools = (req: Blk): Blk[] => (Array.isArray(req.tools) ? req.tools.filter((t: Blk) => isObj(t) && typeof t.name === 'string' && isObj(t.input_schema)) : [])

function chatPart(b: Blk): Blk | null {
	if (b.type === 'text' && typeof b.text === 'string') return { type: 'text',text: b.text }
	if (b.type === 'image') {
		const u = dataUrl(b)
		return u ? { type: 'image_url',image_url: { url: u } } : null
	}
	if (b.type === 'document') {
		const t = docText(b)
		if (t !== null) return { type: 'text',text: t }
		const u = dataUrl(b)
		return u ? { type: 'file',file: { filename: b.title ?? 'document.pdf',file_data: u } } : null
	}
	return null
}

export function toChat(req: Blk,model: string,stream: boolean): Blk {
	const msgs: Blk[] = []
	const sys = sysText(req.system)
	if (sys) msgs.push({ role: 'system',content: sys })
	for (const m of Array.isArray(req.messages) ? req.messages : []) {
		const bs = blocks(m?.content)
		if (m?.role === 'assistant') {
			const text = bs.filter(b => b.type === 'text').map(b => b.text).join('')
			const calls = bs
				.filter(b => b.type === 'tool_use')
				.map((b,i) => ({ id: safeId(b.id,i),type: 'function',function: { name: shortName(b.name),arguments: JSON.stringify(b.input ?? {}) } }))
			if (!text && !calls.length) continue
			const msg: Blk = { role: 'assistant',content: text || null }
			if (calls.length) msg.tool_calls = calls
			msgs.push(msg)
			continue
		}
		const parts: Blk[] = []
		for (const b of bs) {
			if (b.type === 'tool_result') {
				const r = toolResult(b)
				msgs.push({ role: 'tool',tool_call_id: safeId(b.tool_use_id,0),content: r.text })
				for (const img of r.imgs) {
					const p = chatPart(img)
					if (p) parts.push(p)
				}
				continue
			}
			const p = chatPart(b)
			if (p) parts.push(p)
		}
		if (!parts.length) continue
		msgs.push({ role: 'user',content: parts.every(p => p.type === 'text') ? parts.map(p => p.text).join('\n\n') : parts })
	}
	const body: Blk = { model,messages: msgs,stream }
	if (typeof req.max_tokens === 'number') body.max_tokens = req.max_tokens
	if (typeof req.temperature === 'number' && req.temperature !== 1) body.temperature = req.temperature
	if (typeof req.top_p === 'number') body.top_p = req.top_p
	if (Array.isArray(req.stop_sequences) && req.stop_sequences.length) body.stop = req.stop_sequences
	if (stream) body.stream_options = { include_usage: true }
	const tools = userTools(req)
	if (tools.length) {
		body.tools = tools.map(t => ({ type: 'function',function: { name: shortName(t.name),description: t.description ?? '',parameters: schema(t.input_schema) } }))
		const tc = req.tool_choice
		if (isObj(tc)) {
			if (tc.type === 'any') body.tool_choice = 'required'
			else if (tc.type === 'none') body.tool_choice = 'none'
			else if (tc.type === 'tool' && typeof tc.name === 'string') body.tool_choice = { type: 'function',function: { name: shortName(tc.name) } }
			if (tc.disable_parallel_tool_use === true) body.parallel_tool_calls = false
		}
	}
	return body
}

function respPart(b: Blk): Blk | null {
	if (b.type === 'text' && typeof b.text === 'string') return { type: 'input_text',text: b.text }
	if (b.type === 'image') {
		const u = dataUrl(b)
		return u ? { type: 'input_image',image_url: u } : null
	}
	if (b.type === 'document') {
		const t = docText(b)
		if (t !== null) return { type: 'input_text',text: t }
		const u = dataUrl(b)
		return u ? { type: 'input_file',filename: b.title ?? 'document.pdf',file_data: u } : null
	}
	return null
}

export function toResponses(req: Blk,model: string,stream: boolean,p: Prov,ctx: Ctx): Blk {
	const input: Blk[] = []
	const sys = sysText(req.system)
	const asDev = p.systemAs === 'developer' || (p.systemAs === '' && p.mimic === 'codex')
	if (sys && asDev) input.push({ type: 'message',role: 'developer',content: [{ type: 'input_text',text: sys }] })
	for (const m of Array.isArray(req.messages) ? req.messages : []) {
		const bs = blocks(m?.content)
		if (m?.role === 'assistant') {
			const text = bs.filter(b => b.type === 'text').map(b => b.text).join('')
			if (text) input.push({ type: 'message',role: 'assistant',content: [{ type: 'output_text',text }] })
			bs.filter(b => b.type === 'tool_use').forEach((b,i) =>
				input.push({ type: 'function_call',call_id: safeId(b.id,i),name: shortName(b.name),arguments: JSON.stringify(b.input ?? {}) }),
			)
			continue
		}
		const parts: Blk[] = []
		for (const b of bs) {
			if (b.type === 'tool_result') {
				const r = toolResult(b)
				input.push({ type: 'function_call_output',call_id: safeId(b.tool_use_id,0),output: r.text })
				for (const img of r.imgs) {
					const x = respPart(img)
					if (x) parts.push(x)
				}
				continue
			}
			const x = respPart(b)
			if (x) parts.push(x)
		}
		if (parts.length) input.push({ type: 'message',role: 'user',content: parts })
	}
	const body: Blk = { model,input,stream,store: false }
	if (sys && !asDev) body.instructions = sys
	if (typeof req.max_tokens === 'number') body.max_output_tokens = req.max_tokens
	const tools = userTools(req)
	if (tools.length) {
		body.tools = tools.map(t => ({ type: 'function',name: shortName(t.name),description: t.description ?? '',parameters: schema(t.input_schema),strict: false }))
		const tc = req.tool_choice
		body.tool_choice = 'auto'
		if (isObj(tc)) {
			if (tc.type === 'any') body.tool_choice = 'required'
			else if (tc.type === 'none') body.tool_choice = 'none'
			else if (tc.type === 'tool' && typeof tc.name === 'string') body.tool_choice = { type: 'function',name: shortName(tc.name) }
		}
		body.parallel_tool_calls = !(isObj(tc) && tc.disable_parallel_tool_use === true)
	}
	if (p.mimic === 'codex') {
		// what Codex CLI sends; the ChatGPT backend refuses max_output_tokens
		delete body.max_output_tokens
		Object.assign(body,{
			tool_choice: body.tool_choice ?? 'auto',
			parallel_tool_calls: body.parallel_tool_calls ?? true,
			reasoning: { effort: 'medium',summary: 'auto' },
			store: false,
			stream: true,
			include: ['reasoning.encrypted_content'],
			prompt_cache_key: ctx.sid,
		})
	}
	return body
}

const gemPart = (b: Blk): Blk | null => {
	if (b.type === 'text' && typeof b.text === 'string') return { text: b.text }
	if ((b.type === 'image' || b.type === 'document') && isObj(b.source)) {
		if (b.source.type === 'base64') return { inlineData: { mimeType: b.source.media_type ?? 'application/octet-stream',data: b.source.data } }
		if (b.source.type === 'text') return { text: b.source.data }
		if (b.source.type === 'url') return { text: `[${b.type}: ${b.source.url}]` }
	}
	return null
}

// Gemini wants the thought signatures it gave; this documented value skips the check for calls it never signed.
const SKIP_SIG = 'skip_thought_signature_validator'

export function toGemini(req: Blk): Blk {
	const contents: Blk[] = []
	const nameOf: Record<string,string> = {}
	const push = (role: string,parts: Blk[]) => {
		if (!parts.length) return
		const last = contents[contents.length - 1]
		if (last && last.role === role) last.parts.push(...parts)
		else contents.push({ role,parts })
	}
	for (const m of Array.isArray(req.messages) ? req.messages : []) {
		const bs = blocks(m?.content)
		if (m?.role === 'assistant') {
			const parts: Blk[] = []
			for (const b of bs) {
				if (b.type === 'text' && b.text) parts.push({ text: b.text })
				if (b.type === 'tool_use') {
					nameOf[b.id] = shortName(b.name)
					parts.push({ functionCall: { name: shortName(b.name),args: isObj(b.input) ? b.input : {} },thoughtSignature: SKIP_SIG })
				}
			}
			push('model',parts)
			continue
		}
		const parts: Blk[] = []
		const after: Blk[] = []
		for (const b of bs) {
			if (b.type === 'tool_result') {
				const r = toolResult(b)
				parts.push({ functionResponse: { name: nameOf[b.tool_use_id] ?? 'tool',response: b.is_error === true ? { error: r.text } : { result: r.text } } })
				for (const img of r.imgs) {
					const x = gemPart(img)
					if (x) after.push(x)
				}
				continue
			}
			const x = gemPart(b)
			if (x) after.push(x)
		}
		push('user',[...parts,...after])
	}
	const body: Blk = { contents }
	const sys = sysText(req.system)
	if (sys) body.systemInstruction = { parts: [{ text: sys }] }
	const gen: Blk = {}
	if (typeof req.max_tokens === 'number') gen.maxOutputTokens = req.max_tokens
	if (typeof req.temperature === 'number' && req.temperature !== 1) gen.temperature = req.temperature
	if (typeof req.top_p === 'number') gen.topP = req.top_p
	if (Array.isArray(req.stop_sequences) && req.stop_sequences.length) gen.stopSequences = req.stop_sequences
	body.generationConfig = gen
	const tools = userTools(req)
	if (tools.length) {
		body.tools = [{ functionDeclarations: tools.map(t => ({ name: shortName(t.name),description: t.description ?? '',parametersJsonSchema: schema(t.input_schema) })) }]
		const tc = req.tool_choice
		if (isObj(tc)) {
			if (tc.type === 'any') body.toolConfig = { functionCallingConfig: { mode: 'ANY' } }
			else if (tc.type === 'none') body.toolConfig = { functionCallingConfig: { mode: 'NONE' } }
			else if (tc.type === 'tool' && typeof tc.name === 'string') body.toolConfig = { functionCallingConfig: { mode: 'ANY',allowedFunctionNames: [shortName(tc.name)] } }
		}
	}
	return body
}

export const wantsStream = (p: Prov) => p.mimic === 'codex' || p.stream

/** The request with max_tokens under the provider's cap. */
export const capTokens = (req: Blk,p: Prov): Blk =>
	p.maxTokens > 0 && typeof req.max_tokens === 'number' && req.max_tokens > p.maxTokens ? { ...req,max_tokens: p.maxTokens } : req

/** The provider's request body for one Anthropic request, the person's body fields merged last. */
export function toProvider(raw: Blk,p: Prov,model: string,ctx: Ctx): Blk {
	const req = capTokens(raw,p)
	const stream = wantsStream(p)
	const body = p.format === 'openai' ? toChat(req,model,stream) : p.format === 'responses' ? toResponses(req,model,stream,p,ctx) : toGemini(req)
	return mergeBody(body,p.body)
}

// ---------- provider response -> Anthropic message ----------

export type Call = { id: string; name: string; input: unknown }

export type Msg = {
	id: string
	model: string
	text: string
	calls: Call[]
	stop: string
	usage: { input: number; output: number; cached: number }
}

export class ProvError extends Error {}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function args(s: unknown): unknown {
	if (isObj(s)) return s
	if (typeof s !== 'string' || s.trim() === '') return {}
	try {
		const v = JSON.parse(s)
		return isObj(v) ? v : {}
	} catch {
		return {}
	}
}

const textOf = (c: unknown): string =>
	typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => (typeof x === 'string' ? x : isObj(x) && typeof x.text === 'string' ? x.text : '')).join('') : ''

/** Server-sent events: each `data:` payload parsed, `[DONE]` and junk skipped. */
export function sseData(text: string): any[] {
	const out: any[] = []
	for (const ev of text.replace(/\r\n/g,'\n').split('\n\n')) {
		const data = ev
			.split('\n')
			.filter(l => l.startsWith('data:'))
			.map(l => l.slice(5).replace(/^ /,''))
			.join('\n')
		if (!data || data === '[DONE]') continue
		try {
			out.push(JSON.parse(data))
		} catch {
			// a keep-alive or a comment
		}
	}
	return out
}

const isSse = (text: string,ctype: string) => ctype.includes('text/event-stream') || /^(event|data):/m.test(text.slice(0,200))

function errText(j: any): string | null {
	if (!isObj(j)) return null
	const e = j.error
	if (typeof e === 'string') return e
	if (isObj(e) && typeof e.message === 'string') return e.message
	if (j.type === 'error' && typeof j.message === 'string') return j.message
	return null
}

function chatMsg(text: string,ctype: string,names: Record<string,string>): Msg {
	const m: Msg = { id: '',model: '',text: '',calls: [],stop: 'end_turn',usage: { input: 0,output: 0,cached: 0 } }
	let finish = ''
	let usage: any = null
	const acc: { id: string; name: string; args: string }[] = []
	const take = (j: any) => {
		const err = errText(j)
		if (err && !Array.isArray(j.choices)) throw new ProvError(err)
		if (typeof j.id === 'string' && !m.id) m.id = j.id
		if (typeof j.model === 'string' && !m.model) m.model = j.model
		if (isObj(j.usage)) usage = j.usage
		const c = Array.isArray(j.choices) ? j.choices[0] : null
		if (!isObj(c)) return
		if (typeof c.finish_reason === 'string') finish = c.finish_reason
		const d = isObj(c.delta) ? c.delta : isObj(c.message) ? c.message : {}
		m.text += textOf(d.content)
		for (const [i,tc] of (Array.isArray(d.tool_calls) ? d.tool_calls : []).entries()) {
			const at = typeof tc.index === 'number' ? tc.index : i
			const slot = (acc[at] ??= { id: '',name: '',args: '' })
			if (typeof tc.id === 'string' && tc.id) slot.id = tc.id
			if (typeof tc.function?.name === 'string') slot.name += tc.function.name
			const a = tc.function?.arguments
			if (typeof a === 'string') slot.args += a
			else if (isObj(a)) slot.args = JSON.stringify(a)
		}
	}
	if (isSse(text,ctype)) for (const j of sseData(text)) take(j)
	else take(JSON.parse(text))
	m.calls = acc.filter(Boolean).map((c,i) => ({ id: safeId(c.id,i),name: names[c.name] ?? c.name,input: args(c.args) }))
	m.stop = finish === 'length' ? 'max_tokens' : finish === 'content_filter' ? 'refusal' : m.calls.length ? 'tool_use' : 'end_turn'
	if (usage) {
		const cached = num(usage.prompt_tokens_details?.cached_tokens)
		m.usage = { input: Math.max(0,num(usage.prompt_tokens) - cached),output: num(usage.completion_tokens),cached }
	}
	return m
}

function responsesMsg(text: string,ctype: string,names: Record<string,string>): Msg {
	let resp: any = null
	const items: any[] = []
	if (isSse(text,ctype)) {
		for (const j of sseData(text)) {
			if (j.type === 'error' || j.type === 'response.failed') throw new ProvError(errText(j) ?? errText(j.response) ?? 'the response failed')
			if (j.type === 'response.output_item.done' && isObj(j.item)) items.push(j.item)
			if ((j.type === 'response.completed' || j.type === 'response.incomplete') && isObj(j.response)) resp = j.response
		}
		if (!resp) throw new ProvError('the response ended early (no response.completed)')
	} else {
		resp = JSON.parse(text)
		const err = errText(resp)
		if (err && !Array.isArray(resp.output)) throw new ProvError(err)
	}
	const out = Array.isArray(resp.output) && resp.output.length ? resp.output : items
	const m: Msg = { id: str(resp.id),model: str(resp.model),text: '',calls: [],stop: 'end_turn',usage: { input: 0,output: 0,cached: 0 } }
	for (const it of out) {
		if (it?.type === 'message') for (const c of Array.isArray(it.content) ? it.content : []) if (c?.type === 'output_text') m.text += c.text ?? ''
		if (it?.type === 'function_call') m.calls.push({ id: safeId(it.call_id ?? it.id,m.calls.length),name: names[it.name] ?? it.name,input: args(it.arguments) })
	}
	const why = resp.incomplete_details?.reason
	m.stop = why === 'max_output_tokens' ? 'max_tokens' : why === 'content_filter' ? 'refusal' : m.calls.length ? 'tool_use' : 'end_turn'
	const u = resp.usage
	if (isObj(u)) {
		const cached = num(u.input_tokens_details?.cached_tokens)
		m.usage = { input: Math.max(0,num(u.input_tokens) - cached),output: num(u.output_tokens),cached }
	}
	return m
}

function geminiMsg(text: string,ctype: string,names: Record<string,string>): Msg {
	const m: Msg = { id: '',model: '',text: '',calls: [],stop: 'end_turn',usage: { input: 0,output: 0,cached: 0 } }
	let finish = ''
	let usage: any = null
	const take = (j: any) => {
		const err = errText(j)
		if (err && !Array.isArray(j.candidates)) throw new ProvError(err)
		if (typeof j.responseId === 'string' && !m.id) m.id = j.responseId
		if (typeof j.modelVersion === 'string') m.model = j.modelVersion
		if (isObj(j.usageMetadata)) usage = j.usageMetadata
		const c = Array.isArray(j.candidates) ? j.candidates[0] : null
		if (!isObj(c)) {
			if (isObj(j.promptFeedback) && j.promptFeedback.blockReason) finish = 'SAFETY'
			return
		}
		if (typeof c.finishReason === 'string') finish = c.finishReason
		for (const part of Array.isArray(c.content?.parts) ? c.content.parts : []) {
			if (part?.thought === true) continue
			if (typeof part?.text === 'string') m.text += part.text
			if (isObj(part?.functionCall)) {
				const f = part.functionCall
				m.calls.push({ id: safeId(f.id,m.calls.length),name: names[f.name] ?? f.name,input: isObj(f.args) ? f.args : {} })
			}
		}
	}
	if (isSse(text,ctype)) for (const j of sseData(text)) take(j)
	else {
		const j = JSON.parse(text)
		for (const x of Array.isArray(j) ? j : [j]) take(x)
	}
	m.stop =
		finish === 'MAX_TOKENS' ? 'max_tokens' : /SAFETY|RECITATION|PROHIBITED|BLOCKLIST|SPII/.test(finish) ? 'refusal' : m.calls.length ? 'tool_use' : 'end_turn'
	if (usage) {
		const cached = num(usage.cachedContentTokenCount)
		m.usage = { input: Math.max(0,num(usage.promptTokenCount) - cached),output: num(usage.candidatesTokenCount) + num(usage.thoughtsTokenCount),cached }
	}
	return m
}

/** Read a 2xx provider body into one message; throws ProvError for an error the body carries. */
export function fromProvider(p: Prov,text: string,ctype: string,names: Record<string,string>): Msg {
	if (p.format === 'openai') return chatMsg(text,ctype,names)
	if (p.format === 'responses') return responsesMsg(text,ctype,names)
	return geminiMsg(text,ctype,names)
}

// ---------- Anthropic answers to the engine ----------

const msgId = (m: Msg) => `msg_${(m.id || hash(String(Math.random()))).replace(/[^\w-]/g,'_')}`

function content(m: Msg): Blk[] {
	const out: Blk[] = []
	if (m.text) out.push({ type: 'text',text: m.text })
	for (const c of m.calls) out.push({ type: 'tool_use',id: c.id,name: c.name,input: c.input })
	return out
}

export function toJson(m: Msg,model: string): string {
	return JSON.stringify({
		id: msgId(m),
		type: 'message',
		role: 'assistant',
		model: m.model || model,
		content: content(m),
		stop_reason: m.stop,
		stop_sequence: null,
		usage: { input_tokens: m.usage.input,output_tokens: m.usage.output,cache_read_input_tokens: m.usage.cached,cache_creation_input_tokens: 0 },
	})
}

/** The message as the Messages API streams one. */
export function toSse(m: Msg,model: string): string {
	const ev = (type: string,data: Blk) => `event: ${type}\ndata: ${JSON.stringify({ type,...data })}\n\n`
	let out = ev('message_start',{
		message: {
			id: msgId(m),
			type: 'message',
			role: 'assistant',
			model: m.model || model,
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: { input_tokens: m.usage.input,output_tokens: 0,cache_read_input_tokens: m.usage.cached,cache_creation_input_tokens: 0 },
		},
	})
	content(m).forEach((b,index) => {
		if (b.type === 'text') {
			out += ev('content_block_start',{ index,content_block: { type: 'text',text: '' } })
			out += ev('content_block_delta',{ index,delta: { type: 'text_delta',text: b.text } })
		} else {
			out += ev('content_block_start',{ index,content_block: { type: 'tool_use',id: b.id,name: b.name,input: {} } })
			out += ev('content_block_delta',{ index,delta: { type: 'input_json_delta',partial_json: JSON.stringify(b.input) } })
		}
		out += ev('content_block_stop',{ index })
	})
	out += ev('message_delta',{ delta: { stop_reason: m.stop,stop_sequence: null },usage: { output_tokens: m.usage.output } })
	out += ev('message_stop',{})
	return out
}

/** A provider's error body, readable. */
export function errMessage(text: string): string {
	try {
		const j = JSON.parse(text)
		const e = errText(Array.isArray(j) ? j[0] : j)
		if (e) return e
	} catch {
		// not JSON
	}
	return text.trim().slice(0,500) || 'empty response'
}

/**
 * An error as Claude Code reads one from the Messages API. A refused key comes back as 400:
 * a 401 would send Claude Code to its own login.
 */
export function errAnswer(status: number,message: string): { status: number; text: string } {
	let s = status
	let type = 'invalid_request_error'
	if (status === 429) type = 'rate_limit_error'
	else if (status === 404) type = 'not_found_error'
	else if (status >= 500) type = 'api_error'
	else if (status === 401 || status === 403) {
		s = 400
		type = 'authentication_error'
	} else s = 400
	return { status: s,text: JSON.stringify({ type: 'error',error: { type,message } }) }
}

// ---------- models and balance ----------

export function parseModels(text: string): string[] {
	let j: any
	try {
		j = JSON.parse(text)
	} catch {
		return []
	}
	const arr: any[] = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : []
	const ids = arr
		.filter(x => !(isObj(x) && Array.isArray(x.supportedGenerationMethods)) || x.supportedGenerationMethods.includes('generateContent'))
		.map(x => (typeof x === 'string' ? x : isObj(x) ? x.id ?? x.name ?? x.model : null))
		.filter((x): x is string => typeof x === 'string' && x !== '')
		.map(gemId)
	return [...new Set(ids)].sort()
}

export function getPath(j: unknown,path: string): unknown {
	let cur: any = j
	for (const k of path.split('.').filter(Boolean)) {
		if (cur === null || typeof cur !== 'object') return undefined
		cur = cur[k]
	}
	return cur
}

const money = (n: number,cur = '$') => (cur === '$' ? `$${n.toFixed(2)}` : `${n.toFixed(2)} ${cur}`)

export type BalanceSpec =
	| { kind: 'none'; why: string }
	| { kind: 'one'; url: string; read: (j: any) => string | null }
	| { kind: 'oneapi'; sub: string; usage: string }

/** How to read a provider's balance: the person's own url first, then known hosts, then the one-api style relay routes. */
export function balanceSpec(p: Prov,today: Date): BalanceSpec {
	if (p.balanceUrl) {
		return {
			kind: 'one',
			url: p.balanceUrl,
			read: j => {
				const v = getPath(j,p.balancePath)
				return typeof v === 'number' ? money(v) : typeof v === 'string' && v ? v : null
			},
		}
	}
	let u: URL
	try {
		u = new URL(p.endpoint || p.url)
	} catch {
		return { kind: 'none',why: 'no address' }
	}
	const host = u.hostname
	if (host === 'api.anthropic.com') return { kind: 'none',why: 'the Anthropic API has no balance endpoint' }
	if (host.endsWith('openrouter.ai')) {
		return { kind: 'one',url: 'https://openrouter.ai/api/v1/credits',read: j => (isObj(j?.data) ? money(num(j.data.total_credits) - num(j.data.total_usage)) : null) }
	}
	if (host === 'api.deepseek.com') {
		return {
			kind: 'one',
			url: 'https://api.deepseek.com/user/balance',
			read: j => {
				const b = Array.isArray(j?.balance_infos) ? j.balance_infos[0] : null
				return isObj(b) ? money(Number.parseFloat(b.total_balance) || 0,b.currency === 'USD' ? '$' : b.currency) : null
			},
		}
	}
	if (/^api\.moonshot\.(ai|cn)$/.test(host)) {
		return { kind: 'one',url: `${u.origin}/v1/users/me/balance`,read: j => (isObj(j?.data) ? money(num(j.data.available_balance),host.endsWith('.cn') ? 'CNY' : '$') : null) }
	}
	if (/siliconflow\.(cn|com)$/.test(host)) {
		return { kind: 'one',url: `${u.origin}/v1/user/info`,read: j => (isObj(j?.data) ? money(Number.parseFloat(j.data.totalBalance) || 0,host.endsWith('.cn') ? 'CNY' : '$') : null) }
	}
	if (p.format === 'gemini' || host.endsWith('googleapis.com')) return { kind: 'none',why: 'the Google API has no balance endpoint' }
	if (host === 'api.openai.com' || host === 'chatgpt.com') return { kind: 'none',why: 'the OpenAI API has no balance endpoint' }
	const end = new Date(today.getTime() + 86_400_000).toISOString().slice(0,10)
	return { kind: 'oneapi',sub: `${u.origin}/dashboard/billing/subscription`,usage: `${u.origin}/dashboard/billing/usage?start_date=2023-01-01&end_date=${end}` }
}

/** one-api / new-api relays: the key's limit less what it used (in cents). */
export function oneApiBalance(sub: any,usage: any): string | null {
	const limit = sub?.hard_limit_usd ?? sub?.system_hard_limit_usd
	if (typeof limit !== 'number') return null
	return money(limit - num(usage?.total_usage) / 100)
}

// ---------- catalog ----------

export type CatalogEntry = {
	id: string
	name: string
	format: Fmt
	url: string
	auth?: Auth
	endpoint?: string
	modelsUrl?: string
	mimic?: Mimic
	/** what to paste or change, shown under the pick */
	note?: string
}

export const GROUPS = ['Model makers','Routers & clouds','Local & custom'] as const

const MAKERS = new Set(['anthropic','baichuan','claude','codestral','codex','cohere','deepseek','deepseek-anthropic','gemini','gemini-openai','hunyuan','inception','kimi-anthropic','minimax','minimax-anthropic','mistral','moonshot','moonshot-cn','openai','openai-chat','perplexity','qianfan','qwen','qwen-cn','stepfun','upstage','volcengine','xai','yi','zai','zai-anthropic','zhipu','zhipu-anthropic'])
const LOCAL = new Set(['custom-anthropic','custom-gemini','custom-openai','custom-responses','jan','litellm','llamacpp','lmstudio','ollama','relay','vllm'])

/** Which dropdown an entry sits in: a Select holds 64 options at most. */
export const groupOf = (id: string): (typeof GROUPS)[number] => (MAKERS.has(id) ? 'Model makers' : LOCAL.has(id) ? 'Local & custom' : 'Routers & clouds')

const oa = (id: string,name: string,url: string,extra: Partial<CatalogEntry> = {}): CatalogEntry => ({ id,name,format: 'openai',url,...extra })
const an = (id: string,name: string,url: string,extra: Partial<CatalogEntry> = {}): CatalogEntry => ({ id,name,format: 'anthropic',url,auth: 'bearer',...extra })

/** Every provider Claudia knows how to reach, ready to add with a key. */
export const CATALOG: readonly CatalogEntry[] = [
	{ id: 'anthropic',name: 'Anthropic API',format: 'anthropic',url: 'https://api.anthropic.com',auth: 'x-api-key',note: 'sk-ant-api03-… from console.anthropic.com' },
	{ id: 'claude',name: 'Claude subscription token',format: 'anthropic',url: 'https://api.anthropic.com',auth: 'bearer',note: 'sk-ant-oat01-… from claude setup-token' },
	{ id: 'openai',name: 'OpenAI (Responses)',format: 'responses',url: 'https://api.openai.com/v1',note: 'sk-proj-… from platform.openai.com' },
	oa('openai-chat','OpenAI (Chat Completions)','https://api.openai.com/v1'),
	{ id: 'codex',name: 'ChatGPT Codex (subscription)',format: 'responses',url: 'https://chatgpt.com/backend-api/codex',mimic: 'codex',note: 'ChatGPT access token; add your chatgpt-account-id header' },
	{ id: 'gemini',name: 'Google Gemini',format: 'gemini',url: 'https://generativelanguage.googleapis.com/v1beta',auth: 'x-goog-api-key',note: 'AIza… from aistudio.google.com' },
	oa('gemini-openai','Google Gemini (OpenAI API)','https://generativelanguage.googleapis.com/v1beta/openai'),
	oa('openrouter','OpenRouter','https://openrouter.ai/api/v1',{ note: 'sk-or-… from openrouter.ai' }),
	an('openrouter-anthropic','OpenRouter (Anthropic API)','https://openrouter.ai/api'),
	oa('vercel','Vercel AI Gateway','https://ai-gateway.vercel.sh/v1'),
	an('vercel-anthropic','Vercel AI Gateway (Anthropic API)','https://ai-gateway.vercel.sh'),
	oa('deepseek','DeepSeek','https://api.deepseek.com/v1'),
	an('deepseek-anthropic','DeepSeek (Anthropic API)','https://api.deepseek.com/anthropic'),
	oa('xai','xAI Grok','https://api.x.ai/v1'),
	oa('mistral','Mistral','https://api.mistral.ai/v1'),
	oa('codestral','Mistral Codestral','https://codestral.mistral.ai/v1'),
	oa('groq','Groq','https://api.groq.com/openai/v1'),
	oa('cerebras','Cerebras','https://api.cerebras.ai/v1'),
	oa('sambanova','SambaNova','https://api.sambanova.ai/v1'),
	oa('together','Together AI','https://api.together.xyz/v1'),
	oa('fireworks','Fireworks AI','https://api.fireworks.ai/inference/v1'),
	oa('deepinfra','DeepInfra','https://api.deepinfra.com/v1/openai'),
	oa('hyperbolic','Hyperbolic','https://api.hyperbolic.xyz/v1'),
	oa('perplexity','Perplexity','https://api.perplexity.ai',{ endpoint: 'https://api.perplexity.ai/chat/completions' }),
	oa('cohere','Cohere (OpenAI API)','https://api.cohere.ai/compatibility/v1'),
	oa('huggingface','Hugging Face router','https://router.huggingface.co/v1'),
	oa('nvidia','NVIDIA NIM','https://integrate.api.nvidia.com/v1'),
	oa('github','GitHub Models','https://models.github.ai/inference',{ modelsUrl: 'https://models.github.ai/catalog/models',note: 'a GitHub token with models:read' }),
	oa('azure','Azure OpenAI','https://YOUR-RESOURCE.openai.azure.com',{
		auth: 'api-key',
		endpoint: 'https://YOUR-RESOURCE.openai.azure.com/openai/deployments/{model}/chat/completions?api-version=2024-10-21',
		note: 'set YOUR-RESOURCE in URL and Endpoint; the model is your deployment name',
	}),
	oa('cloudflare','Cloudflare Workers AI','https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',{ note: 'set ACCOUNT_ID in URL' }),
	oa('moonshot','Moonshot Kimi','https://api.moonshot.ai/v1'),
	oa('moonshot-cn','Moonshot Kimi (China)','https://api.moonshot.cn/v1'),
	an('kimi-anthropic','Moonshot Kimi (Anthropic API)','https://api.moonshot.ai/anthropic'),
	oa('zai','Z.ai GLM','https://api.z.ai/api/paas/v4'),
	an('zai-anthropic','Z.ai GLM (Anthropic API)','https://api.z.ai/api/anthropic'),
	oa('zhipu','Zhipu GLM (China)','https://open.bigmodel.cn/api/paas/v4'),
	an('zhipu-anthropic','Zhipu GLM (China, Anthropic API)','https://open.bigmodel.cn/api/anthropic'),
	oa('qwen','Alibaba Qwen (DashScope)','https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),
	oa('qwen-cn','Alibaba Qwen (DashScope China)','https://dashscope.aliyuncs.com/compatible-mode/v1'),
	oa('minimax','MiniMax','https://api.minimax.io/v1'),
	an('minimax-anthropic','MiniMax (Anthropic API)','https://api.minimax.io/anthropic'),
	oa('siliconflow','SiliconFlow','https://api.siliconflow.com/v1'),
	oa('siliconflow-cn','SiliconFlow (China)','https://api.siliconflow.cn/v1'),
	oa('volcengine','Volcengine Ark (Doubao)','https://ark.cn-beijing.volces.com/api/v3'),
	oa('hunyuan','Tencent Hunyuan','https://api.hunyuan.cloud.tencent.com/v1'),
	oa('qianfan','Baidu Qianfan','https://qianfan.baidubce.com/v2'),
	oa('stepfun','StepFun','https://api.stepfun.com/v1'),
	oa('baichuan','Baichuan','https://api.baichuan-ai.com/v1'),
	oa('yi','01.AI Yi','https://api.lingyiwanwu.com/v1'),
	oa('upstage','Upstage Solar','https://api.upstage.ai/v1'),
	oa('inception','Inception Mercury','https://api.inceptionlabs.ai/v1'),
	oa('chutes','Chutes','https://llm.chutes.ai/v1'),
	oa('venice','Venice','https://api.venice.ai/api/v1'),
	oa('featherless','Featherless','https://api.featherless.ai/v1'),
	oa('baseten','Baseten','https://inference.baseten.co/v1'),
	oa('scaleway','Scaleway','https://api.scaleway.ai/v1'),
	oa('ovh','OVHcloud AI Endpoints','https://oai.endpoints.kepler.ai.cloud.ovh.net/v1'),
	oa('aimlapi','AI/ML API','https://api.aimlapi.com/v1'),
	oa('requesty','Requesty','https://router.requesty.ai/v1'),
	oa('poe','Poe','https://api.poe.com/v1'),
	oa('litellm','LiteLLM proxy','http://localhost:4000/v1',{ note: 'your proxy key, or none' }),
	oa('ollama','Ollama (local)','http://localhost:11434/v1',{ auth: 'none',note: 'no key needed' }),
	oa('lmstudio','LM Studio (local)','http://localhost:1234/v1',{ auth: 'none',note: 'no key needed' }),
	oa('vllm','vLLM (local)','http://localhost:8000/v1',{ auth: 'none',note: 'no key needed' }),
	oa('llamacpp','llama.cpp server (local)','http://localhost:8080/v1',{ auth: 'none',note: 'no key needed' }),
	oa('jan','Jan (local)','http://localhost:1337/v1',{ auth: 'none',note: 'no key needed' }),
	oa('relay','Relay (one-api, new-api)','https://YOUR-RELAY/v1',{ note: 'set the address; balance reads from the relay' }),
	oa('custom-openai','Custom, OpenAI-compatible','https://YOUR-HOST/v1',{ note: 'set the address' }),
	an('custom-anthropic','Custom, Anthropic-compatible','https://YOUR-HOST',{ note: 'set the address' }),
	{ id: 'custom-responses',name: 'Custom, OpenAI Responses',format: 'responses',url: 'https://YOUR-HOST/v1',note: 'set the address' },
	{ id: 'custom-gemini',name: 'Custom, Gemini-compatible',format: 'gemini',url: 'https://YOUR-HOST/v1beta',auth: 'x-goog-api-key',note: 'set the address' },
]

/** A new provider from a catalog entry, under an id not yet taken. */
export function fromCatalog(entryId: string,taken: readonly string[],key = ''): Prov | null {
	const c = CATALOG.find(x => x.id === entryId)
	if (!c) return null
	let id = c.id
	for (let n = 2; taken.includes(id); n++) id = `${c.id}-${n}`
	return normProv({ id,format: c.format,url: c.url,auth: c.auth,endpoint: c.endpoint ?? '',modelsUrl: c.modelsUrl ?? '',mimic: c.mimic,key })
}

/** Where a model request of this provider goes now, the model shown as {model} when none is set. */
export const requestUrl = (p: Prov) => callUrl(p,p.model || '{model}',wantsStream(p))

/** The smallest request a provider answers: is the key, address and format right? */
export const PING = { max_tokens: 16,stream: false,messages: [{ role: 'user',content: 'Reply with the single word OK.' }] }
