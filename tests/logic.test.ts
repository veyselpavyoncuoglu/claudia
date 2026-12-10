import { describe,expect,test } from 'claude-code/testing'

import * as L from '../hooks/logic'

const H = 3_600_000
const NOW = Date.UTC(2026,11,1,10,0,0)

const usage = (windows: Record<string,[number,number]>,extra: Partial<L.Usage> = {}): L.Usage => ({
	windows: Object.fromEntries(Object.entries(windows).map(([k,[util,resetAt]]) => [k,{ util,resetAt }])),
	limitedUntil: 0,
	badToken: false,
	updatedAt: NOW,
	...extra,
})

const S = (over: Partial<L.Settings> = {}): L.Settings => ({ ...L.DEFAULTS,order: ['ultra','pro'],...over })

describe('headers',() => {
	test('reads every unified window as a percent with its reset',async () => {
		const p = L.parseRateHeaders({
			'anthropic-ratelimit-unified-7d-utilization': '0.34',
			'anthropic-ratelimit-unified-7d-reset': '1796583600',
			'anthropic-ratelimit-unified-5h-utilization': '0.951',
			'anthropic-ratelimit-unified-5h-reset': '1796500000',
			'anthropic-ratelimit-unified-status': 'allowed',
			'anthropic-ratelimit-unified-reset': '1796583600',
			'request-id': 'req_x',
		})
		expect(p.windows['7d']).toEqual({ util: 34,resetAt: 1796583600000 })
		expect(p.windows['5h']).toEqual({ util: 95.1,resetAt: 1796500000000 })
		expect(p.rejected).toBe(false)
	})

	test('a rejected window counts as full',async () => {
		const p = L.parseRateHeaders({
			'anthropic-ratelimit-unified-5h-utilization': '0.9',
			'anthropic-ratelimit-unified-5h-status': 'rejected',
			'anthropic-ratelimit-unified-status': 'rejected',
			'anthropic-ratelimit-unified-reset': '1796500000',
		})
		expect(p.windows['5h']!.util).toBe(100)
		expect(p.rejected).toBe(true)
		expect(p.resetAt).toBe(1796500000000)
	})

	test('a 429 marks the account limited until the reset',async () => {
		const u = L.applyReading(undefined,{ windows: {},rejected: true,resetAt: NOW + 2 * H },429,NOW)
		expect(u.limitedUntil).toBe(NOW + 2 * H)
		expect(L.isAvailable(u,95,NOW)).toBe(false)
		expect(L.isAvailable(u,95,NOW + 2 * H + 1)).toBe(true)
	})

	test('a 429 with no reset waits for retry-after, else five minutes',async () => {
		expect(L.applyReading(undefined,{ windows: {},rejected: false,resetAt: 0 },429,NOW,120).limitedUntil).toBe(NOW + 120_000)
		expect(L.applyReading(undefined,{ windows: {},rejected: false,resetAt: 0 },429,NOW).limitedUntil).toBe(NOW + 300_000)
	})

	test('a good answer clears an old limit',async () => {
		const limited = usage({},{ limitedUntil: NOW + H })
		expect(L.applyReading(limited,{ windows: {},rejected: false,resetAt: 0 },200,NOW).limitedUntil).toBe(0)
	})
})

describe('picking the account',() => {
	test('Ultra first while it is under the threshold',async () => {
		const u = { ultra: usage({ '5h': [94.9,NOW + H] }),pro: usage({ '5h': [0,NOW + H] }) }
		expect(L.pickAccount(S(),['ultra','pro'],u,NOW,{ kind: 'heavy',current: 'ultra' })).toBe('ultra')
	})

	test('at 95% on either window it moves to Pro',async () => {
		const five = { ultra: usage({ '5h': [95,NOW + H] }),pro: usage({}) }
		const week = { ultra: usage({ '5h': [10,NOW + H],'7d': [96,NOW + 50 * H] }),pro: usage({}) }
		expect(L.pickAccount(S(),['ultra','pro'],five,NOW,{ kind: 'heavy',current: 'ultra' })).toBe('pro')
		expect(L.pickAccount(S(),['ultra','pro'],week,NOW,{ kind: 'heavy',current: 'ultra' })).toBe('pro')
	})

	test('Ultra comes back the moment its window resets',async () => {
		const u = { ultra: usage({ '5h': [99,NOW + H] }),pro: usage({ '5h': [20,NOW + 4 * H] }) }
		expect(L.pickAccount(S(),['ultra','pro'],u,NOW + H - 1,{ kind: 'heavy',current: 'pro' })).toBe('pro')
		expect(L.pickAccount(S(),['ultra','pro'],u,NOW + H,{ kind: 'heavy',current: 'pro' })).toBe('ultra')
	})

	test('with return-to-primary off it stays on Pro while Pro has room',async () => {
		const u = { ultra: usage({ '5h': [10,NOW + H] }),pro: usage({ '5h': [20,NOW + 4 * H] }) }
		expect(L.pickAccount(S({ returnToPrimary: false }),['ultra','pro'],u,NOW,{ kind: 'heavy',current: 'pro' })).toBe('pro')
	})

	test('both full gives null, and the earliest reset wins the wait',async () => {
		const u = { ultra: usage({ '5h': [96,NOW + 3 * H] }),pro: usage({ '5h': [97,NOW + H] }) }
		expect(L.pickAccount(S(),['ultra','pro'],u,NOW,{ kind: 'heavy',current: 'pro' })).toBe(null)
		expect(L.earliestFree(S(),['ultra','pro'],u,NOW)).toEqual({ id: 'pro',at: NOW + H })
	})

	test('an account blocked on two windows frees at the later reset',async () => {
		const u = usage({ '5h': [99,NOW + H],'7d': [99,NOW + 30 * H] })
		expect(L.freeAt(u,95,NOW)).toBe(NOW + 30 * H)
	})

	test('the order setting puts Pro first',async () => {
		const u = { ultra: usage({}),pro: usage({}) }
		expect(L.pickAccount(S({ order: ['pro','ultra'] }),['pro','ultra'],u,NOW,{ kind: 'heavy',current: null })).toBe('pro')
	})

	test('wait mode never switches: it waits on the primary',async () => {
		const u = { ultra: usage({ '5h': [96,NOW + 2 * H] }),pro: usage({}) }
		expect(L.pickAccount(S({ mode: 'wait' }),['ultra','pro'],u,NOW,{ kind: 'heavy',current: 'ultra' })).toBe(null)
		expect(L.earliestFree(S({ mode: 'wait' }),['ultra','pro'],u,NOW)).toEqual({ id: 'ultra',at: NOW + 2 * H })
	})

	test('a bad token is never picked',async () => {
		const u = { ultra: usage({},{ badToken: true }),pro: usage({}) }
		expect(L.pickAccount(S(),['ultra','pro'],u,NOW,{ kind: 'heavy',current: null })).toBe('pro')
	})

	test('a 100% threshold only switches on a real refusal',async () => {
		const u = { ultra: usage({ '5h': [99.9,NOW + H] }),pro: usage({}) }
		expect(L.pickAccount(S({ threshold: 100 }),['ultra','pro'],u,NOW,{ kind: 'heavy',current: null })).toBe('ultra')
	})
})

describe('overdrive',() => {
	test('light work goes to Pro, heavy to Ultra',async () => {
		const u = { ultra: usage({}),pro: usage({}) }
		const s = S({ overdrive: true })
		expect(L.pickAccount(s,['ultra','pro'],u,NOW,{ kind: 'light',current: null })).toBe('pro')
		expect(L.pickAccount(s,['ultra','pro'],u,NOW,{ kind: 'heavy',current: null })).toBe('ultra')
	})

	test('light work falls back to Ultra when Pro is full',async () => {
		const u = { ultra: usage({}),pro: usage({ '5h': [99,NOW + H] }) }
		expect(L.pickAccount(S({ overdrive: true }),['ultra','pro'],u,NOW,{ kind: 'light',current: null })).toBe('ultra')
	})

	test('the light marker is found only in the system prompt',async () => {
		const light = JSON.stringify({ model: 'claude-sonnet-5-5',system: [{ type: 'text',text: `You are...\n${L.LIGHT_MARKER}\nSen...` }],messages: [] })
		const mention = JSON.stringify({ model: 'claude-opus-5-5',system: 'main agent',messages: [{ role: 'user',content: L.LIGHT_MARKER }] })
		expect(L.isLightRequest(light)).toBe(true)
		expect(L.isLightRequest(mention)).toBe(false)
		expect(L.isLightRequest('not json ' + L.LIGHT_MARKER)).toBe(false)
	})
})

describe('requests and tokens',() => {
	test('count_tokens is told apart from a reply',async () => {
		expect(L.apiKind('https://api.anthropic.com/v1/messages/count_tokens?beta=true','POST')).toBe('count')
		expect(L.apiKind('https://api.anthropic.com/v1/messages?beta=true','POST')).toBe('messages')
		expect(L.apiKind('https://api.anthropic.com/v1/models','GET')).toBe(null)
	})

	test('only POST /v1/messages is routed',async () => {
		expect(L.isMessagesRequest('https://api.anthropic.com/v1/messages?beta=true','POST')).toBe(true)
		expect(L.isMessagesRequest('https://api.anthropic.com/v1/messages/count_tokens?beta=true','POST')).toBe(false)
		expect(L.isMessagesRequest('https://api.anthropic.com/v1/messages','GET')).toBe(false)
		expect(L.isMessagesRequest('https://api.anthropic.com/api/oauth/usage','GET')).toBe(false)
	})

	test('a token is found in a file with a BOM, spaces and a label',async () => {
		const tok = 'sk-ant-oat01-' + 'a'.repeat(40) + '_B-c'
		expect(L.cleanToken(`﻿  Your token: ${tok}  \r\n`)).toBe(tok)
		expect(L.cleanToken('nothing here')).toBe(null)
	})

	test('settings from the store are cleaned',async () => {
		const s = L.normalizeSettings({ mode: 'bogus',order: ['pro','pro','Bad Name!',3],threshold: 7,overdrive: true,continueText: '  ' })
		expect(s.mode).toBe('switch')
		expect(s.order).toEqual(['pro'])
		expect(s.threshold).toBe(50)
		expect(s.overdrive).toBe(true)
		expect(s.continueText).toBe('continue')
		expect(s.lazy).toBe('full')
		expect(L.normalizeSettings({ lazy: 'ultra' }).lazy).toBe('ultra')
		expect(L.normalizeSettings({ lazy: 'mega' }).lazy).toBe('full')
	})
})

describe('the login\'s own reading',() => {
	test('engine rate limits become windows',async () => {
		const u = L.sessionUsage([{ kind: 'five_hour',percentUsed: 42.5,resetsAt: '2026-12-01T12:00:00Z' },{ kind: 'seven_day',percentUsed: 7 }],undefined,NOW)
		expect(u!.windows).toEqual({ '5h': { util: 42.5,resetAt: Date.UTC(2026,11,1,12) },'7d': { util: 7,resetAt: 0 } })
		expect(L.sessionUsage([],undefined,NOW)).toBe(null)
	})
})

describe('any number of accounts',() => {
	test('names become ids, the kept order leads and new accounts follow by name',async () => {
		expect([L.accountId('Work Max'),L.accountId('me.work@example.com'),L.accountId('session'),L.accountId('  ')]).toEqual(['work-max','me.work','session-2',''])
		expect(L.orderOf(['pro','gone','ultra'],['ultra','zeta','alpha','pro'])).toEqual(['pro','ultra','alpha','zeta'])
		const tok = 'sk-ant-oat01-' + 'x'.repeat(40)
		expect(L.parseTokenLine(`Team A ${tok}`)).toEqual({ name: 'team',token: tok })
		expect(L.parseTokenLine(`work: ${tok}`)).toEqual({ name: 'work',token: tok })
		expect(L.parseTokenLine(tok)).toEqual({ name: '',token: tok })
		expect(L.parseTokenLine('hello')).toBe(null)
	})

	test('overdrive sends light work to the last of many accounts',async () => {
		const u = { a: usage({}),b: usage({}),c: usage({}) }
		expect(L.pickAccount(S({ overdrive: true,order: ['a','b','c'] }),['a','b','c'],u,NOW,{ kind: 'light',current: null })).toBe('c')
		expect(L.pickAccount(S({ order: ['a','b','c'] }),['a','b','c'],{ ...u,a: usage({ '5h': [99,NOW + H] }) },NOW,{ kind: 'heavy',current: null })).toBe('b')
	})
})

describe('organizations by API key',() => {
	const KEY = 'sk-ant-api03-' + 'k'.repeat(40)
	const OAT = 'sk-ant-oat01-' + 'o'.repeat(40)

	test('a signed-in session moved to an org key sends x-api-key and no OAuth beta',async () => {
		const h = L.accountHeaders({ Authorization: '[redacted]','anthropic-beta': 'claude-code-20250219,oauth-2025-04-20','User-Agent': 'claude-cli/x' },KEY)
		expect(h).toEqual({ 'x-api-key': KEY,'anthropic-beta': 'claude-code-20250219','user-agent': 'claude-cli/x' })
		expect(L.accountHeaders({ authorization: 'x','anthropic-beta': 'oauth-2025-04-20' },KEY)['anthropic-beta']).toBe(undefined)
	})

	test('an API-key session moved to a Claude sign-in gets Bearer and the OAuth beta',async () => {
		const h = L.accountHeaders({ 'X-Api-Key': '[redacted]','anthropic-beta': 'claude-code-20250219' },OAT)
		expect(h).toEqual({ authorization: `Bearer ${OAT}`,'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20' })
		expect(L.accountHeaders({},OAT)['anthropic-beta']).toBe('oauth-2025-04-20')
	})

	test('per-minute limits become windows the switching reads',async () => {
		const p = L.parseRateHeaders({
			'anthropic-ratelimit-requests-limit': '50',
			'anthropic-ratelimit-requests-remaining': '10',
			'anthropic-ratelimit-requests-reset': '2026-12-01T10:00:30Z',
			'anthropic-ratelimit-input-tokens-limit': '40000',
			'anthropic-ratelimit-input-tokens-remaining': '40000',
			'anthropic-ratelimit-input-tokens-reset': '2026-12-01T10:00:05Z',
			'anthropic-ratelimit-output-tokens-limit': 'x',
		})
		expect(p.windows).toEqual({ rpm: { util: 80,resetAt: Date.UTC(2026,11,1,10,0,30) },itpm: { util: 0,resetAt: Date.UTC(2026,11,1,10,0,5) } })
		const u = L.applyReading(undefined,p,200,NOW)
		expect(L.isAvailable(u,75,NOW)).toBe(false)
		expect(L.isAvailable(u,75,Date.UTC(2026,11,1,10,0,31))).toBe(true)
		expect(L.sortWindows(['otpm','7d','rpm','itpm','5h'])).toEqual(['5h','7d','rpm','itpm','otpm'])
		expect(L.windowLabel('itpm')).toBe('ITPM')
	})
})

describe('formatting',() => {
	test('durations read short',async () => {
		expect(L.fmtDuration(30_000)).toBe('<1 min')
		expect(L.fmtDuration(14 * 60_000)).toBe('14 min')
		expect(L.fmtDuration(2 * H + 14 * 60_000)).toBe('2 h 14 min')
		expect(L.fmtDuration(50 * H)).toBe('2 d 2 h')
	})

	test('bars fill to the percent',async () => {
		expect(L.bar(50,10)).toEqual({ fill: '█████',rest: '░░░░░' })
		expect(L.bar(120,4)).toEqual({ fill: '████',rest: '' })
	})
})
