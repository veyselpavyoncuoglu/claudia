// The logo as a pixel font drawn with half blocks, one Text row per two pixel rows.

const GLYPHS: Record<string,string[]> = {
	C: ['.XXX.','X...X','X....','X....','X....','X...X','.XXX.'],
	L: ['X....','X....','X....','X....','X....','X....','XXXXX'],
	A: ['.XXX.','X...X','X...X','XXXXX','X...X','X...X','X...X'],
	U: ['X...X','X...X','X...X','X...X','X...X','X...X','.XXX.'],
	D: ['XXXX.','X...X','X...X','X...X','X...X','X...X','XXXX.'],
	I: ['XXXXX','..X..','..X..','..X..','..X..','..X..','XXXXX'],
}

export function logoRows(text: string): string[] {
	const letters = [...text].map(ch => GLYPHS[ch] ?? GLYPHS.I!)
	const px = (y: number,x: number) => {
		const li = Math.floor(x / 6)
		const col = x % 6
		return col < 5 && letters[li]?.[y]?.[col] === 'X'
	}
	const width = letters.length * 6 - 1
	const rows: string[] = []
	for (let y = 0; y < 7; y += 2) {
		let line = ''
		for (let x = 0; x < width; x++) {
			const top = px(y,x)
			const bottom = y + 1 < 7 && px(y + 1,x)
			line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' '
		}
		rows.push(line)
	}
	return rows
}
