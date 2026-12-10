// Theme keys, not colors: every surface paints them from the person's own Claude Code theme.
export const C = {
	accent: 'claude',
	text: 'text',
	dim: 'inactive',
	line: 'subtle',
	ok: 'success',
	warn: 'warning',
	err: 'error',
	inverse: 'inverseText',
	info: 'suggestion',
	blue: 'permission',
	teal: 'planMode',
	purple: 'autoAccept',
} as const

export const FORMAT_TONE: Record<string,string> = { anthropic: C.accent,openai: C.ok,responses: C.blue,gemini: C.info }
