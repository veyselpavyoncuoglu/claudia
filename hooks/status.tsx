import type { EngineInterface,RenderChildren } from 'claude-code'

import type { ClaudiaView } from '../types'
import * as L from './logic'
import type { MenuActions } from './menu'
import { C } from './palette'
import { LEVELS } from './prompt'
import { fmtTokens,level,meter } from './ui'

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

/** One Claudia row above whatever the status line already draws. */
export function renderStatusLine($: EngineInterface,e: RenderEvent,view: ClaudiaView,rest: RenderChildren) {
	const { Box,Text } = $.ui.resolve(e)
	const now = Date.now()
	const s = view.settings
	const parts: RenderChildren[] = []
	const using = view.providers.find(p => p.id === view.activeProv)
	const divider = <Text color={C.line}>{'  │  '}</Text>

	parts.push(
		<Text color={C.accent} bold>
			{view.pausedUntil > now && !using ? '⏸ Claudia' : s.overdrive && !using ? '▲▲ Claudia' : '▲ Claudia'}
		</Text>,
	)

	if (using) {
		parts.push(divider)
		parts.push(
			<Text color={C.text}>
				● {using.id}
				<Text color={C.dim}>
					{using.model ? ` · ${using.model}` : ''}
					{using.balance && /\d/.test(using.balance) ? ` · ${using.balance}` : ''}
				</Text>
			</Text>,
		)
	} else {
		if (s.mode === 'off') parts.push(<Text color={C.dim}> watching</Text>)
		if (view.pausedUntil > now) {
			parts.push(divider)
			parts.push(
				<Text color={C.warn}>
					full → {L.fmtClock(view.pausedUntil,now)} ({L.fmtDuration(view.pausedUntil - now)})
				</Text>,
			)
		}
		const first = view.accounts[0]?.id
		const shown = view.accounts.filter(a => a.id === (view.active ?? first) || (s.overdrive && a.id === view.light))
		for (const a of shown) {
			const isActive = a.id === (view.active ?? first)
			const isLight = !isActive
			const main = a.windows[0]
			const tone = a.state === 'bad-token' ? C.err : main ? ({ ok: C.ok,warn: C.warn,err: C.err })[level(main.util,s.threshold)] : C.dim
			parts.push(divider)
			parts.push(
				<Text>
					<Text color={isActive ? C.text : C.dim} bold={isActive}>
						{isActive ? '●' : isLight ? '◆' : '○'} {a.label}
					</Text>
					{main ? (
						<Text>
							{' '}
							{meter(main.util,8,s.threshold).map(x => (
								<Text color={x.tone === 'fill' ? tone : x.tone === 'mark' ? C.warn : C.line}>{x.text}</Text>
							))}
							<Text color={tone}> {Math.round(main.util)}%</Text>
							<Text color={C.dim}>{a.windows.slice(1).map(w => ` · ${L.windowLabel(w.name)} ${Math.round(w.util)}%`).join('')}</Text>
						</Text>
					) : (
						<Text color={C.dim}> —</Text>
					)}
					{a.state === 'bad-token' ? <Text color={C.err}> bad token</Text> : null}
				</Text>,
			)
		}
		const more = view.accounts.length - shown.length
		if (more > 0) parts.push(<Text color={C.dim}>{`  +${more} more`}</Text>)
		if (s.overdrive) parts.push(<Text color={C.accent} bold>{'  OVERDRIVE'}</Text>)
	}

	if (s.lazy !== 'off' || s.promptEdit) {
		parts.push(divider)
		parts.push(
			<Text color={C.dim}>
				{s.lazy !== 'off' ? `lazy ${s.lazy}` : ''}
				{s.lazy !== 'off' && s.promptEdit ? ' · ' : ''}
				{s.promptEdit ? 'edited prompt' : ''}
			</Text>,
		)
	}

	return (
		<Box flexDirection="column">
			<Box flexDirection="row">{parts}</Box>
			{rest}
		</Box>
	)
}

/** The row above the prompt: lazy mode's level, the session's figures, the skills and the panel. */
export function renderBand($: EngineInterface,e: RenderEvent,view: ClaudiaView,act: MenuActions,cols: number) {
	const { Box,Text,Button } = $.ui.resolve(e)
	const s = view.settings
	const st = view.stats
	const using = view.providers.find(p => p.id === view.activeProv)
	// a graphical surface draws Buttons wider than their cells: a width in cells would wrap there
	const width = e.surface === 'terminal' ? cols : undefined
	const divider = <Text color={C.line}>│</Text>
	return (
		<Box flexDirection="row" columnGap={1} width={width} alignItems="center">
			<Text color={C.accent} bold>
				▲ Claudia
			</Text>
			{divider}
			<Box flexDirection="row">
				{LEVELS.map(lv => (
					// a card: focused or pointed at, it gets a bar beside it rather than inverted to black
					<Button key={`band-${lv}`} label={lv} plain onPress={() => act.setLazy(lv)}>
						<Box>
							<Text {...(lv === s.lazy ? { backgroundColor: lv === 'off' ? C.dim : C.accent,color: C.inverse,bold: true } : { color: C.dim })}>{` ${lv} `}</Text>
						</Box>
					</Button>
				))}
			</Box>
			{divider}
			<Text color={C.ok}>${st.cost.toFixed(2)}</Text>
			<Text color={C.dim}>
				{fmtTokens(st.context)} ctx · {st.turns} {st.turns === 1 ? 'turn' : 'turns'} · {L.fmtDuration(st.busyMs)}
			</Text>
			{using ? divider : null}
			{using ? <Text color={C.accent}>● {using.id}</Text> : null}
			<Box flexGrow={1} />
			<Button key="band-review" plain onPress={() => act.runSkill('review')}>
				<Text color={C.text}>Review</Text>
			</Button>
			<Button key="band-audit" plain onPress={() => act.runSkill('audit')}>
				<Text color={C.text}>Audit</Text>
			</Button>
			<Button key="band-menu" plain onPress={() => act.openMenu('lazy')}>
				<Text color={C.accent}>⚙ Claudia</Text>
			</Button>
		</Box>
	)
}
