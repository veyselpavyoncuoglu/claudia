import type { ClientModule } from 'claude-code'

import { logoRows } from './pixel'

// The logo with a slanted glint sweeping across it now and then, in theme colors.
// Runs on the surface's own frame clock; still when motion is reduced or the window is away.

type LogoState = { pos: number }

const ROWS = logoRows('CLAUDIA')
const WIDTH = ROWS[0]!.length
const FRAME_MS = 45
const SLANT = 2
const REST = 90
const CYCLE = WIDTH + ROWS.length * SLANT + 16 + REST
const OFF = -1000

const tone = (d: number) => (d <= 1 ? 'text' : d <= 3 ? 'warning' : 'claude')

/** One row as runs of one color each. */
function runs(row: string,y: number,pos: number): { text: string; color: string }[] {
	const out: { text: string; color: string }[] = []
	for (let x = 0; x < row.length; x++) {
		const color = row[x] === ' ' ? 'claude' : tone(Math.abs(x - (pos - y * SLANT)))
		const last = out[out.length - 1]
		if (last && last.color === color) last.text += row[x]
		else out.push({ text: row[x]!,color })
	}
	return out
}

const Logo: ClientModule<Record<string,string>,LogoState> = (props,surface) => {
	const { Box,Text } = surface.elements
	if (surface.state === undefined) {
		let frame = 0
		surface.every(FRAME_MS,() => {
			if (!surface.isWindowFocused || surface.isMotionReduced) return
			frame = (frame + 1) % CYCLE
			const pos = frame - 8
			const shown = pos <= WIDTH + ROWS.length * SLANT + 8
			const cur = surface.state?.pos ?? OFF
			// at rest nothing moves, so nothing is drawn again
			if (!shown && cur === OFF) return
			surface.setState({ pos: shown ? pos : OFF })
		})
		surface.setState({ pos: OFF })
	}
	const pos = surface.state?.pos ?? OFF
	return (
		<Box flexDirection="column">
			{ROWS.map((row,y) => (
				<Text>
					{runs(row,y,pos).map(r => (
						<Text color={r.color}>{r.text}</Text>
					))}
				</Text>
			))}
		</Box>
	)
}

export default Logo
