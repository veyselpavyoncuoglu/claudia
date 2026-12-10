import { describe,expect,test } from 'claude-code/testing'

import * as O from '../hooks/oauth'
import * as U from '../hooks/ui'

const text = (segs: U.Seg[]) => segs.map(s => s.text).join('')

describe('drawing',() => {
	test('a meter fills in eighths and keeps its width',async () => {
		expect(text(U.meter(50,10))).toBe('█████─────')
		expect(text(U.meter(53,10))).toBe('█████▎────')
		expect(text(U.meter(0,10))).toBe('──────────')
		expect(text(U.meter(140,10))).toBe('██████████')
		for (const p of [0,1,33,66.6,99,100]) expect([...text(U.meter(p,17,95))].length).toBe(17)
	})

	test('the threshold mark sits on the track, the fill covers it once passed',async () => {
		expect(U.meter(20,10,80)).toEqual([
			{ text: '██',tone: 'fill' },
			{ text: '─────',tone: 'track' },
			{ text: '┊',tone: 'mark' },
			{ text: '──',tone: 'track' },
		])
		expect(U.meter(90,10,80).some(s => s.tone === 'mark')).toBe(false)
	})

	test('levels, sizes and ages read short',async () => {
		expect([U.level(10,95),U.level(80,95),U.level(95,95)]).toEqual(['ok','warn','err'])
		expect([U.fmtTokens(950),U.fmtTokens(45_300),U.fmtTokens(1_250_000)]).toEqual(['950','45k','1.3M'])
		expect(U.fmtChars(1234)).toBe('1.2k')
		expect(U.ago(10_000,22_000,() => 'x')).toBe('12s ago')
		expect(U.ago(0,5000,() => 'x')).toBe('')
		expect(U.ago(1,7_200_000,() => '09:00')).toBe('09:00')
		expect(U.cut('openrouter-extra',8)).toBe('openrou…')
	})

	test('the arrows walk rows and columns, the tabs wrap and are entered on the open one',async () => {
		const rows = [['tab-a','tab-b','tab-c'],['mode','mode-x','mode-y'],['ren-w','rm-w'],['fire']]
		expect(U.navStep(rows,'mode','right','tab-b')).toBe('mode-x')
		expect(U.navStep(rows,'mode-y','right','tab-b')).toBe(null)
		expect(U.navStep(rows,'mode','left','tab-b')).toBe(null)
		expect(U.navStep(rows,'tab-c','right','tab-c')).toBe('tab-a')
		expect(U.navStep(rows,'tab-a','left','tab-a')).toBe('tab-c')
		expect(U.navStep(rows,'mode-y','down','tab-b')).toBe('rm-w')
		expect(U.navStep(rows,'rm-w','down','tab-b')).toBe('fire')
		expect(U.navStep(rows,'mode-x','up','tab-b')).toBe('tab-b')
		expect(U.navStep(rows,'tab-b','up','tab-b')).toBe(null)
		expect(U.navStep(rows,'fire','down','tab-b')).toBe(null)
		expect(U.navStep(rows,'gone','down','tab-b')).toBe(null)
	})
})

describe('browser sign-in',() => {
	test('the PKCE challenge matches RFC 7636',async () => {
		expect(await O.challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
		expect(O.randomUrlSafe()).toMatch(/^[A-Za-z0-9_-]{43}$/)
	})

	test('a pasted code, or the whole callback address',async () => {
		expect(O.parseCode(' abc#xyz ')).toEqual({ code: 'abc',state: 'xyz' })
		expect(O.parseCode('abc')).toEqual({ code: 'abc',state: '' })
		expect(O.parseCode('https://platform.claude.com/oauth/code/callback?code=c1&state=s1')).toEqual({ code: 'c1',state: 's1' })
		expect(O.parseCode('')).toBe(null)
		expect(O.readToken('{"access_token":"sk-ant-oat01-z","account":{"email_address":"a@b.c"}}')).toEqual({ token: 'sk-ant-oat01-z',email: 'a@b.c' })
		expect(O.readToken('{"error":"invalid_grant"}')).toBe(null)
	})
})
