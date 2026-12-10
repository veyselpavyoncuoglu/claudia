// System prompt editing and lazy mode. Pure, no $.

export type Sec = { id: string; text: string; scope: 'shared' | 'session' }

const MARK = /^<!-- claudia:section id=(\S+) scope=(shared|session) -->[ \t]*$/gm

export const HEAD = `<!-- Claudia: Claude Code's actual system prompt. A save takes effect on the next request, no restart.
- Change a section: that section goes with your text on every request. Sections you leave alone stay live (date, git status...).
- Delete a section (with its marker line): it is not sent at all.
- Add a section: give it its own marker line, scope=session.
- Remove every marker and the whole file becomes the system prompt on its own.
- Export it again from the /claudia menu (System prompt page), or delete this file. -->
`

const norm = (s: string) => s.replace(/\r\n/g,'\n').replace(/\s+$/,'')

export function exportPrompt(secs: readonly Sec[]): string {
	return `${HEAD}\n${secs.map(s => `<!-- claudia:section id=${s.id} scope=${s.scope} -->\n${s.text}`).join('\n\n')}\n`
}

/** The file's sections, or one bare text when it has no markers. */
export function parsePrompt(raw: string): { secs: Sec[] } | { whole: string } {
	const text = raw.replace(/^﻿/,'').replace(/\r\n/g,'\n')
	const marks = [...text.matchAll(MARK)]
	if (!marks.length) return { whole: norm(text.startsWith('<!-- Claudia:') ? text.slice(text.indexOf('-->') + 3) : text).replace(/^\s+/,'') }
	const secs = marks.map((m,i) => {
		const from = m.index! + m[0].length
		const to = i + 1 < marks.length ? marks[i + 1]!.index! : text.length
		return { id: m[1]!,scope: m[2] as Sec['scope'],text: norm(text.slice(from,to).replace(/^\n/,'')) }
	})
	return { secs }
}

/**
 * The sections to send: an engine section the person changed takes their text, one they
 * deleted is dropped, one they never saw (it came later, or only sometimes) stays as is.
 */
export function applyPrompt(engine: readonly Sec[],file: ReturnType<typeof parsePrompt>,orig: Record<string,string>): Sec[] {
	if ('whole' in file) return file.whole ? [{ id: 'claudia:custom',text: file.whole,scope: 'session' }] : [...engine]
	const mine = new Map(file.secs.map(s => [s.id,s]))
	const out: Sec[] = []
	for (const s of engine) {
		const f = mine.get(s.id)
		if (!f) {
			if (!(s.id in orig)) out.push(s)
			continue
		}
		out.push(f.text !== norm(orig[s.id] ?? '') ? { ...s,text: f.text } : s)
	}
	const known = new Set(engine.map(s => s.id))
	for (const f of file.secs) {
		if (known.has(f.id) || f.id in orig || !f.text) continue
		out.push({ id: f.id.includes(':') ? f.id : `claudia:${f.id}`,text: f.text,scope: 'session' })
	}
	return out
}

export const origOf = (secs: readonly Sec[]) => Object.fromEntries(secs.map(s => [s.id,norm(s.text)]))

/** How many sections the file changes, drops and adds. */
export function promptDiff(file: ReturnType<typeof parsePrompt>,orig: Record<string,string>): { changed: number; dropped: number; added: number; whole: boolean } {
	if ('whole' in file) return { changed: 0,dropped: 0,added: 0,whole: file.whole !== '' }
	const ids = new Set(file.secs.map(s => s.id))
	return {
		changed: file.secs.filter(s => s.id in orig && s.text !== orig[s.id]).length,
		dropped: Object.keys(orig).filter(id => !ids.has(id)).length,
		added: file.secs.filter(s => !(s.id in orig) && s.text).length,
		whole: false,
	}
}

// ---------- lazy mode ----------

export const LEVELS = ['off','lite','full','ultra'] as const
export type Level = (typeof LEVELS)[number]

/** The mode skill's body for one level: frontmatter gone, other levels' rows dropped. */
export function lazyText(skill: string,level: Level): string {
	const body = skill
		.replace(/\r\n/g,'\n')
		.replace(/^---[\s\S]*?---\s*/,'')
		.split('\n')
		.filter(line => {
			const row = /^\|\s*\*\*(.+?)\*\*\s*\|/.exec(line)
			const lv = row?.[1]?.trim().toLowerCase()
			return !lv || !(LEVELS as readonly string[]).includes(lv) || lv === level
		})
		.join('\n')
	return `CLAUDIA LAZY MODE ACTIVE — level: ${level}\n\n${body.trim()}`
}

/** "normal mode" typed alone turns the mode off, not a request that mentions it. */
export const isOffPhrase = (text: string) => /^(normal mode|normal mod|stop lazy)$/.test(text.trim().toLowerCase().replace(/[.!?\s]+$/,''))

// ---------- codebase map ----------

const SRC = /\.(py|js|jsx|mjs|cjs|ts|tsx|go|rs|rb|java|kt|php|swift|cs)$/
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|vendor|venv|\.venv|__pycache__|coverage|\.next|target|migrations|versions|fixtures|tests?|__tests__|spec)(\/|$)/
const SKIP_FILE = /(^|\/)(test_[^/]*|[^/]*(_test|\.test|\.spec|\.gen|\.min|\.d)\.[a-z]+)$/
const SAFE = /^[\w.@+$()[\]/-]+$/
const SHARED = /(util|helper|lib|common|shared|service|component|hook|core|model|schema|api)/i
const NAME = /^(?:type\s+)?(?:[\w$]+\s+as\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/

const PATS: Record<string,RegExp[]> = {
	py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)/,/^class\s+([A-Za-z]\w*)/],
	js: [/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,/^export\s*\{([^}]*)\}/],
	go: [/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/,/^type\s+([A-Z]\w*)/],
	rs: [/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/],
	rb: [/^\s*(?:def|class|module)\s+([A-Za-z][\w.]*)/],
	jvm: [/^\s*(?:public\s+)?(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+(\w+)/],
}
const LANG: Record<string,string> = { py: 'py',js: 'js',jsx: 'js',mjs: 'js',cjs: 'js',ts: 'js',tsx: 'js',go: 'go',rs: 'rs',rb: 'rb',java: 'jvm',kt: 'jvm',swift: 'jvm',cs: 'jvm',php: 'jvm' }

/** The patterns `git grep -E` runs, so only definition lines come back. */
export const GREP_PATS = [
	'^(async[[:space:]]+)?def[[:space:]]',
	'^class[[:space:]]',
	'^export[[:space:]{]',
	'^func[[:space:]]',
	'^type[[:space:]]+[A-Z]',
	'^pub[[:space:]]',
	'^[[:space:]]*(def|class|module)[[:space:]]',
	'^[[:space:]]*(public[[:space:]]+)?(static[[:space:]]+)?(final[[:space:]]+)?(class|interface|enum|record)[[:space:]]',
]

export const isMapped = (f: string) => SAFE.test(f) && SRC.test(f) && !SKIP_DIR.test(f) && !SKIP_FILE.test(f)

/** `git grep` lines ("path:line") into one line per folder, inside a character budget. */
export function buildMap(lines: readonly string[],budget = 2000): string {
	const perFile = new Map<string,string[]>()
	for (const l of lines) {
		const at = l.indexOf(':')
		if (at < 1) continue
		const f = l.slice(0,at)
		if (!isMapped(f)) continue
		const pats = PATS[LANG[f.slice(f.lastIndexOf('.') + 1)] ?? ''] ?? []
		const names = perFile.get(f) ?? []
		for (const re of pats) {
			const m = re.exec(l.slice(at + 1))
			if (!m) continue
			for (const n of m[1]!.split(',').map(s => NAME.exec(s.trim())?.[1]).filter((x): x is string => !!x)) {
				if (!n.startsWith('_') && !names.includes(n)) names.push(n)
			}
		}
		if (names.length) perFile.set(f,names)
	}
	const files = [...perFile.keys()].sort((a,b) => Number(SHARED.test(b)) - Number(SHARED.test(a)) || a.localeCompare(b))
	const dirs = new Map<string,string[][]>()
	for (const f of files) {
		const cut = f.lastIndexOf('/')
		const dir = cut < 0 ? '.' : f.slice(0,cut)
		dirs.set(dir,[...(dirs.get(dir) ?? []),perFile.get(f)!])
	}
	const out: string[] = []
	let used = 0
	let skipped = 0
	for (const [dir,lists] of dirs) {
		const names = [...new Set(lists.flatMap(n => n.slice(0,lists.length > 8 ? 1 : 3)))]
		const line = `${dir}/: ${names.slice(0,30).join(', ')}${names.length > 30 ? ', ...' : ''}`
		if (used + line.length > budget) {
			skipped++
			continue
		}
		out.push(line)
		used += line.length + 1
	}
	if (!out.length) return ''
	return `Codebase map (what already exists; reuse it, read a file only when you need its details):\n${out.join('\n')}${skipped ? `\n(${skipped} more folders not listed)` : ''}`
}
