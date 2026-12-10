export type ClaudiaWindowView = { name: string; util: number; resetAt: number }

export type ClaudiaAccountView = {
	id: string
	label: string
	/** plan: a Claude sign-in · org: an organization's API key · login: Claude Code's own */
	kind: 'plan' | 'org' | 'login'
	hasToken: boolean
	/** ready | full | limited | bad-token | no-token | unknown */
	state: string
	windows: ClaudiaWindowView[]
	freeAt: number
	updatedAt: number
}

export type ClaudiaSettingsView = {
	mode: 'switch' | 'wait' | 'off'
	order: string[]
	threshold: number
	returnToPrimary: boolean
	overdrive: boolean
	fire: boolean
	autoContinue: boolean
	continueText: string
	lazy: 'off' | 'lite' | 'full' | 'ultra'
	promptEdit: boolean
	lazySubagents: boolean
	lazyMap: boolean
	promptOff: string[]
	band: boolean
	statusLine: boolean
	toasts: boolean
}

export type ClaudiaProvView = {
	id: string
	format: string
	url: string
	auth: string
	mimic: string
	userAgent: string
	model: string
	smallModel: string
	models: number
	balance: string
	hasKey: boolean
	maxTokens: number
	/** the raw fields, for editing */
	baseUrl: string
	endpoint: string
	modelsUrl: string
	balanceUrl: string
	balancePath: string
	stream: boolean
	systemAs: string
	/** JSON text */
	headers: string
	body: string
	modelMap: string
	/** where its model requests go now */
	requestUrl: string
	modelList: string[]
	/** the last connection test */
	tested: string
}

export type ClaudiaSectionView = { id: string; chars: number; scope: string; off: boolean }

export type ClaudiaStats = {
	/** what the session cost so far, as /cost says */
	cost: number
	/** tokens in the context window now */
	context: number
	contextPct: number
	turns: number
	busyMs: number
}

export type ClaudiaPage = 'accounts' | 'providers' | 'prompt' | 'lazy' | 'general'

export type ClaudiaView = {
	settings: ClaudiaSettingsView
	accounts: ClaudiaAccountView[]
	/** the account the last main request went on */
	active: string | null
	/** the account light work goes on in overdrive */
	light: string | null
	pausedUntil: number
	pausedFor: string | null
	lastEvent: string
	lastEventAt: number
	now: number
	page: ClaudiaPage
	providers: ClaudiaProvView[]
	/** the provider every model request goes to, null for the Claude accounts */
	activeProv: string | null
	/** the provider the menu edits */
	sel: string | null
	/** the model field the list under it fills */
	slot: 'model' | 'smallModel'
	filter: string
	matches: string[]
	/** bumped to empty the menu's input fields */
	addSeq: number
	dir: string
	promptInfo: string
	/** a browser sign-in waiting for its code */
	connect: { url: string; startedAt: number } | null
	/** the account whose name is being edited */
	renaming: string | null
	sections: ClaudiaSectionView[]
	stats: ClaudiaStats
}

declare module 'claude-code' {
	interface PluginState {
		claudia: { view: Shaped<ClaudiaView> }
	}
}
