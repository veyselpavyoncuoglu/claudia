import { describe,expect,test } from 'claude-code/testing'

import * as P from '../hooks/providers'

const prov = (over: Record<string,unknown>) => P.normProv({ id: 'x',url: 'https://relay.example.com/v1',key: 'k',...over })!
const ctx: P.Ctx = { ua: 'claude-cli/2.1.341 (external, cli)',sid: 'sess-1' }
const sse = (events: unknown[]) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n'
const LONG = `mcp__claude_ai_Google_Drive__${'very_long_tool_name_'.repeat(3)}end`

const REQ = {
	model: 'claude-opus-5-5',
	max_tokens: 32000,
	stream: true,
	system: [{ type: 'text',text: 'x-anthropic-billing-header: cc_version=1' },{ type: 'text',text: 'You are Claude Code.' },{ type: 'text',text: 'Be brief.' }],
	tools: [
		{ name: 'Read',description: 'read a file',input_schema: { $schema: 'http://json-schema.org/draft-07/schema#',type: 'object',properties: { file_path: { type: 'string' } } } },
		{ name: LONG,description: 'long',input_schema: { type: 'object',properties: {} } },
		{ type: 'web_search_20260318',name: 'web_search' },
	],
	messages: [
		{ role: 'user',content: 'read a.txt' },
		{
			role: 'assistant',
			content: [
				{ type: 'thinking',thinking: '',signature: 'sig' },
				{ type: 'text',text: 'Reading.' },
				{ type: 'tool_use',id: 'toolu_1',name: 'Read',input: { file_path: 'a.txt' } },
			],
		},
		{
			role: 'user',
			content: [
				{ type: 'tool_result',tool_use_id: 'toolu_1',content: [{ type: 'text',text: 'hello' },{ type: 'image',source: { type: 'base64',media_type: 'image/png',data: 'AAA' } }] },
				{ type: 'text',text: 'and?' },
			],
		},
	],
}

describe('adding a provider',() => {
	test('a key alone picks its provider',async () => {
		const a = P.parseAdd('sk-ant-api03-abc',[])
		expect('prov' in a && a.prov.format).toBe('anthropic')
		expect('prov' in a && a.prov.auth).toBe('x-api-key')
		const o = P.parseAdd('sk-ant-oat01-abc',[])
		expect('prov' in o && o.prov.auth).toBe('bearer')
		const r = P.parseAdd('sk-or-v1-abc',['openrouter'])
		expect('prov' in r && r.prov.id).toBe('openrouter-2')
		expect('prov' in r && r.prov.url).toBe('https://openrouter.ai/api/v1')
	})

	test('a url sets the format, a bare sk- key needs one',async () => {
		const c = P.parseAdd('https://chatgpt.com/backend-api/codex tok',[])
		expect('prov' in c && [c.prov.format,c.prov.mimic]).toEqual(['responses','codex'])
		const m = P.parseAdd('https://api.deepseek.com/anthropic/v1/messages sk-1',[])
		expect('prov' in m && [m.prov.format,m.prov.url,m.prov.id]).toEqual(['anthropic','https://api.deepseek.com/anthropic','deepseek'])
		const g = P.parseAdd('https://generativelanguage.googleapis.com/v1beta/openai AIza1',[])
		expect('prov' in g && g.prov.format).toBe('openai')
		expect('error' in P.parseAdd('sk-1234',[])).toBe(true)
		expect('error' in P.parseAdd('sk-ant-admin01-x',[])).toBe(true)
	})

	test('urls follow the format',async () => {
		expect(P.callUrl(prov({ url: 'https://api.deepseek.com' }),'m',true)).toBe('https://api.deepseek.com/v1/chat/completions')
		expect(P.callUrl(prov({ format: 'anthropic',url: 'https://api.anthropic.com/v1' }),'m',true,'?beta=true')).toBe('https://api.anthropic.com/v1/messages?beta=true')
		expect(P.callUrl(prov({ format: 'gemini',url: 'https://generativelanguage.googleapis.com' }),'models/gemini-2.5-pro',true)).toBe(
			'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
		)
		expect(P.callUrl(prov({ endpoint: 'https://az.example.com/openai/deployments/{model}/chat/completions?api-version=1' }),'gpt 5',false)).toBe(
			'https://az.example.com/openai/deployments/gpt%205/chat/completions?api-version=1',
		)
		expect(P.modelsUrl(prov({ format: 'anthropic',url: 'https://api.anthropic.com' }))).toBe('https://api.anthropic.com/v1/models?limit=1000')
	})

	test('a broken file entry is dropped, not the rest',async () => {
		const c = P.normConf({ active: 'b',providers: [{ id: 'a',format: 'bogus' },null,{ id: 'b' },{ id: 'a' }] })
		expect(c.providers.map(p => [p.id,p.format])).toEqual([['a','openai'],['b','openai']])
		expect(c.active).toBe('b')
		expect(P.normConf({ active: 'zzz',providers: [] }).active).toBe(null)
	})
})

describe('headers',() => {
	test('an anthropic provider swaps the credential and drops the OAuth beta for a key',async () => {
		const orig = { Authorization: '[redacted]','anthropic-beta': 'claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14','user-agent': 'claude-cli/x','content-length': '10' }
		const h = P.anthHeaders(orig,prov({ format: 'anthropic',key: 'sk-ant-api03-k',headers: { 'x-app': null,'x-extra': 'y' } }),ctx)
		expect(h.authorization).toBe(undefined)
		expect(h['x-api-key']).toBe('sk-ant-api03-k')
		expect(h['anthropic-beta']).toBe('claude-code-20250219,interleaved-thinking-2025-05-14')
		expect(h['user-agent']).toBe('claude-cli/x')
		expect(h['content-length']).toBe(undefined)
		expect(h['x-extra']).toBe('y')
		const o = P.anthHeaders(orig,prov({ format: 'anthropic',auth: 'bearer',key: 'sk-ant-oat01-k' }),ctx)
		expect(o.authorization).toBe('Bearer sk-ant-oat01-k')
		expect(o['anthropic-beta']).toContain('oauth-2025-04-20')
	})

	test('profiles, user agent and the person\'s headers stack in that order',async () => {
		const h = P.ownHeaders(prov({ mimic: 'codex',userAgent: 'mine/1',headers: { originator: 'other' } }),ctx)
		expect(h['user-agent']).toBe('mine/1')
		expect(h.originator).toBe('other')
		expect(h['session-id']).toBe('sess-1')
		expect(h.authorization).toBe('Bearer k')
		expect(P.ownHeaders(prov({ mimic: 'claude-code' }),ctx)['user-agent']).toBe(ctx.ua)
	})

	test('max_tokens is capped only above the cap',async () => {
		expect(P.toProvider(REQ,prov({ maxTokens: 8192 }),'m',ctx).max_tokens).toBe(8192)
		expect(P.toProvider({ ...REQ,max_tokens: 100 },prov({ maxTokens: 8192 }),'m',ctx).max_tokens).toBe(100)
		expect(P.toProvider(REQ,prov({ format: 'gemini',maxTokens: 4000 }),'m',ctx).generationConfig).toEqual({ maxOutputTokens: 4000 })
		expect(P.normProv({ id: 'a',maxTokens: -3 })!.maxTokens).toBe(0)
	})

	test('haiku goes to the small model, a map entry wins',async () => {
		const p = prov({ model: 'big',smallModel: 'small',modelMap: { sonnet: 'mid' } })
		expect(P.pickModel(p,'claude-haiku-5-5')).toBe('small')
		expect(P.pickModel(p,'claude-sonnet-5-5')).toBe('mid')
		expect(P.pickModel(p,'claude-opus-5-5')).toBe('big')
		expect(P.pickModel(prov({ format: 'anthropic' }),'claude-opus-5-5')).toBe('claude-opus-5-5')
	})
})

describe('requests',() => {
	test('chat completions: system, tool call, tool result and its image',async () => {
		const b = P.toProvider(REQ,prov({ body: { max_tokens: 8192,stream_options: null } }),'gpt-x',ctx)
		const msgs = b.messages as any[]
		expect(msgs[0]).toEqual({ role: 'system',content: 'You are Claude Code.\n\nBe brief.' })
		expect(msgs[1]).toEqual({ role: 'user',content: 'read a.txt' })
		expect(msgs[2].tool_calls[0]).toEqual({ id: 'toolu_1',type: 'function',function: { name: 'Read',arguments: '{"file_path":"a.txt"}' } })
		expect(msgs[2].content).toBe('Reading.')
		expect(msgs[3]).toEqual({ role: 'tool',tool_call_id: 'toolu_1',content: 'hello' })
		expect(msgs[4].content[0]).toEqual({ type: 'image_url',image_url: { url: 'data:image/png;base64,AAA' } })
		expect(msgs[4].content[1]).toEqual({ type: 'text',text: 'and?' })
		const tools = b.tools as any[]
		expect(tools.length).toBe(2)
		expect(tools[0].function.parameters.$schema).toBe(undefined)
		expect(tools[1].function.name.length).toBe(64)
		expect(b.max_tokens).toBe(8192)
		expect(b.stream_options).toBe(undefined)
	})

	test('responses as Codex sends them',async () => {
		const b = P.toProvider(REQ,prov({ format: 'responses',mimic: 'codex' }),'gpt-5-codex',ctx)
		const input = b.input as any[]
		expect(input[0]).toEqual({ type: 'message',role: 'developer',content: [{ type: 'input_text',text: 'You are Claude Code.\n\nBe brief.' }] })
		expect(b.instructions).toBe(undefined)
		expect(b.max_output_tokens).toBe(undefined)
		expect([b.store,b.stream,b.prompt_cache_key]).toEqual([false,true,'sess-1'])
		expect(b.include).toEqual(['reasoning.encrypted_content'])
		expect(input.find(i => i.type === 'function_call')).toEqual({ type: 'function_call',call_id: 'toolu_1',name: 'Read',arguments: '{"file_path":"a.txt"}' })
		expect(input.find(i => i.type === 'function_call_output')).toEqual({ type: 'function_call_output',call_id: 'toolu_1',output: 'hello' })
		const plain = P.toProvider(REQ,prov({ format: 'responses' }),'gpt-5',ctx)
		expect(plain.instructions).toBe('You are Claude Code.\n\nBe brief.')
		expect(plain.max_output_tokens).toBe(32000)
	})

	test('gemini: names for results, signatures on calls, roles merged',async () => {
		const b = P.toProvider(REQ,prov({ format: 'gemini' }),'gemini-2.5-pro',ctx)
		const c = b.contents as any[]
		expect(c.map(x => x.role)).toEqual(['user','model','user'])
		expect(c[1].parts[1]).toEqual({ functionCall: { name: 'Read',args: { file_path: 'a.txt' } },thoughtSignature: 'skip_thought_signature_validator' })
		expect(c[2].parts[0]).toEqual({ functionResponse: { name: 'Read',response: { result: 'hello' } } })
		expect(c[2].parts[1]).toEqual({ inlineData: { mimeType: 'image/png',data: 'AAA' } })
		expect((b.generationConfig as any).maxOutputTokens).toBe(32000)
		expect((b.tools as any)[0].functionDeclarations[0].parametersJsonSchema.$schema).toBe(undefined)
	})
})

describe('responses',() => {
	const names = P.nameMap(REQ)

	test('chat stream: text, a tool call in pieces, usage with cache',async () => {
		const short = P.shortName(LONG)
		const body = sse([
			{ id: 'c1',model: 'gpt-x',choices: [{ index: 0,delta: { role: 'assistant',content: 'Hi ' } }] },
			{ id: 'c1',choices: [{ index: 0,delta: { content: 'there' } }] },
			{ id: 'c1',choices: [{ index: 0,delta: { tool_calls: [{ index: 0,id: 'call_9',function: { name: short,arguments: '{"a"' } }] } }] },
			{ id: 'c1',choices: [{ index: 0,delta: { tool_calls: [{ index: 0,function: { arguments: ':1}' } }] },finish_reason: 'tool_calls' }] },
			{ id: 'c1',choices: [],usage: { prompt_tokens: 100,completion_tokens: 7,prompt_tokens_details: { cached_tokens: 40 } } },
		])
		const m = P.fromProvider(prov({}),body,'text/event-stream',names)
		expect(m.text).toBe('Hi there')
		expect(m.calls).toEqual([{ id: 'call_9',name: LONG,input: { a: 1 } }])
		expect(m.stop).toBe('tool_use')
		expect(m.usage).toEqual({ input: 60,output: 7,cached: 40 })
	})

	test('chat json and an error inside a 200',async () => {
		const m = P.fromProvider(prov({}),JSON.stringify({ choices: [{ message: { content: 'ok' },finish_reason: 'length' }] }),'application/json',names)
		expect([m.text,m.stop]).toEqual(['ok','max_tokens'])
		expect(() => P.fromProvider(prov({}),sse([{ error: { message: 'context too long' } }]),'text/event-stream',names)).toThrow('context too long')
	})

	test('responses stream with the items only in output_item.done',async () => {
		const body = sse([
			{ type: 'response.created',response: { id: 'r1' } },
			{ type: 'response.output_item.done',item: { type: 'reasoning',summary: [] } },
			{ type: 'response.output_item.done',item: { type: 'message',role: 'assistant',content: [{ type: 'output_text',text: 'Done.' }] } },
			{ type: 'response.output_item.done',item: { type: 'function_call',call_id: 'call_1',name: 'Read',arguments: '{"file_path":"b"}' } },
			{ type: 'response.completed',response: { id: 'r1',model: 'gpt-5-codex',output: [],usage: { input_tokens: 50,output_tokens: 5,input_tokens_details: { cached_tokens: 10 } } } },
		])
		const m = P.fromProvider(prov({ format: 'responses' }),body,'text/event-stream',names)
		expect([m.text,m.stop,m.model]).toEqual(['Done.','tool_use','gpt-5-codex'])
		expect(m.calls).toEqual([{ id: 'call_1',name: 'Read',input: { file_path: 'b' } }])
		expect(m.usage).toEqual({ input: 40,output: 5,cached: 10 })
		expect(() => P.fromProvider(prov({ format: 'responses' }),sse([{ type: 'response.failed',response: { error: { message: 'quota' } } }]),'text/event-stream',names)).toThrow('quota')
	})

	test('gemini stream, thoughts skipped',async () => {
		const body = sse([
			{ candidates: [{ content: { role: 'model',parts: [{ text: 'plan',thought: true },{ text: 'An' }] } }] },
			{ candidates: [{ content: { role: 'model',parts: [{ text: 'swer' },{ functionCall: { name: 'Read',args: { file_path: 'c' } } }] },finishReason: 'STOP' }],usageMetadata: { promptTokenCount: 20,candidatesTokenCount: 3,thoughtsTokenCount: 2 } },
		])
		const m = P.fromProvider(prov({ format: 'gemini' }),body,'text/event-stream',names)
		expect(m.text).toBe('Answer')
		expect(m.calls[0]!.name).toBe('Read')
		expect(m.calls[0]!.id).toMatch(/^call_0_/)
		expect([m.stop,m.usage.output]).toEqual(['tool_use',5])
	})

	test('the engine gets a well formed Messages stream',async () => {
		const m: P.Msg = { id: 'c1',model: 'gpt-x',text: 'Hi',calls: [{ id: 'call_1',name: 'Read',input: { file_path: 'a' } }],stop: 'tool_use',usage: { input: 9,output: 3,cached: 1 } }
		const events = P.toSse(m,'claude-opus-5-5')
			.trim()
			.split('\n\n')
			.map(ev => {
				const [head,data] = ev.split('\n')
				const j = JSON.parse(data!.slice(6))
				expect(head).toBe(`event: ${j.type}`)
				return j
			})
		expect(events.map(e => e.type)).toEqual([
			'message_start',
			'content_block_start',
			'content_block_delta',
			'content_block_stop',
			'content_block_start',
			'content_block_delta',
			'content_block_stop',
			'message_delta',
			'message_stop',
		])
		expect(events[0].message.usage).toEqual({ input_tokens: 9,output_tokens: 0,cache_read_input_tokens: 1,cache_creation_input_tokens: 0 })
		expect(JSON.parse(events[5].delta.partial_json)).toEqual({ file_path: 'a' })
		expect(events[7].delta.stop_reason).toBe('tool_use')
		expect(JSON.parse(P.toJson(m,'x')).content).toEqual([{ type: 'text',text: 'Hi' },{ type: 'tool_use',id: 'call_1',name: 'Read',input: { file_path: 'a' } }])
	})

	test('errors read as the Messages API, a refused key never as 401',async () => {
		expect(P.errAnswer(401,'no').status).toBe(400)
		expect(JSON.parse(P.errAnswer(401,'no').text).error.type).toBe('authentication_error')
		expect(P.errAnswer(429,'slow').status).toBe(429)
		expect(P.errAnswer(503,'down').status).toBe(503)
		expect(P.errAnswer(422,'bad').status).toBe(400)
		expect(P.errMessage('{"error":{"message":"bad model"}}')).toBe('bad model')
		expect(P.errMessage('<html>oops</html>')).toBe('<html>oops</html>')
	})
})

describe('models and balance',() => {
	test('model lists in every shape',async () => {
		expect(P.parseModels(JSON.stringify({ data: [{ id: 'b' },{ id: 'a' },{ id: 'a' }] }))).toEqual(['a','b'])
		expect(
			P.parseModels(
				JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro',supportedGenerationMethods: ['generateContent'] },{ name: 'models/embedding-001',supportedGenerationMethods: ['embedContent'] }] }),
			),
		).toEqual(['gemini-2.5-pro'])
		expect(P.parseModels(JSON.stringify({ models: [{ name: 'llama3:8b' }] }))).toEqual(['llama3:8b'])
		expect(P.parseModels('not json')).toEqual([])
	})

	test('where the balance comes from',async () => {
		const now = new Date(Date.UTC(2026,11,10))
		expect(P.balanceSpec(prov({ format: 'anthropic',url: 'https://api.anthropic.com' }),now).kind).toBe('none')
		const or = P.balanceSpec(prov({ url: 'https://openrouter.ai/api/v1' }),now)
		expect(or.kind === 'one' && or.read({ data: { total_credits: 10,total_usage: 2.5 } })).toBe('$7.50')
		const ds = P.balanceSpec(prov({ url: 'https://api.deepseek.com' }),now)
		expect(ds.kind === 'one' && ds.read({ balance_infos: [{ currency: 'CNY',total_balance: '12.5' }] })).toBe('12.50 CNY')
		const relay = P.balanceSpec(prov({ url: 'https://relay.example.com/v1' }),now)
		expect(relay.kind === 'oneapi' && relay.usage).toBe('https://relay.example.com/dashboard/billing/usage?start_date=2023-01-01&end_date=2026-12-11')
		expect(P.oneApiBalance({ hard_limit_usd: 20 },{ total_usage: 550 })).toBe('$14.50')
		const own = P.balanceSpec(prov({ balanceUrl: 'https://x/b',balancePath: 'data.0.left' }),now)
		expect(own.kind === 'one' && own.read({ data: [{ left: 3 }] })).toBe('$3.00')
	})
})

describe('the catalog',() => {
	test('every entry becomes a working provider with a request URL',async () => {
		const ids = P.CATALOG.map(c => c.id)
		expect(new Set(ids).size).toBe(ids.length)
		for (const c of P.CATALOG) {
			const p = P.fromCatalog(c.id,[])!
			expect([p.id,p.format,p.url]).toEqual([c.id,c.format,c.url])
			expect(() => new URL(P.requestUrl(p).replace('{model}','m'))).not.toThrow()
		}
		expect(P.fromCatalog('openrouter',['openrouter'])!.id).toBe('openrouter-2')
		expect(P.requestUrl(P.fromCatalog('perplexity',[])!)).toBe('https://api.perplexity.ai/chat/completions')
		expect(P.requestUrl({ ...P.fromCatalog('gemini',[])!,model: 'gemini-2.5-pro' })).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse')
		expect(P.requestUrl(P.fromCatalog('deepseek-anthropic',[])!)).toBe('https://api.deepseek.com/anthropic/v1/messages')
		expect(P.fromCatalog('nope',[])).toBe(null)
	})
})
