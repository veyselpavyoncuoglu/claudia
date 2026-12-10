// Drawing helpers that need no $: text runs the menu, band and status line paint.

/** A run of text in one color. */
export type Seg = { text: string; tone: 'fill' | 'track' | 'mark' }

const EIGHTHS = ['','▏','▎','▍','▌','▋','▊','▉']

/** A smooth meter: the fill in eighths of a cell, the track, and the threshold marked on the track. */
export function meter(pct: number,width: number,mark = -1): Seg[] {
	const w = Math.max(4,Math.floor(width))
	const eighths = Math.round((Math.min(100,Math.max(0,pct)) / 100) * w * 8)
	const full = Math.floor(eighths / 8)
	const rem = eighths % 8
	const used = full + (rem ? 1 : 0)
	const out: Seg[] = []
	if (used) out.push({ text: '█'.repeat(full) + (rem ? EIGHTHS[rem] : ''),tone: 'fill' })
	const at = mark >= 0 ? Math.min(w - 1,Math.max(0,Math.round((mark / 100) * w) - 1)) : -1
	if (at >= used) {
		if (at > used) out.push({ text: '─'.repeat(at - used),tone: 'track' })
		out.push({ text: '┊',tone: 'mark' })
		if (w - at - 1 > 0) out.push({ text: '─'.repeat(w - at - 1),tone: 'track' })
	} else if (w - used > 0) out.push({ text: '─'.repeat(w - used),tone: 'track' })
	return out
}

/** How full a level reads: fine, near the threshold, or past it. */
export const level = (pct: number,threshold: number): 'ok' | 'warn' | 'err' => (pct >= threshold ? 'err' : pct >= threshold * 0.75 ? 'warn' : 'ok')

export const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

export const fmtChars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

/** "12s ago", "4 min ago", or the clock for anything older than an hour. */
export function ago(at: number,now: number,clock: (ms: number,now: number) => string): string {
	if (at <= 0) return ''
	const s = Math.max(0,Math.round((now - at) / 1000))
	if (s < 60) return `${s}s ago`
	if (s < 3600) return `${Math.floor(s / 60)} min ago`
	return clock(at,now)
}

/** Text cut to `n` cells with an ellipsis. */
export const cut = (s: string,n: number) => (s.length <= n ? s : `${s.slice(0,Math.max(0,n - 1))}…`)

/**
 * Where an arrow takes the focus: left and right along its row, up and down to the
 * row above or below at the same column. The row holding `tab` wraps and is entered
 * on `tab`. Null when the key is not ours to take.
 */
export function navStep(rows: string[][],cur: string,key: string,tab: string): string | null {
	const r = rows.findIndex(x => x.includes(cur))
	if (r < 0) return null
	const row = rows[r]!
	const c = row.indexOf(cur)
	if (key === 'left' || key === 'right') {
		const d = key === 'left' ? -1 : 1
		if (row.includes(tab)) return row[(c + d + row.length) % row.length] ?? null
		return row[c + d] ?? null
	}
	const to = rows[r + (key === 'up' ? -1 : 1)]
	if (!to) return null
	return to.includes(tab) ? tab : (to[Math.min(c,to.length - 1)] ?? null)
}
