import { describe,expect,test } from 'claude-code/testing'

import * as Q from '../hooks/prompt'

const ENGINE: Q.Sec[] = [
	{ id: 'intro',text: 'You are Claude Code.',scope: 'shared' },
	{ id: 'tone',text: 'Be brief.\n',scope: 'shared' },
	{ id: 'env',text: 'Date: 2026-12-10',scope: 'session' },
]

describe('the system prompt file',() => {
	test('an untouched file sends the live sections',async () => {
		const file = Q.parsePrompt(Q.exportPrompt(ENGINE))
		const orig = Q.origOf(ENGINE)
		const later = ENGINE.map(s => (s.id === 'env' ? { ...s,text: 'Date: 2026-12-11' } : s))
		expect(Q.applyPrompt(later,file,orig)).toEqual(later)
		expect(Q.promptDiff(file,orig)).toEqual({ changed: 0,dropped: 0,added: 0,whole: false })
	})

	test('edited, deleted and added sections, saved with CRLF by a Windows editor',async () => {
		const text = Q.exportPrompt(ENGINE)
			.replace('You are Claude Code.','You are Claudia.')
			.replace('<!-- claudia:section id=tone scope=shared -->\nBe brief.\n','')
			.concat('\n<!-- claudia:section id=rules scope=shared -->\nAlways answer in Turkish.\n')
			.replace(/\n/g,'\r\n')
		const file = Q.parsePrompt(`﻿${text}`)
		const orig = Q.origOf(ENGINE)
		const later = [...ENGINE,{ id: 'mcp',text: 'MCP servers: none',scope: 'session' as const }]
		expect(Q.applyPrompt(later,file,orig)).toEqual([
			{ id: 'intro',text: 'You are Claudia.',scope: 'shared' },
			{ id: 'env',text: 'Date: 2026-12-10',scope: 'session' },
			{ id: 'mcp',text: 'MCP servers: none',scope: 'session' },
			{ id: 'claudia:rules',text: 'Always answer in Turkish.',scope: 'session' },
		])
		expect(Q.promptDiff(file,orig)).toEqual({ changed: 1,dropped: 1,added: 1,whole: false })
	})

	test('a file without markers is the whole prompt',async () => {
		const file = Q.parsePrompt(`${Q.HEAD}\nOnly this.\n`)
		expect(Q.applyPrompt(ENGINE,file,Q.origOf(ENGINE))).toEqual([{ id: 'claudia:custom',text: 'Only this.',scope: 'session' }])
		expect(Q.applyPrompt(ENGINE,Q.parsePrompt('   \n'),{})).toEqual(ENGINE)
	})
})

describe('lazy mode',() => {
	const SKILL = '---\nname: lazy\n---\n\n# Lazy\n\nRules.\n\n| Level | Behavior |\n|---|---|\n| **lite** | L |\n| **full** | F |\n| **ultra** | U |\n'

	test('only the chosen level row stays',async () => {
		const t = Q.lazyText(SKILL,'ultra')
		expect(t.startsWith('CLAUDIA LAZY MODE ACTIVE — level: ultra')).toBe(true)
		expect(t).toContain('| **ultra** | U |')
		expect(t).not.toContain('| **lite** |')
		expect(t).not.toContain('name: lazy')
	})

	test('"normal mode" alone turns it off, a request mentioning it does not',async () => {
		expect(Q.isOffPhrase('Normal mode!')).toBe(true)
		expect(Q.isOffPhrase('add a normal mode toggle')).toBe(false)
	})

	test('the codebase map groups definitions by folder',async () => {
		const map = Q.buildMap([
			'src/util/fmt.ts:export function fmtDate(d: Date) {',
			'src/util/fmt.ts:export const pad = 2',
			'src/app.py:def main():',
			'src/app.py:class _Hidden:',
			'tests/a.test.ts:export function t() {}',
			'node_modules/x/index.js:export default function x() {}',
			'weird path/a.ts:export const no = 1',
		])
		expect(map).toBe('Codebase map (what already exists; reuse it, read a file only when you need its details):\nsrc/util/: fmtDate, pad\nsrc/: main')
		expect(Q.buildMap([])).toBe('')
	})
})
