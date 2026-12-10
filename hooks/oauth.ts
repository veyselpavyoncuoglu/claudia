// Connecting a Claude account in the browser: the same OAuth flow `claude setup-token` runs,
// with the code pasted back by hand. Values as Claude Code 2.1.341 ships them.

export const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e'
export const AUTHORIZE_URL = 'https://claude.com/cai/oauth/authorize'
export const TOKEN_URL = 'https://platform.claude.com/v1/oauth/token'
export const REDIRECT_URI = 'https://platform.claude.com/oauth/code/callback'
export const SCOPE = 'user:inference'
/** a year, as setup-token asks */
export const EXPIRES_IN = 31_536_000

export type Pending = { verifier: string; state: string; url: string; startedAt: number }

const b64url = (bytes: Uint8Array) => {
	let bin = ''
	for (const b of bytes) bin += String.fromCharCode(b)
	return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}

export const randomUrlSafe = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)))

export async function challengeOf(verifier: string): Promise<string> {
	return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
}

export function authorizeUrl(challenge: string,state: string): string {
	const q = new URLSearchParams({
		code: 'true',
		client_id: CLIENT_ID,
		response_type: 'code',
		redirect_uri: REDIRECT_URI,
		scope: SCOPE,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state,
	})
	return `${AUTHORIZE_URL}?${q.toString()}`
}

export async function start(now: number): Promise<Pending> {
	const verifier = randomUrlSafe()
	const state = randomUrlSafe()
	return { verifier,state,url: authorizeUrl(await challengeOf(verifier),state),startedAt: now }
}

/** What the callback page shows ("code#state"), or the whole callback address, into its parts. */
export function parseCode(text: string): { code: string; state: string } | null {
	const t = text.trim()
	if (!t) return null
	if (/^https?:\/\//i.test(t)) {
		try {
			const u = new URL(t)
			const code = u.searchParams.get('code') ?? ''
			return code ? { code,state: u.searchParams.get('state') ?? '' } : null
		} catch {
			return null
		}
	}
	const [code = '',state = ''] = t.split('#')
	return code ? { code,state } : null
}

export function tokenBody(p: Pending,code: string,state: string): string {
	return JSON.stringify({
		grant_type: 'authorization_code',
		code,
		redirect_uri: REDIRECT_URI,
		client_id: CLIENT_ID,
		code_verifier: p.verifier,
		state,
		expires_in: EXPIRES_IN,
	})
}

/** The token and, when the answer names one, the account's email. */
export function readToken(text: string): { token: string; email: string } | null {
	try {
		const j = JSON.parse(text) as { access_token?: unknown; account?: { email_address?: unknown } }
		if (typeof j.access_token !== 'string' || !j.access_token) return null
		return { token: j.access_token,email: typeof j.account?.email_address === 'string' ? j.account.email_address : '' }
	} catch {
		return null
	}
}
