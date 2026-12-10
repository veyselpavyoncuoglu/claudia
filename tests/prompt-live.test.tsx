import { expect,mock,test } from 'claude-code/testing'

const PANE = {
	plugin: 'claudia',
	component: 'Pane',
	requestId: 'claudia',
	props: { title: 'Claudia',isFocused: true,bodyColumns: 72,placement: 'dock',scroll: { offset: 0,bodyRows: 40 },view: {} },
} as const

test('the edited system prompt applies on the next request, the lazy section rides after it',async ($,on) => {
	mock.clock(on)
	mock.store(on)
	mock.env(on,{ CLAUDIA_HOME: '/home/me/.claudia' })
	const files: Record<string,string> = { 'skills/lazy/SKILL.md': '---\nname: lazy\n---\n# Lazy\n\n| **lite** | L |\n| **full** | F |\n| **ultra** | U |\n' }
	const at = (end: string) => Object.keys(files).find(k => k.replace(/\\/g,'/').endsWith(end))
	on('fs.exists',($,e) => ({ value: e.path in files }))
	on('fs.read',($,e) => {
		const k = e.path in files ? e.path : at(e.path.replace(/\\/g,'/').replace(/^.*\/skills\//,'skills/'))
		return k ? { value: files[k]! } : { deny: 'ENOENT' }
	})
	on('fs.write',($,e) => {
		files[e.path] = e.text
		return { value: undefined }
	})
	on('session.id',() => ({ value: 'sid' }))
	on('ui.toast',() => ({ value: undefined }))
	on('ui.invalidate',() => ({ value: undefined }))
	let date = '2026-12-10'
	const IN = { model: 'claude-opus-5-5',promptModel: 'claude-opus-5-5',surfaces: ['terminal'],tools: ['Read'],outputStyle: null,traits: [] } as const
	// the engine's own composition, beneath the plugin
	on('prompt.compose',() => ({
		sections: [
			{ id: 'intro',text: 'You are Claude Code.',scope: 'shared' },
			{ id: 'tone',text: 'Be brief.',scope: 'shared' },
			{ id: 'env',text: `Date: ${date}`,scope: 'session' },
		],
	}))

	const before = (await $.prompt.compose(IN)).sections
	expect(before.map(s => s.id)).toEqual(['intro','tone','env','claudia:lazy'])
	expect(before[3]!.text).toContain('level: full')

	const ui = await $.ui.mount({ ...PANE,surface: 'terminal' })
	await ui.press({ key: 'tab-prompt' })
	await ui.press({ key: 'pedit' })
	const path = at('/home/me/.claudia/system-prompt.md')!
	expect(files[path]).toContain('<!-- claudia:section id=tone scope=shared -->\nBe brief.')
	expect(files[path]).not.toContain('LAZY MODE')

	files[path] = files[path]!.replace('You are Claude Code.','You are Claudia.').replace('<!-- claudia:section id=tone scope=shared -->\nBe brief.','')
	date = '2026-12-11'
	const after = (await $.prompt.compose(IN)).sections
	expect(after.map(s => [s.id,s.text.slice(0,20)])).toEqual([
		['intro','You are Claudia.'],
		['env','Date: 2026-12-11'],
		['claudia:lazy','CLAUDIA LAZY MODE AC'],
	])
	await ui.press({ key: 'pedit' })
	expect((await $.prompt.compose(IN)).sections.map(s => s.id)).toEqual(['intro','tone','env','claudia:lazy'])
	await ui.press({ key: 'sec-tone' })
	expect((await $.prompt.compose(IN)).sections.map(s => s.id)).toEqual(['intro','env','claudia:lazy'])
	expect((await ui.find({ key: 'sec-tone' }))?.text).toContain('not sent')
	await ui.press({ key: 'restore' })
	expect((await $.prompt.compose(IN)).sections.map(s => s.id)).toEqual(['intro','tone','env','claudia:lazy'])
	await ui.unmount()
})
