import { expect,mock,test } from 'claude-code/testing'

/** Whether a pill is the selected one: it is drawn filled. */
const isOn = (el: { children: unknown[] } | undefined) => JSON.stringify(el?.children ?? []).includes('backgroundColor')

const PANE = {
	plugin: 'claudia',
	component: 'Pane',
	requestId: 'claudia',
	props: { title: 'Claudia',isFocused: true,bodyColumns: 72,placement: 'dock',scroll: { offset: 0,bodyRows: 40 },view: {} },
} as const

test('the menu adds a provider, fetches its models, picks one and uses it, on every surface',async ($,on) => {
	mock.clock(on,{ now: Date.UTC(2026,11,10) })
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia',OS: 'Windows_NT' })
	const files: Record<string,string> = {}
	const asked: string[] = []
	// the kit hands hooks the path as the platform spells it
	const conf = () => JSON.parse(Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith('/home/me/.claudia/providers.json'))?.[1] ?? 'null')
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid-1' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	const ran: string[] = []
	on('command.run',($,e) => {
		ran.push(e.command)
		return {}
	})
	on('http.fetch',($,e) => {
		asked.push(`${e.url} ${e.init?.headers?.authorization ?? ''}`)
		const text = e.url.endsWith('/models') ? JSON.stringify({ data: [{ id: 'gpt-b' },{ id: 'gpt-a' }] }) : JSON.stringify({ data: { total_credits: 5,total_usage: 1.5 } })
		return { value: { status: 200,ok: true,headers: {},text } }
	})

	for (const surface of ['terminal','desktop'] as const) {
		const ui = await $.ui.mount({ ...PANE,surface })
		expect((await ui.find({ type: 'Text',text: /^ACCOUNTS$/ }))?.text).toBe('ACCOUNTS')
		if (surface === 'terminal') {
			const rows = await ui.findAll({ type: 'Text',in: 'logo' })
			expect([...new Set(rows.map(r => r.text).filter(t => t.length > 30))]).toEqual([
				'▄▀▀▀▄ █     ▄▀▀▀▄ █   █ █▀▀▀▄ ▀▀█▀▀ ▄▀▀▀▄',
				'█     █     █▄▄▄█ █   █ █   █   █   █▄▄▄█',
				'█   ▄ █     █   █ █   █ █   █   █   █   █',
				' ▀▀▀  ▀▀▀▀▀ ▀   ▀  ▀▀▀  ▀▀▀▀  ▀▀▀▀▀ ▀   ▀',
			])
		}

		await ui.press({ key: 'tab-providers' })
		if (surface === 'terminal') {
			expect((await ui.find({ type: 'Text',text: /None yet/ }))?.text).toContain('None yet')
			await ui.input({ key: 'add-0',text: 'sk-or-v1-secret' })
		}
		expect(conf().providers[0]).toMatchObject({ id: 'openrouter',format: 'openai',key: 'sk-or-v1-secret',models: ['gpt-a','gpt-b'] })
		expect(asked).toContain('https://openrouter.ai/api/v1/models Bearer sk-or-v1-secret')
		expect((await ui.find({ type: 'Text',text: /^ +2 models $/ }))?.text).toBe('    2 models ')
		expect((await ui.find({ type: 'Text',text: /^\$3\.50$/ }))?.text).toBe('$3.50')

		await ui.press({ key: 'm-gpt-b' })
		await ui.press({ key: 'use' })
		expect([conf().active,conf().providers[0].model]).toEqual(['openrouter','gpt-b'])
		expect((await ui.find({ type: 'Text',text: /^● openrouter · gpt-b$/ }))?.text).toBe('● openrouter · gpt-b')

		await ui.press({ key: 'use' })
		expect(conf().active).toBe(null)

		await ui.press({ key: 'tab-lazy' })
		expect((await ui.find({ type: 'Text',text: /^LAZY MODE$/ }))?.text).toBe('LAZY MODE')
		expect(isOn(await ui.find({ key: 'lv-full' }))).toBe(true)
		await ui.press({ key: 'lv-ultra' })
		expect(isOn(await ui.find({ key: 'lv-ultra' }))).toBe(true)
		expect(isOn(await ui.find({ key: 'lv-full' }))).toBe(false)
		await ui.press({ key: 'lv-off' })
		expect(isOn(await ui.find({ key: 'lv-off' }))).toBe(true)
		await ui.press({ key: 'lv-full' })
		await ui.press({ key: 'sk-review' })
		expect(ran).toContain('claudia:review')
		await ui.press({ key: 'tab-accounts' })
		await ui.unmount()
	}
})

test('tokens, provider fields and the band, from the panel',async ($,on) => {
	mock.clock(on,{ now: Date.UTC(2026,11,10) })
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = {}
	const at = (end: string) => Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith(end))?.[1]
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('fs.remove',($,e) => {
		delete files[e.path]
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	on('http.fetch',() => ({ value: { status: 200,ok: true,headers: {},text: '{"data":[]}' } }))
	const tok = `sk-ant-oat01-${'a'.repeat(40)}`

	on('fs.list',($,e) => {
		const dir = e.path.replace(/\\/g,'/').replace(/\/+$/,'')
		const names = Object.keys(files)
			.map(k => k.replace(/\\/g,'/'))
			.filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/'))
			.map(k => ({ name: k.slice(dir.length + 1),kind: 'file' as const,size: 1,mtimeMs: 0,isLink: false }))
		return { value: names }
	})
	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.input({ key: 'tok-0',text: `ultra  ${tok}  ` })
	expect(at('/.claudia/accounts/ultra.txt')).toBe(`${tok}\n`)
	expect((await ui.find({ type: 'Text',text: /^ULTRA/ }))?.text).toBe('ULTRA            ')
	await ui.input({ key: 'tok-1',text: 'nonsense' })
	expect((await ui.find({ type: 'Text',text: /not a Claude token/ }))?.text).toContain('not a Claude token')
	await ui.press({ key: 'rm-ultra' })
	expect(at('/.claudia/accounts/ultra.txt')).toBe(undefined)
	await ui.press({ key: 'tab-providers' })
	await ui.input({ key: 'add-2',text: 'https://relay.example.com/v1 sk-x' })
	const conf = () => JSON.parse(at('/.claudia/providers.json') ?? 'null')
	await ui.input({ key: 'hdr-relay-3',text: '{"x-team": "core", "x-drop": null}' })

	expect(conf().providers[0].headers).toEqual({ 'x-team': 'core','x-drop': null })
	await ui.input({ key: 'body-relay-3',text: '[1,2]' })
	expect((await ui.find({ type: 'Text',text: /needs a JSON object/ }))?.text).toContain('body needs a JSON object')
	await ui.input({ key: 'end-relay-4',text: 'https://relay.example.com/x/{model}/chat' })
	await ui.press({ key: 'stream' })
	expect([conf().providers[0].endpoint,conf().providers[0].stream]).toEqual(['https://relay.example.com/x/{model}/chat',false])
	await ui.unmount()

	const band = await $.ui.mount({
		plugin: 'claudia',
		component: 'AbovePrompt',
		surface: 'terminal',
		props: { hasSurvey: false,isCollapsed: false,isWorking: false,maxRows: 10,bodyColumns: 100,scroll: { offset: 0,bodyRows: 10 },view: {} },
	})
	await band.press({ key: 'band-lite' })
	expect(JSON.stringify(await band.findAll({ type: 'Button' }))).toContain('band-lite')
	const p2 = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await p2.press({ key: 'tab-lazy' })
	expect(isOn(await p2.find({ key: 'lv-lite' }))).toBe(true)
	await p2.unmount()
	await band.unmount()
})

test('every choice is picked directly, not only cycled',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = {}
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	on('http.fetch',() => ({ value: { status: 404,ok: false,headers: {},text: '' } }))
	const conf = () => JSON.parse(Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith('/.claudia/providers.json'))?.[1] ?? 'null')

	for (const surface of ['terminal','desktop'] as const) {
		const ui = await $.ui.mount({ ...PANE,surface })
		await ui.press({ key: 'tab-accounts' })
		await ui.press({ key: 'mode-wait' })
		expect(isOn(await ui.find({ key: 'mode-wait' }))).toBe(true)
		await ui.press({ key: 'th-90' })
		expect(isOn(await ui.find({ key: 'th-90' }))).toBe(true)
		expect(isOn(await ui.find({ key: 'th-95' }))).toBe(false)
		await ui.press({ key: 'mode-switch' })
		await ui.press({ key: 'th-95' })
		await ui.unmount()
	}

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.press({ key: 'tab-providers' })
	await ui.input({ key: 'add-0',text: 'https://a.example.com/v1 k1' })
	await ui.input({ key: 'add-1',text: 'https://b.example.com/v1 k2' })
	await ui.press({ key: 'pick-a' })
	await ui.press({ key: 'fmt-gemini' })
	await ui.press({ key: 'mimic-codex' })
	await ui.press({ key: 'sysas-developer' })
	const a = conf().providers.find((p: { id: string }) => p.id === 'a')
	expect([a.format,a.auth,a.mimic,a.systemAs]).toEqual(['gemini','x-goog-api-key','codex','developer'])
	expect(isOn(await ui.find({ key: 'fmt-gemini' }))).toBe(true)
	await ui.press({ key: 'sysas-auto' })
	expect(conf().providers.find((p: { id: string }) => p.id === 'a').systemAs).toBe('')
	await ui.unmount()
})

test('the catalog, the active provider dropdown, rename and the connection test',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = {}
	const sent: { url: string; body: string }[] = []
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	on('http.fetch',($,e) => {
		sent.push({ url: e.url,body: typeof e.init?.body === 'string' ? e.init.body : '' })
		if (e.url.endsWith('/models')) return { value: { status: 200,ok: true,headers: {} as Record<string,string>,text: JSON.stringify({ data: [{ id: 'qwen3' },{ id: 'llama4' }] }) } }
		return { value: { status: 200,ok: true,headers: { 'content-type': 'application/json' } as Record<string,string>,text: JSON.stringify({ choices: [{ message: { content: 'OK' },finish_reason: 'stop' }] }) } }
	})
	const conf = () => JSON.parse(Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith('/.claudia/providers.json'))?.[1] ?? 'null')

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.press({ key: 'tab-providers' })
	const counts = await Promise.all(['catalog','catalog-routers','catalog-local'].map(async k => ((await ui.find({ key: k }))?.props.options as unknown[]).length))
	expect(counts).toEqual([33,27,11])
	await ui.select({ key: 'catalog-local',value: 'ollama' })
	expect(conf().providers[0]).toMatchObject({ id: 'ollama',format: 'openai',url: 'http://localhost:11434/v1',auth: 'none',models: ['llama4','qwen3'] })
	expect((await ui.find({ type: 'Text',text: /^POST / }))?.text).toBe('POST http://localhost:11434/v1/chat/completions')

	await ui.press({ key: 'test' })
	expect((await ui.find({ type: 'Text',text: /pick a main model first/ }))?.text).toBe('pick a main model first')
	await ui.select({ key: 'main',value: 'qwen3' })
	expect(conf().providers[0].model).toBe('qwen3')
	await ui.press({ key: 'test' })
	expect(JSON.parse(sent[sent.length - 1]!.body).model).toBe('qwen3')
	expect((await ui.find({ type: 'Text',text: /^ok · / }))?.text).toMatch(/^ok · \d+ ms · qwen3 said "OK"$/)

	await ui.input({ key: 'name-ollama-1',text: 'home box' })
	expect(conf().providers[0].id).toBe('home-box')
	await ui.select({ key: 'active',value: 'home-box' })
	expect(conf().active).toBe('home-box')
	await ui.select({ key: 'active',value: '' })
	expect(conf().active).toBe(null)
	await ui.unmount()
})

test('a provider with hundreds of models keeps the pane drawable',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = {}
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	const many = Array.from({ length: 350 },(x,i) => ({ id: `vendor/model-${i}` }))
	on('http.fetch',() => ({ value: { status: 200,ok: true,headers: {} as Record<string,string>,text: JSON.stringify({ data: many }) } }))

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.press({ key: 'tab-providers' })
	await ui.input({ key: 'add-0',text: 'sk-or-v1-abc' })
	expect(((await ui.find({ key: 'main' }))?.props.options as unknown[]).length).toBe(64)
	await ui.input({ key: 'model-openrouter-1',text: 'model-34',kind: 'change' })
	expect(((await ui.find({ key: 'main' }))?.props.options as { value: string }[]).map(o => o.value)).toEqual(['vendor/model-34','vendor/model-340','vendor/model-341','vendor/model-342','vendor/model-343','vendor/model-344','vendor/model-345','vendor/model-346','vendor/model-347','vendor/model-348','vendor/model-349'])
	await ui.unmount()
})

test('connecting accounts in the browser, as many as you like',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia',OS: 'Windows_NT' })
	const files: Record<string,string> = {}
	const at = (end: string) => Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith(end))?.[1]
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('fs.list',($,e) => {
		const dir = e.path.replace(/\\/g,'/').replace(/\/+$/,'')
		const names = Object.keys(files)
			.map(k => k.replace(/\\/g,'/'))
			.filter(k => k.startsWith(`${dir}/`))
			.map(k => ({ name: k.slice(dir.length + 1),kind: 'file' as const,size: 1,mtimeMs: 0,isLink: false }))
		return { value: names }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	const opened: string[][] = []
	on('process.run',($,e) => {
		opened.push([...e.argv])
		return { value: { exitCode: 0,stdout: '',stderr: '',isStdoutTruncated: false,isStderrTruncated: false } }
	})
	const posted: { url: string; body: Record<string,unknown> }[] = []
	let n = 0
	on('http.fetch',($,e) => {
		posted.push({ url: e.url,body: JSON.parse(String(e.init?.body ?? '{}')) })
		n++
		return { value: { status: 200,ok: true,headers: {} as Record<string,string>,text: JSON.stringify({ access_token: `sk-ant-oat01-${String(n).repeat(40)}`,account: { email_address: n === 1 ? 'Me.Work@example.com' : 'home@example.com' } }) } }
	})

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	expect((await ui.find({ type: 'Text',text: /none connected/ }))?.text).toBe('none connected')
	expect(await ui.find({ key: 'first-ultra' })).toBe(undefined)

	for (const round of [1,2]) {
		await ui.press({ key: 'connect' })
		const link = new URL(String((await ui.findAll({ type: 'Link' }))[0]!.props.href))
		expect(opened[opened.length - 1]).toEqual(['rundll32','url.dll,FileProtocolHandler',link.toString()])
		expect(`${link.origin}${link.pathname}`).toBe('https://claude.com/cai/oauth/authorize')
		const q: Record<string,string> = {}
		link.searchParams.forEach((v,k) => void (q[k] = v))
		expect(q).toMatchObject({ code: 'true',client_id: '9d1c250a-e61b-44d9-88ed-5944d1962f5e',response_type: 'code',scope: 'user:inference',code_challenge_method: 'S256' })
		const state = link.searchParams.get('state')!
		const codeKey = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('code-'))!.key!
		if (round === 1) {
			await ui.input({ key: codeKey,text: 'abc#not-the-state' })
			expect(posted).toHaveLength(0)
			const again = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('code-'))!.key!
			await ui.input({ key: again,text: `the-code#${state}` })
		} else {
			await ui.input({ key: codeKey,text: `https://platform.claude.com/oauth/code/callback?code=second&state=${state}` })
		}
		const sent = posted[posted.length - 1]!
		expect(sent.url).toBe('https://platform.claude.com/v1/oauth/token')
		expect(sent.body).toMatchObject({ grant_type: 'authorization_code',code: round === 1 ? 'the-code' : 'second',state,client_id: '9d1c250a-e61b-44d9-88ed-5944d1962f5e',redirect_uri: 'https://platform.claude.com/oauth/code/callback',expires_in: 31536000 })
		expect(typeof sent.body.code_verifier).toBe('string')
	}
	expect(at('/.claudia/accounts/me.work.txt')).toBe(`sk-ant-oat01-${'1'.repeat(40)}\n`)
	expect(at('/.claudia/accounts/home.txt')).toBe(`sk-ant-oat01-${'2'.repeat(40)}\n`)
	expect(isOn(await ui.find({ key: 'first-home' }))).toBe(true)
	await ui.press({ key: 'first-me.work' })
	expect(isOn(await ui.find({ key: 'first-me.work' }))).toBe(true)
	expect(await ui.find({ key: 'first-session' })).toBe(undefined)
	await ui.unmount()
})

test('an organization connects with its API key, checked before it is saved',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = {}
	const at = (end: string) => Object.entries(files).find(([k]) => k.replace(/\\/g,'/').endsWith(end))?.[1]
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => (e.path in files ? { value: files[e.path]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('fs.list',($,e) => {
		const dir = e.path.replace(/\\/g,'/').replace(/\/+$/,'')
		const names = Object.keys(files)
			.map(k => k.replace(/\\/g,'/'))
			.filter(k => k.startsWith(`${dir}/`))
			.map(k => ({ name: k.slice(dir.length + 1),kind: 'file' as const,size: 1,mtimeMs: 0,isLink: false }))
		return { value: names }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	const GOOD = 'sk-ant-api03-' + 'g'.repeat(40)
	const checked: Record<string,string>[] = []
	on('http.fetch',($,e) => {
		const h = { ...(e.init?.headers ?? {}) } as Record<string,string>
		checked.push(h)
		const ok = e.url === 'https://api.anthropic.com/v1/models?limit=1' && h['x-api-key'] === GOOD
		return { value: { status: ok ? 200 : 401,ok,headers: (ok ? { 'anthropic-organization-id': '1a2b3c4d-0000-4000-8000-000000000000' } : {}) as Record<string,string>,text: ok ? '{"data":[]}' : '{"error":{"message":"invalid x-api-key"}}' } }
	})

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.input({ key: 'org-0',text: 'sk-ant-api03-' + 'b'.repeat(40) })
	expect((await ui.find({ type: 'Text',text: /API key was refused \(401\)/ }))?.text).toContain('refused')
	expect(Object.keys(files).some(k => k.includes('accounts'))).toBe(false)
	await ui.input({ key: 'org-1',text: 'sk-ant-admin01-' + 'a'.repeat(40) })
	expect((await ui.find({ type: 'Text',text: /admin key/ }))?.text).toContain('admin key')
	await ui.input({ key: 'org-2',text: GOOD })
	expect(checked[checked.length - 1]).toMatchObject({ 'x-api-key': GOOD,'anthropic-version': '2023-06-01' })
	expect(at('/.claudia/accounts/org-1a2b3c4d.txt')).toBe(`${GOOD}\n`)
	await ui.input({ key: 'org-3',text: `Team ${GOOD}` })
	expect(at('/.claudia/accounts/team.txt')).toBe(`${GOOD}\n`)
	expect((await ui.findAll({ type: 'Text',text: /^api  $/ })).length).toBe(2)
	expect((await ui.findAll({ type: 'Input' })).find(x => x.key === 'org-4')?.props.label).toBe('Anthropic API key ')
	expect(isOn(await ui.find({ key: 'first-org-1a2b3c4d' }))).toBe(true)
	await ui.press({ key: 'first-team' })
	expect(isOn(await ui.find({ key: 'first-team' }))).toBe(true)
	await ui.unmount()
})

test('accounts are renamed in place: file, order and primary go with them',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const T1 = 'sk-ant-oat01-' + '1'.repeat(40)
	const T2 = 'sk-ant-oat01-' + '2'.repeat(40)
	const files: Record<string,string> = { '/home/me/.claudia/ultra.txt': `${T2}\n` }
	const norm = (k: string) => k.replace(/\\/g,'/').replace(/^[A-Za-z]:/,'')
	const key = (path: string) => Object.keys(files).find(k => norm(k) === norm(path)) ?? path
	const at = (end: string) => Object.entries(files).find(([k]) => norm(k).endsWith(end))?.[1]
	on('fs.exists',($,e) => ({ value: key(e.path) in files }))
	on('fs.read',($,e) => (key(e.path) in files ? { value: files[key(e.path)]! } : { deny: 'ENOENT' }))
	on('fs.write',($,e) => {
		files[key(e.path)] = e.text
		return { value: undefined }
	})
	on('fs.remove',($,e) => {
		delete files[key(e.path)]
		return { value: undefined }
	})
	on('fs.rename',($,e) => {
		files[key(e.to)] = files[key(e.from)]!
		delete files[key(e.from)]
		return { value: undefined }
	})
	on('fs.list',($,e) => {
		const dir = norm(e.path).replace(/\/+$/,'')
		const names = Object.keys(files)
			.map(norm)
			.filter(k => k.startsWith(`${dir}/`))
			.map(k => ({ name: k.slice(dir.length + 1),kind: 'file' as const,size: 1,mtimeMs: 0,isLink: false }))
		return { value: names }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.input({ key: 'tok-0',text: `work ${T1}` })
	await ui.press({ key: 'first-work' })
	expect(isOn(await ui.find({ key: 'first-work' }))).toBe(true)

	// arrows and the mouse only: no Button answers a letter or a digit, the open tab takes the focus first
	const buttons = await ui.findAll({ type: 'Button' })
	expect(buttons.filter(b => 'hotkey' in b.props).map(b => b.key)).toEqual([])
	expect(buttons.filter(b => 'autoFocus' in b.props).map(b => b.key)).toEqual(['tab-accounts'])
	// pills are cards: the focus bars them instead of inverting a filled one to black
	const pills = buttons.filter(b => /^(tab|mode|first|th)-/.test(b.key ?? ''))
	expect(pills.length).toBe(16)
	expect(pills.filter(b => !JSON.stringify(b.children).includes('"type":"Box"')).map(b => b.key)).toEqual([])

	await ui.press({ key: 'ren-work' })
	const field = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('rename-work-'))!
	expect(field.props.value).toBe('work')
	await ui.input({ key: field.key!,text: 'Home Max' })
	expect(at('/.claudia/accounts/home-max.txt')).toBe(`${T1}\n`)
	expect(at('/.claudia/accounts/work.txt')).toBe(undefined)
	expect(isOn(await ui.find({ key: 'first-home-max' }))).toBe(true)
	expect(await ui.find({ key: 'first-work' })).toBe(undefined)

	await ui.press({ key: 'ren-ultra' })
	const f2 = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('rename-ultra-'))!
	await ui.input({ key: f2.key!,text: 'home-max' })
	expect((await ui.find({ type: 'Text',text: /is taken/ }))?.text).toContain('HOME-MAX is taken')
	const f3 = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('rename-ultra-'))!
	await ui.input({ key: f3.key!,text: 'max-2' })
	expect(at('/.claudia/accounts/max-2.txt')).toBe(`${T2}\n`)
	expect(at('/.claudia/ultra.txt')).toBe(undefined)
	expect(isOn(await ui.find({ key: 'first-home-max' }))).toBe(true)
	expect((await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('first-')).map(b => b.key)).toEqual(['first-home-max','first-max-2'])
	await ui.unmount()
})
