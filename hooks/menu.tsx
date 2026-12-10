import type { EngineInterface,RenderChildren } from 'claude-code'

import type { ClaudiaAccountView,ClaudiaPage,ClaudiaView } from '../types'
import * as L from './logic'
import { C,FORMAT_TONE } from './palette'
import { CATALOG,GROUPS,groupOf } from './providers'
import { logoRows } from './pixel'
import type { Level } from './prompt'
import { ago,cut,fmtChars,fmtTokens,level,meter } from './ui'

export const MENU_ID = 'claudia'

/** The focusable keys the menu drew last, row by row, and which of them are Buttons: what the arrows walk. */
export const NAV = { rows: [] as string[][],btns: new Set<string>() }

type TextField = 'url' | 'endpoint' | 'modelsUrl' | 'balanceUrl' | 'balancePath'
type JsonField = 'headers' | 'body' | 'modelMap'

export type MenuActions = {
	page: (p: ClaudiaPage) => () => Promise<void>
	cycleMode: () => Promise<void>
	setMode: (m: L.Mode) => Promise<void>
	swapOrder: () => Promise<void>
	setFirst: (id: string) => Promise<void>
	cycleThreshold: () => Promise<void>
	setThreshold: (n: number) => Promise<void>
	toggleReturn: () => Promise<void>
	toggleOverdrive: () => Promise<void>
	toggleFire: () => Promise<void>
	toggleAutoContinue: () => Promise<void>
	setContinueText: (text: string) => Promise<void>
	addToken: (text: string) => Promise<void>
	removeAccount: (id: string) => Promise<void>
	startRename: (id: string) => Promise<void>
	renameAccount: (id: string,text: string) => Promise<void>
	connectAccount: () => Promise<void>
	finishConnect: (text: string) => Promise<void>
	cancelConnect: () => Promise<void>
	setupTokenWindow: () => Promise<void>
	reloadTokens: () => Promise<void>
	addProvider: (text: string) => Promise<void>
	addFromCatalog: (entryId: string) => Promise<void>
	useProviderId: (id: string) => Promise<void>
	renameProvider: (text: string) => Promise<void>
	testProvider: () => Promise<void>
	selectProvider: (id: string) => Promise<void>
	useProvider: () => Promise<void>
	cycleFormat: () => Promise<void>
	cycleAuth: () => Promise<void>
	cycleMimic: () => Promise<void>
	cycleSystemAs: () => Promise<void>
	setChoice: (field: 'format' | 'auth' | 'mimic' | 'systemAs',value: string) => Promise<void>
	toggleStream: () => Promise<void>
	setUserAgent: (ua: string) => Promise<void>
	setMaxTokens: (v: string) => Promise<void>
	setKey: (key: string) => Promise<void>
	setProvText: (field: TextField,text: string) => Promise<void>
	setProvJson: (field: JsonField,text: string) => Promise<void>
	focusSlot: (slot: 'model' | 'smallModel') => Promise<void>
	filterModels: (text: string) => Promise<void>
	setModel: (model: string) => Promise<void>
	fetchModels: () => Promise<void>
	refreshBalance: () => Promise<void>
	removeProvider: () => Promise<void>
	openProviders: () => Promise<void>
	togglePromptEdit: () => Promise<void>
	openPrompt: () => Promise<void>
	exportPrompt: () => Promise<void>
	toggleSection: (id: string) => Promise<void>
	restoreSections: () => Promise<void>
	setLazy: (level: Level) => Promise<void>
	toggleLazyMap: () => Promise<void>
	toggleLazySubagents: () => Promise<void>
	runSkill: (name: string) => Promise<void>
	copyStats: (surface: string) => Promise<void>
	toggleBand: () => Promise<void>
	toggleStatusLine: () => Promise<void>
	toggleToasts: () => Promise<void>
	openFolder: () => Promise<void>
	openMenu: (p: ClaudiaPage) => Promise<void>
	close: () => Promise<void>
}

const LOGO = logoRows('CLAUDIA')
const LOGO_W = LOGO[0]!.length

const STATE: Record<string,{ text: string; tone: string }> = {
	ready: { text: 'ready',tone: C.ok },
	full: { text: 'full',tone: C.warn },
	limited: { text: 'limited',tone: C.err },
	'bad-token': { text: 'bad token',tone: C.err },
	'no-token': { text: 'no token',tone: C.dim },
	unknown: { text: 'no reading yet',tone: C.dim },
}

const LAZY_TEXT: Record<string,string> = {
	off: 'Normal Claude Code behavior.',
	lite: 'Builds what was asked, names the smaller option in one line.',
	full: 'The smallest complete change, checked, with skipped work and risks named.',
	ultra: 'Also questions the request and pushes back on what the need does not justify.',
}

const TABS: [ClaudiaPage,string][] = [
	['accounts','Accounts'],
	['providers','Providers'],
	['prompt','System prompt'],
	['lazy','Lazy mode'],
	['general','General'],
]

const THRESHOLDS = [80,85,90,95,98,100]

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

export function renderMenu($: EngineInterface,e: RenderEvent,view: ClaudiaView,act: MenuActions) {
	const tbl = $.ui.resolve(e)
	const { Box,Text,Button,Input,Select,Link } = tbl
	const props = (e as { props?: { bodyColumns?: number } }).props
	const width = Math.max(44,Math.min(120,props?.bodyColumns ?? 80))
	const inner = width - 6
	const now = Date.now()
	const s = view.settings
	const st = view.stats
	const seq = view.addSeq
	const using = view.providers.find(p => p.id === view.activeProv)
	const paused = view.pausedUntil > now
	const terminal = e.surface === 'terminal'
	const rows: string[][] = []
	const btns = new Set<string>()
	/** One row of focus stops, in the order they are drawn. */
	const stops = (keys: string[],btn = true) => {
		rows.push(keys)
		if (btn) for (const k of keys) btns.add(k)
	}

	// ---------- pieces ----------

	const card = (key: string,title: string,right: RenderChildren,children: RenderChildren[],accent = false) => (
		<Box
			key={`card-${key}`}
			flexDirection="column"
			borderStyle="round"
			borderColor={accent ? C.accent : C.line}
			hover={{ borderColor: C.accent }}
			paddingX={1}
			width={width - 2}
		>
			<Box flexDirection="row" justifyContent="space-between">
				<Text color={accent ? C.accent : C.text} bold>
					{title}
				</Text>
				{right}
			</Box>
			{children}
		</Box>
	)

	const dim = (t: string) => (
		<Text color={C.dim} wrap="truncate-end">
			{t}
		</Text>
	)

	const sw = (on: boolean,words: [string,string] = ['on','off']) => (
		<Text color={on ? C.accent : C.dim} bold={on}>
			{on ? `━━● ${words[0]}` : `○━━ ${words[1]}`}
		</Text>
	)

	// a card Button: the focus and the pointer draw a bar in its left column instead of inverting
	// it, so a filled pill keeps its color when focused
	const pill = (key: string,label: string,on: boolean,onPress: () => Promise<void>,tone: string = C.accent,focus = false) => (
		<Button key={key} label={label} plain {...(focus ? { autoFocus: true as const } : {})} onPress={onPress}>
			<Box>
				<Text {...(on ? { backgroundColor: tone,color: C.inverse,bold: true } : { color: C.dim })}>{` ${label} `}</Text>
			</Box>
		</Button>
	)

	type Opt = { value: string; label?: string }
	const pillKey = (name: string,v: string) => `${name}-${v || 'auto'}`

	const pills = (name: string,options: readonly Opt[],cur: string,pick: (v: string) => Promise<void>) => (
		<Box flexDirection="row" flexWrap="wrap">
			{options.map(o => pill(pillKey(name,o.value),o.label ?? o.value,o.value === cur,() => pick(o.value)))}
		</Box>
	)

	/** A setting's two columns: its label, pressed to act, and its value. */
	const line = (key: string,label: string,value: RenderChildren,onPress: () => Promise<void>) => (
		<Box key={`row-${key}`} flexDirection="row">
			<Box width={24} flexShrink={0}>
				<Button key={key} plain onPress={onPress}>
					{label}
				</Button>
			</Box>
			<Box flexGrow={1} flexShrink={1}>
				{value}
			</Box>
		</Box>
	)

	const setting = (key: string,label: string,value: RenderChildren,onPress: () => Promise<void>) => {
		stops([key])
		return line(key,label,value,onPress)
	}

	/** A setting picked from pills: the label cycles, the arrows walk from it onto the pills. */
	const choice = (key: string,label: string,name: string,options: readonly Opt[],cur: string,pick: (v: string) => Promise<void>,onPress: () => Promise<void>) => {
		stops([key,...options.map(o => pillKey(name,o.value))])
		return line(key,label,pills(name,options,cur,pick),onPress)
	}

	const field = (key: string,label: string,value: string,placeholder: string,onSubmit: (v: string) => Promise<void>) => {
		stops([`${key}-${seq}`],false)
		return <Input key={`${key}-${seq}`} label={`${label.padEnd(15,' ')} `} value={value} placeholder={placeholder} onSubmit={v => void onSubmit(v)} />
	}

	const bar = (pct: number,w: number,mark: number,tone: string) => (
		<Text>
			{meter(pct,w,mark).map(x => (
				<Text color={x.tone === 'fill' ? tone : x.tone === 'mark' ? C.warn : C.line}>{x.text}</Text>
			))}
		</Text>
	)

	const toneOf = (pct: number) => ({ ok: C.ok,warn: C.warn,err: C.err })[level(pct,s.threshold)]

	// ---------- header ----------

	const headline = using
		? { tone: C.accent,text: `● ${using.id}${using.model ? ` · ${using.model}` : ''}` }
		: paused
			? { tone: C.warn,text: `⏸ waiting until ${L.fmtClock(view.pausedUntil,now)}` }
			: s.mode === 'off'
				? { tone: C.dim,text: '○ watching only' }
				: { tone: C.ok,text: `● ${L.label(view.active ?? view.accounts.find(a => a.hasToken)?.id ?? L.BASE)}` }

	const info = [
		<Text>
			<Text color={C.accent} bold>
				Claudia
			</Text>
			<Text color={C.dim}> for Claude Code</Text>
		</Text>,
		<Text color={headline.tone} bold wrap="truncate-end">
			{headline.text}
		</Text>,
		<Text color={C.dim} wrap="truncate-end">
			lazy <Text color={s.lazy === 'off' ? C.dim : C.accent}>{s.lazy}</Text> · ${st.cost.toFixed(2)} · {fmtTokens(st.context)} ctx
		</Text>,
		<Text color={C.dim} wrap="truncate-end">
			{st.turns} turns · {L.fmtDuration(st.busyMs)} of work
		</Text>,
	]

	const logo = terminal ? (
		'Client' in tbl ? (
			<tbl.Client key="logo" module="./logo.tsx" props={{}} width={LOGO_W} height={LOGO.length} />
		) : (
			<Box flexDirection="column">
				{LOGO.map(l => (
					<Text color={C.accent}>{l}</Text>
				))}
			</Box>
		)
	) : (
		<Text color={C.accent} bold size="title">
			Claudia
		</Text>
	)

	const header =
		terminal && width >= LOGO_W + 34 ? (
			<Box flexDirection="row" gap={3} paddingX={1}>
				<Box flexShrink={0} width={LOGO_W}>
					{logo}
				</Box>
				<Box flexDirection="column" flexGrow={1}>
					{info}
				</Box>
			</Box>
		) : (
			<Box flexDirection="column" paddingX={1}>
				{terminal ? <Box flexShrink={0}>{logo}</Box> : null}
				{terminal ? info.slice(1) : info}
			</Box>
		)

	stops(TABS.map(([key]) => `tab-${key}`))
	const tabs = (
		<Box flexDirection="row" flexWrap="wrap" paddingX={1}>
			{TABS.map(([key,name]) => pill(`tab-${key}`,name,view.page === key,act.page(key),C.accent,view.page === key))}
		</Box>
	)

	// ---------- accounts ----------

	const meterW = Math.max(10,Math.min(28,inner - 46))

	const accountRow = (a: ClaudiaAccountView) => {
		const isActive = !using && (a.id === view.active || (view.active === null && (a.id === L.BASE || a.id === view.accounts[0]?.id)))
		const isLight = s.overdrive && a.id === view.light && !isActive
		const state = STATE[a.state] ?? { text: a.state,tone: C.dim }
		if (a.id !== L.BASE) stops([`ren-${a.id}`,`rm-${a.id}`])
		if (view.renaming === a.id) stops([`rename-${a.id}-${seq}`],false)
		return (
			<Box key={`acc-${a.id}`} flexDirection="column">
				<Box flexDirection="row">
					<Text color={isActive ? C.accent : C.dim} bold>
						{isActive ? '▶ ' : isLight ? '◆ ' : '  '}
					</Text>
					<Text color={isActive ? C.text : C.dim} bold>
						{cut(a.label,16).padEnd(17)}
					</Text>
					<Text color={a.kind === 'org' ? C.blue : a.kind === 'plan' ? C.accent : C.dim}>{(a.kind === 'org' ? 'api' : a.kind === 'plan' ? 'plan' : '').padEnd(5)}</Text>
					<Text color={state.tone}>● {state.text.padEnd(20)}</Text>
					<Box flexGrow={1}>
						<Text color={C.dim}>
							{a.freeAt > now ? `frees ${L.fmtClock(a.freeAt,now)}` : a.updatedAt > 0 ? `read ${ago(a.updatedAt,now,L.fmtClock)}` : ''}
						</Text>
					</Box>
					{a.id === L.BASE ? null : (
						<Box flexDirection="row" columnGap={2}>
							<Button key={`ren-${a.id}`} plain onPress={() => act.startRename(a.id)}>
								<Text color={view.renaming === a.id ? C.accent : C.dim}>✎ rename</Text>
							</Button>
							<Button key={`rm-${a.id}`} plain onPress={() => act.removeAccount(a.id)}>
								<Text color={C.dim}>✕ remove</Text>
							</Button>
						</Box>
					)}
				</Box>
				{view.renaming === a.id && (
					<Input
						key={`rename-${a.id}-${seq}`}
						label="    New name     "
						value={a.id}
						placeholder="letters, digits, - . _"
						submitLabel="rename"
						onSubmit={v => void act.renameAccount(a.id,v)}
					/>
				)}
				{a.windows.map(w => (
					<Box key={`w-${a.id}-${w.name}`} flexDirection="row">
						<Text color={C.dim}>{`    ${L.windowLabel(w.name).padEnd(4)}`}</Text>
						{bar(w.util,meterW,s.threshold,toneOf(w.util))}
						<Text color={toneOf(w.util)} bold>{` ${String(Math.round(w.util)).padStart(3)}%`}</Text>
						<Text color={C.dim}>{w.resetAt > now ? `  ↻ ${L.fmtClock(w.resetAt,now)} · ${L.fmtDuration(w.resetAt - now)}` : ''}</Text>
					</Box>
				))}
				{a.id === L.BASE && dim("    Claude Code's own login. Connect accounts below to switch between them.")}
			</Box>
		)
	}

	const connected = view.accounts.filter(a => a.id !== L.BASE)
	const step = (n: string,t: string) => (
		<Text>
			<Text color={C.accent} bold>{`   ${n} `}</Text>
			<Text color={C.text}>{t}</Text>
		</Text>
	)

	const accountsPage = (): RenderChildren[] => [
		card(
			'accounts',
			s.overdrive ? 'ACCOUNTS  ▲▲ OVERDRIVE' : 'ACCOUNTS',
			dim(using ? `not used while ${using.id} is on` : connected.length ? `${connected.length} connected · ${s.mode} at ${s.threshold}%` : 'none connected'),
			view.accounts.map(accountRow),
			s.overdrive && !using,
		),
		card(
			'connect',
			'CONNECT AN ACCOUNT',
			dim('as many as you like'),
			view.connect
				? (stops([`code-${seq}`],false),[
						step('1','Authorize Claude in the browser that opened.'),
						<Box flexDirection="row">
							<Text color={C.dim}>{'     or open  '}</Text>
							<Link href={view.connect.url} label="the sign-in page" />
						</Box>,
						step('2','Copy the code the page shows and paste it here:'),
						<Input key={`code-${seq}`} label="     Code          " placeholder="paste the code, then Enter" submitLabel="connect" onSubmit={v => void act.finishConnect(v)} />,
						setting('cancel','Cancel',dim(`started ${ago(view.connect.startedAt,now,L.fmtClock)}`),act.cancelConnect),
					])
				: [
						setting('connect','Connect a Claude account',dim('opens the browser, like /login'),act.connectAccount),
						field('org','Anthropic API key','','sk-ant-api03-…  or  name sk-ant-api03-…  · billed to its organization',act.addToken),
						field('tok','Or paste a token','','sk-ant-oat01-…  or  name sk-ant-oat01-…',act.addToken),
						setting('setup','Run claude setup-token',dim('in a new terminal window, then paste its token'),act.setupTokenWindow),
						setting('tokens','Read the token files',dim(`${view.dir}/accounts`),act.reloadTokens),
					],
			view.connect !== null,
		),
		card('settings','SWITCHING',dim(''),[
			choice('mode','Mode','mode',[{ value: 'switch' },{ value: 'wait' },{ value: 'off',label: 'watch only' }],s.mode,v => act.setMode(v as L.Mode),act.cycleMode),
			connected.length
				? choice('order','Primary account','first',connected.map(a => ({ value: a.id,label: a.label })),connected[0]?.id ?? '',act.setFirst,act.swapOrder)
				: setting('order','Primary account',dim('connect an account first'),act.swapOrder),
			choice('threshold','Switch at','th',THRESHOLDS.map(n => ({ value: String(n),label: `${n}%` })),String(s.threshold),v => act.setThreshold(Number(v)),act.cycleThreshold),
			setting('return','Return to primary',sw(s.returnToPrimary),act.toggleReturn),
			setting('overdrive','Overdrive',connected.length >= 2 ? sw(s.overdrive) : <Text color={C.dim}>{s.overdrive ? '━━● on · needs two accounts' : '○━━ off · needs two accounts'}</Text>,act.toggleOverdrive),
			setting('fire','Fire effect',sw(s.fire),act.toggleFire),
			setting('auto','Continue on reset',sw(s.autoContinue),act.toggleAutoContinue),
			field('cont','Continue text',s.continueText,'what is sent when a limit resets',act.setContinueText),
		]),
	]

	// ---------- providers ----------

	const sel = view.providers.find(p => p.id === view.sel)
	const modelValue = (slot: 'model' | 'smallModel',cur: string) => (view.slot === slot && view.filter !== '' ? view.filter : cur)
	const badge = (fmt: string) => <Text color={FORMAT_TONE[fmt] ?? C.text}>{`[${fmt}]`.padEnd(12)}</Text>
	// a Select holds 64 options at most: the catalog is split by group, long model lists narrow by name
	const catalog = (g: string) => CATALOG.filter(c => groupOf(c.id) === g).map(c => ({ value: c.id,label: `${c.name}  ·  ${c.format}` }))
	const MAX = 64
	const testTone = (t: string) => (t.startsWith('ok') ? C.ok : t.startsWith('failed') ? C.err : C.dim)

	/** A dropdown in the settings' two columns. */
	const choose = (key: string,label: string,options: Opt[],value: string | undefined,onSelect: (v: string) => Promise<void>) => (
		stops([key],false),
		<Box key={`row-${key}`} flexDirection="row">
			<Box width={24} flexShrink={0}>
				<Text color={C.text}>{`   ${label}`}</Text>
			</Box>
			<Box flexGrow={1} flexShrink={1}>
				<Select key={key} options={options} {...(value !== undefined && options.some(o => o.value === value) ? { value } : {})} onSelect={v => void onSelect(v)} />
			</Box>
		</Box>
	)

	const provRow = (p: ClaudiaView['providers'][number]) => (
		stops([`pick-${p.id}`]),
		<Box key={`prow-${p.id}`} flexDirection="row">
			<Button key={`pick-${p.id}`} plain onPress={() => act.selectProvider(p.id)}>
				<Text color={p.id === view.activeProv ? C.accent : p.id === view.sel ? C.text : C.dim} bold={p.id === view.sel}>
					{`${p.id === view.activeProv ? '●' : p.id === view.sel ? '›' : ' '} ${cut(p.id,13).padEnd(14)}`}
				</Text>
			</Button>
			{badge(p.format)}
			<Box flexGrow={1} flexShrink={1}>
				{dim(`${p.url}`)}
			</Box>
			<Text color={C.dim}>{` ${String(p.models).padStart(4)} models `}</Text>
			<Text color={/\d/.test(p.balance) ? C.ok : C.dim}>{cut(p.balance || '—',14)}</Text>
		</Box>
	)

	/** The models a dropdown offers: those matching what is typed, the chosen one first, 64 at most. */
	const pool = (cur: string) => {
		const f = view.filter.trim().toLowerCase()
		const hits = (sel?.modelList ?? []).filter(m => m !== cur && m.toLowerCase().includes(f))
		return [...(cur && sel?.modelList.includes(cur) ? [cur] : []),...hits].slice(0,MAX).map(m => ({ value: m }))
	}

	const providersPage = (): RenderChildren[] => [
		card(
			'providers',
			'PROVIDERS',
			dim(using ? `requests go to ${using.id}` : 'requests go to the Claude accounts'),
			[
				choose(
					'active',
					'Send requests to',
					[{ value: '',label: 'Claude accounts (no provider)' },...view.providers.slice(0,MAX - 1).map(p => ({ value: p.id,label: `${p.id}  ·  ${p.format}${p.model ? `  ·  ${p.model}` : ''}` }))],
					view.activeProv ?? '',
					act.useProviderId,
				),
				...(view.providers.length ? [choose('edit','Edit',view.providers.slice(0,MAX).map(p => ({ value: p.id,label: `${p.id}  ·  ${p.url}` })),sel?.id,act.selectProvider)] : []),
				...(view.providers.length === 0 ? [dim('   None yet: pick one from the catalog, or paste a key.')] : view.providers.map(provRow)),
			],
		),
		card('add','ADD A PROVIDER',dim(`${CATALOG.length} known`),[
			...GROUPS.map((g,i) => choose(['catalog','catalog-routers','catalog-local'][i]!,g,catalog(g),undefined,act.addFromCatalog)),
			(stops([`add-${seq}`],false),null),
			<Input key={`add-${seq}`} label="   Or paste            " placeholder='API key, or "url key" (Enter)' submitLabel="add" onSubmit={v => void act.addProvider(v)} />,
		]),
		...(sel
			? [
					card(
						'sel',
						sel.id.toUpperCase(),
						<Text color={sel.id === view.activeProv ? C.accent : C.dim} bold>
							{sel.id === view.activeProv ? '● IN USE' : '○ not in use'}
						</Text>,
						[
							setting('use','Send requests here',sw(sel.id === view.activeProv,['in use','off']),act.useProvider),
							setting('test','Test the connection',<Text color={testTone(sel.tested)} wrap="truncate-end">{sel.tested || 'sends one tiny request'}</Text>,act.testProvider),
							field(`name-${sel.id}`,'Name',sel.id,'letters, digits, - . _',act.renameProvider),
							choice('format','Format','fmt',[{ value: 'anthropic' },{ value: 'openai' },{ value: 'responses' },{ value: 'gemini' }],sel.format,v => act.setChoice('format',v),act.cycleFormat),
							choice(
								'auth',
								'Key header',
								'auth',
								[{ value: 'bearer' },{ value: 'x-api-key' },{ value: 'api-key' },{ value: 'x-goog-api-key' },{ value: 'none' }],
								sel.auth,
								v => act.setChoice('auth',v),
								act.cycleAuth,
							),
							choice(
								'mimic',
								'Look like',
								'mimic',
								[{ value: 'none',label: 'itself' },{ value: 'claude-code',label: 'Claude Code' },{ value: 'codex',label: 'Codex CLI' },{ value: 'openai-js',label: 'OpenAI SDK' }],
								sel.mimic,
								v => act.setChoice('mimic',v),
								act.cycleMimic,
							),
							setting('stream','Stream from provider',sw(sel.stream),act.toggleStream),
							choice(
								'sysas',
								'System prompt as',
								'sysas',
								[{ value: '',label: 'auto' },{ value: 'instructions' },{ value: 'developer',label: 'developer msg' }],
								sel.systemAs,
								v => act.setChoice('systemAs',v),
								act.cycleSystemAs,
							),
							setting('balance','Refresh balance',<Text color={/\d/.test(sel.balance) ? C.ok : C.dim}>{sel.balance || '?'}</Text>,act.refreshBalance),
						],
						sel.id === view.activeProv,
					),
					card('conn','CONNECTION',dim(sel.hasKey ? 'key set' : sel.auth === 'none' ? 'no key needed' : 'no key yet'),[
						field(`key-${sel.id}`,sel.hasKey ? 'Replace key' : 'API key','','paste, Enter · models are fetched right after',act.setKey),
						field(`url-${sel.id}`,'Base URL',sel.baseUrl,'the provider\'s address',v => act.setProvText('url',v)),
						field(`end-${sel.id}`,'API endpoint',sel.endpoint,'full request URL, {model} is replaced · empty: from Base URL',v => act.setProvText('endpoint',v)),
						<Box flexDirection="row">
							<Box width={24} flexShrink={0}>
								{dim('   Requests go to')}
							</Box>
							<Box flexGrow={1} flexShrink={1}>
								<Text color={C.teal} wrap="truncate-middle">
									POST {sel.requestUrl}
								</Text>
							</Box>
						</Box>,
						field(`murl-${sel.id}`,'Models URL',sel.modelsUrl,'empty: from Base URL',v => act.setProvText('modelsUrl',v)),
						field(`ua-${sel.id}`,'User-Agent',sel.userAgent,'empty: from "look like"',act.setUserAgent),
					]),
					card('models','MODELS',dim(`${sel.models} listed`),[
						setting('models','Fetch models',dim(sel.models ? 'fetch again' : 'ask the provider for its list'),act.fetchModels),
						...(sel.modelList.length
							? [
									choose('main','Main model',pool(sel.model),sel.model,v => act.focusSlot('model').then(() => act.setModel(v))),
									choose('small','Small model',pool(sel.smallModel),sel.smallModel,v => act.focusSlot('smallModel').then(() => act.setModel(v))),
									...(sel.modelList.length > MAX ? [dim(`   ${sel.modelList.length} models: the lists show ${MAX}, type a part of a name below to narrow them`)] : []),
								]
							: []),
						(stops([`model-${sel.id}-${seq}`],false),null),
						<Input
							key={`model-${sel.id}-${seq}`}
							label="   Main, by name        "
							value={modelValue('model',sel.model)}
							placeholder={sel.format === 'anthropic' ? 'empty: what Claude Code asks for' : 'type to filter or name one'}
							onInput={v => void act.focusSlot('model').then(() => act.filterModels(v))}
							onSubmit={v => void act.focusSlot('model').then(() => act.setModel(v))}
						/>,
						(stops([`small-${sel.id}-${seq}`],false),null),
						<Input
							key={`small-${sel.id}-${seq}`}
							label="   Small, by name       "
							value={modelValue('smallModel',sel.smallModel)}
							placeholder="for quick haiku requests · empty: main model"
							onInput={v => void act.focusSlot('smallModel').then(() => act.filterModels(v))}
							onSubmit={v => void act.focusSlot('smallModel').then(() => act.setModel(v))}
						/>,
						...view.matches.map(m => (
							stops([`m-${m}`]),
							<Button key={`m-${m}`} plain onPress={() => act.setModel(m)}>
								<Text color={m === sel.model || m === sel.smallModel ? C.accent : C.text}>{`     ${view.slot === 'model' ? '▸' : '▹'} ${m}`}</Text>
							</Button>
						)),
						field(`max-${sel.id}`,'Max tokens',sel.maxTokens ? String(sel.maxTokens) : '','empty: what Claude Code asks for',act.setMaxTokens),
						field(`map-${sel.id}`,'Model map JSON',sel.modelMap,'{"sonnet": "gpt-5-mini"} · part of the asked model → this one',v => act.setProvJson('modelMap',v)),
					]),
					card('adv','ADVANCED',dim('null removes a header or field'),[
						field(`hdr-${sel.id}`,'Headers JSON',sel.headers,'{"x-name": "value", "drop-me": null}',v => act.setProvJson('headers',v)),
						field(`body-${sel.id}`,'Body JSON',sel.body,'{"reasoning_effort": "high"}',v => act.setProvJson('body',v)),
						field(`burl-${sel.id}`,'Balance URL',sel.balanceUrl,'empty: known hosts and relays',v => act.setProvText('balanceUrl',v)),
						field(`bpath-${sel.id}`,'Balance path',sel.balancePath,'dot path in its JSON, e.g. data.balance',v => act.setProvText('balancePath',v)),
						setting('remove','Remove provider',dim(sel.id),act.removeProvider),
						setting('file','Open providers.json',dim('every option, read on each request'),act.openProviders),
					]),
				]
			: []),
	]

	// ---------- system prompt ----------

	const sent = view.sections.filter(x => !x.off)
	const biggest = Math.max(1,...view.sections.map(x => x.chars))
	const sizeW = Math.max(6,Math.min(16,inner - 52))

	const promptPage = (): RenderChildren[] => [
		card('prompt','SYSTEM PROMPT',dim(`${view.dir}/system-prompt.md`),[
			setting('pedit','Send the edited file',sw(s.promptEdit),act.togglePromptEdit),
			setting('popen','Open the file',dim('in your editor'),act.openPrompt),
			setting('pexport','Export again',dim('the old file becomes .bak'),act.exportPrompt),
			<Box flexDirection="row">
				<Box width={24} flexShrink={0}>
					{dim('   File')}
				</Box>
				<Text color={view.promptInfo === 'no changes' || view.promptInfo === 'no file' ? C.dim : C.accent}>{view.promptInfo || '?'}</Text>
			</Box>,
			dim('A save applies to the next request. Sections you leave alone stay live.'),
		],s.promptEdit),
		card(
			'sections',
			'SECTIONS',
			dim(view.sections.length ? `${sent.length} sent · ${fmtChars(sent.reduce((n,x) => n + x.chars,0))} chars` : ''),
			[
				...(view.sections.length === 0
					? [dim('The list fills after the first request of this session.')]
					: view.sections.map(x => (
							stops([`sec-${x.id}`]),
							<Button key={`sec-${x.id}`} plain onPress={() => act.toggleSection(x.id)}>
								<Text>
									<Text color={x.off ? C.dim : C.accent}>{x.off ? '○ ' : '● '}</Text>
									<Text color={x.off ? C.dim : C.text} strikethrough={x.off}>
										{cut(x.id,26).padEnd(27)}
									</Text>
									<Text color={C.dim}>{x.scope.padEnd(8)}</Text>
									{bar((x.chars / biggest) * 100,sizeW,-1,x.off ? C.line : C.teal)}
									<Text color={C.dim}>{` ${fmtChars(x.chars).padStart(6)}`}</Text>
									{x.off ? <Text color={C.warn}> not sent</Text> : null}
								</Text>
							</Button>
						))),
				setting('restore','Send every section',dim(`${s.promptOff.length} turned off`),act.restoreSections),
			],
		),
	]

	// ---------- lazy mode ----------

	const tile = (value: string,label: string,tone: string = C.text) => (
		<Box flexDirection="column" flexGrow={1} borderStyle="round" borderColor={C.line} paddingX={1}>
			<Text color={tone} bold>
				{value}
			</Text>
			{dim(label)}
		</Box>
	)

	const lazyPage = (): RenderChildren[] => [
		card(
			'lazy',
			'LAZY MODE',
			dim(''),
			[
				(stops(['lv-off','lv-lite','lv-full','lv-ultra']),null),
				<Box flexDirection="row" flexWrap="wrap" columnGap={1}>
					{pill('lv-off','off',s.lazy === 'off',() => act.setLazy('off'),C.dim)}
					{pill('lv-lite','lite',s.lazy === 'lite',() => act.setLazy('lite'))}
					{pill('lv-full','full',s.lazy === 'full',() => act.setLazy('full'))}
					{pill('lv-ultra','ultra',s.lazy === 'ultra',() => act.setLazy('ultra'),C.warn)}
				</Box>,
				<Text color={s.lazy === 'off' ? C.dim : C.text} italic>
					{`  ${LAZY_TEXT[s.lazy] ?? ''}`}
				</Text>,
				setting('lmap','Codebase map',sw(s.lazyMap),act.toggleLazyMap),
				setting('lsub','Rules for subagents',sw(s.lazySubagents),act.toggleLazySubagents),
				dim('Saying "normal mode" alone also turns it off.'),
			],
			s.lazy !== 'off',
		),
		card('skills','SKILLS',dim('start one in this conversation'),[
			setting('sk-review','Review',dim('the current change: bugs, safety, load, tests, lean'),() => act.runSkill('review')),
			setting('sk-audit','Audit',dim('the whole repo, ranked'),() => act.runSkill('audit')),
			setting('sk-debt','Debt',dim('every shortcut: comment as a ledger'),() => act.runSkill('debt')),
			setting('sk-help','Help',dim('levels, skills and commands'),() => act.runSkill('help')),
		]),
		card('session','THIS SESSION',dim(''),[
			<Box flexDirection="row" columnGap={1}>
				{tile(`$${st.cost.toFixed(2)}`,'cost',C.ok)}
				{tile(fmtTokens(st.context),`context · ${Math.round(st.contextPct)}%`,toneOf(st.contextPct))}
				{tile(String(st.turns),'turns')}
				{tile(L.fmtDuration(st.busyMs),'agent time')}
			</Box>,
			<Box flexDirection="row">
				<Text color={C.dim}>{'  context '}</Text>
				{bar(st.contextPct,Math.max(10,inner - 16),-1,toneOf(st.contextPct))}
			</Box>,
			setting('copy','Copy as Markdown',dim('for a note or a PR'),() => act.copyStats(e.surface)),
		]),
	]

	// ---------- general ----------

	const generalPage = (): RenderChildren[] => [
		card('general','GENERAL',dim(''),[
			setting('gband','Band above the prompt',sw(s.band,['shown','hidden']),act.toggleBand),
			setting('gstatus','Status line row',sw(s.statusLine,['shown','hidden']),act.toggleStatusLine),
			setting('gtoast','Toasts',sw(s.toasts),act.toggleToasts),
			setting('gfolder','Data folder',dim(view.dir),act.openFolder),
		]),
		card('about','ABOUT',dim(''),[
			dim('Colors come from your Claude Code theme: change it with /theme and Claudia follows.'),
			dim('/claudia status · provider <id>|off · model <id> · mode <level> · prompt [on|off] · overdrive'),
			dim('Skills: /claudia:review · /claudia:audit · /claudia:debt · /claudia:help'),
		]),
	]

	const page =
		view.page === 'providers'
			? providersPage()
			: view.page === 'prompt'
				? promptPage()
				: view.page === 'lazy'
					? lazyPage()
					: view.page === 'general'
						? generalPage()
						: accountsPage()

	const fresh = now - view.lastEventAt < 15_000
	NAV.rows = rows
	NAV.btns = btns

	return (
		<Box flexDirection="column">
			{header}
			{'Client' in tbl && s.overdrive && !using && <tbl.Client key="embers" module="./fire.tsx" props={{ mode: 'strip' }} width={width - 2} height={1} />}
			{tabs}
			<Box flexDirection="column" overflowY="scroll">
				{page}
			</Box>
			<Box flexDirection="row" paddingX={1} justifyContent="space-between">
				<Text wrap="truncate-end">
					<Text color={fresh ? C.accent : C.dim}>{fresh ? '● ' : '○ '}</Text>
					<Text color={fresh ? C.text : C.dim}>{view.lastEvent}</Text>
				</Text>
				<Text color={C.dim}>{view.lastEventAt > 0 ? ago(view.lastEventAt,now,L.fmtClock) : ''}</Text>
			</Box>
			<Text color={C.dim} wrap="truncate-end">
				{'  ↑↓ rows · ←→ along a row, tabs open as you go · enter or click acts · esc closes'}
			</Text>
		</Box>
	)
}
