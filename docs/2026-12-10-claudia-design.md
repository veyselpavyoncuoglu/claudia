# Claudia: design

Claudia is a personal version of KAIT with the same account features, plus providers, a live system prompt and lazy mode. English by default; the UI uses the person's Claude Code theme keys instead of its own colors.

## Accounts (from KAIT)
- Ultra and Pro `claude setup-token` tokens in `~/.claudia/`. Every engine `POST /v1/messages` goes through the `http.fetch` hook, which sets the `Authorization` of the free account. Usage comes from the `anthropic-ratelimit-unified-*` headers and is shared across sessions through `$.store`.
- 429: resent on the other account in the same hook. 401: the token is marked bad and the request moves on.
- Both full: `turn.step` ends the step with a short note and `$.prompt.submit("continue")` runs after the first reset.
- Overdrive: the `claudia:light` subagent carries a marker in its system prompt; those requests go to Pro.

## Providers
- `~/.claudia/providers.json`, read on each request. The active provider takes every engine model request.
- `anthropic` format: the engine's own request with a new URL, credential and model (`next({ ...e, url, init })`), so the body streams live. The OAuth beta is dropped unless the key is a subscription token.
- `openai`, `responses`, `gemini`: the plugin sends its own request with `$.http.fetch`, reads the provider's JSON or event stream into one message and answers the engine with a Messages API body (event stream when the engine asked for one). A hook can't stream its own answer, so these replies appear whole.
- A failure never falls back to Anthropic: the `.catch` answers an error while a provider is active.
- Mimic profiles are header and body presets, under the person's own User-Agent, headers and body fields (`null` removes).
- Balance: known endpoints per host, one-api routes for other relays, or the person's own URL and path. Anthropic, OpenAI and Google API keys have no balance endpoint.

## System prompt
- `prompt.compose` fires on every render. The export holds the engine's sections with id and scope markers, and the exported texts are kept in `$.store`.
- A section whose text differs from the export is replaced, one deleted from the file is dropped, one the export never saw stays live, new ids are added as `session` sections. No markers: the file is the whole prompt.

## Lazy mode
- Adapted from an MIT-licensed rule set (notice in `claudia/THIRD_PARTY_NOTICES.md`). The level's rules ride as the `claudia:lazy` section, are prefixed to every subagent task (`agent.spawn`), and a `git grep` codebase map is added to the first message's context.

## Risks
- Switching between accounts is not a documented Anthropic use. The user accepted the risk.
- A provider sees the whole conversation, keys sit in plain text in `~/.claudia/providers.json`.
- Mimic profiles copy other clients' headers as of Dec 2026; they go stale as those clients change.
