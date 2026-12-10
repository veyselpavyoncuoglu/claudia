import type { ClientModule,ClientSurface } from 'claude-code'

// Stylized fire in the person's theme colors: square embers rise from the bottom
// edge, cool from the accent to the dim colors, and fade. Runs on the surface's own frame clock.

type Ember = { x: number; y: number; vx: number; vy: number; age: number; life: number; seed: number }

type FireState = { embers: Ember[]; tick: number; carry: number; stop: () => void }

type Mode = 'full' | 'strip' | 'band'

type FireProps = { mode?: Mode }

// theme keys, so the fire follows Claude Code's theme
const HOT = ['claude','warning']
const MID = ['claude']
const COOL = ['inactive','subtle']
const G_HOT = ['█','▓','■','◆']
const G_MID = ['▓','▒','■','▪','◆']
const G_COOL = ['▒','░','▪','·']

const FRAME_MS = 80

const modeOf = new WeakMap<object,Mode>()

const pick = <T,>(list: readonly T[],n: number): T => list[Math.abs(Math.floor(n)) % list.length]!

function spawn(cols: number,rows: number,mode: Mode): Ember {
	const strip = mode !== 'full'
	const vy = strip ? 0.08 + Math.random() * 0.12 : 0.22 + Math.random() * 0.5
	const reach = strip ? rows * (0.6 + Math.random() * 0.6) : rows * (0.25 + Math.random() * 0.65)
	return {
		x: Math.random() * cols,
		y: rows - 1 + Math.random() * 0.9,
		vx: (Math.random() - 0.5) * (strip ? 0.5 : 0.25),
		vy,
		age: 0,
		life: Math.max(4,Math.round(reach / vy)),
		seed: Math.random() * 1000,
	}
}

function step(state: FireState,cols: number,rows: number,mode: Mode): FireState {
	const tick = state.tick + 1
	const next: Ember[] = []
	for (const em of state.embers) {
		const age = em.age + 1
		const y = em.y - em.vy
		const x = em.x + em.vx + Math.sin((tick + em.seed) * 0.35) * 0.18
		if (age > em.life || y < 0 || x < 0 || x >= cols) continue
		next.push({ ...em,x,y,age })
	}
	const cap = mode === 'strip' ? Math.max(6,Math.floor(cols / 3)) : mode === 'band' ? Math.max(10,Math.floor(cols / 1.6)) : Math.min(320,Math.floor((cols * rows) / 14))
	const rate = mode === 'strip' ? cols / 60 : mode === 'band' ? cols / 26 : cols / 22
	let carry = state.carry + rate
	while (carry >= 1 && next.length < cap) {
		next.push(spawn(cols,rows,mode))
		carry -= 1
	}
	if (carry >= 1) carry = 0
	return { embers: next,tick,carry,stop: state.stop }
}

const Fire: ClientModule<FireProps,FireState> = (props,surface: ClientSurface<FireState>) => {
	const { Box,Text } = surface.elements
	const mode: Mode = props?.mode === 'strip' || props?.mode === 'band' ? props.mode : 'full'
	modeOf.set(surface,mode)

	if (surface.state === undefined) {
		const stop = surface.every(FRAME_MS,() => {
			const cur = surface.state
			if (!cur || !surface.isWindowFocused || surface.columns <= 0 || surface.rows <= 0) return
			surface.setState(step(cur,surface.columns,surface.rows,modeOf.get(surface) ?? 'full'))
		})
		surface.setState({ embers: [],tick: 0,carry: 0,stop })
		return <Box />
	}

	const cols = surface.columns
	const rows = surface.rows
	if (cols <= 0 || rows <= 0) return <Box />

	if (surface.isMotionReduced) {
		// A still bed of embers along the bottom edge.
		const line = Array.from({ length: cols },(_,i) => (i % 5 === 0 ? '▴' : i % 3 === 0 ? '·' : ' ')).join('')
		return (
			<Box width={cols} height={rows}>
				<Box position="absolute" top={rows - 1} left={0}>
					<Text color={MID[0]}>{line}</Text>
				</Box>
			</Box>
		)
	}

	const cells = surface.state.embers.map(em => {
		const t = em.age / em.life
		const color = t < 0.22 ? pick(HOT,em.seed) : t < 0.6 ? pick(MID,em.seed) : pick(COOL,em.seed)
		const glyph = t < 0.22 ? pick(G_HOT,em.seed + em.age / 3) : t < 0.6 ? pick(G_MID,em.seed) : pick(G_COOL,em.seed + em.age / 4)
		return (
			<Box position="absolute" top={Math.min(rows - 1,Math.max(0,Math.round(em.y)))} left={Math.min(cols - 1,Math.max(0,Math.round(em.x)))}>
				<Text color={color}>{glyph}</Text>
			</Box>
		)
	})

	return (
		<Box width={cols} height={rows}>
			{cells}
		</Box>
	)
}

export default Fire
