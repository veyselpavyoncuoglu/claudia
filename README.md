# Claudia

A Claude Code plugin that adds:

- **Claude account switching**: two subscriptions (Ultra + Pro) in one session, switched automatically at a usage threshold, with Overdrive running both at once.
- **Any model provider**: an Anthropic API key, or any other API, relay or local server, in the four wire formats AI SDKs speak (Anthropic Messages, OpenAI Chat Completions, OpenAI Responses / Codex, Google Gemini). Models are fetched for you, the balance is shown where the provider reports one, and requests can be made to look like another client (Codex CLI, Claude Code, the OpenAI SDK) with your own User-Agent and headers.
- **A live system prompt editor**: Claude Code's actual system prompt in a file you edit. A save applies to the next request, no restart.
- **Lazy mode**: rules that push the model to the smallest complete change, given to every subagent too, with review, audit and debt skills.

The menu and status line use your Claude Code theme's own colors, so Claudia matches whatever theme you use.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install claudia --marketplace veyselpavyoncuoglu/claudia
```

Answer `y` to add the marketplace, then pick a scope (user is the first one). From a shell:

```
claude plugin install claudia --marketplace veyselpavyoncuoglu/claudia
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `veyselpavyoncuoglu/claudia`, then Add plugin.

Updates: `/plugin marketplace update claudia`, then `/reload-plugins`.

## Commands

- `/claudia`: the panel, where every option lives, in five tabs: Accounts, Providers, System prompt, Lazy mode, General. Use the arrow keys or the mouse: Up and Down move between rows, Left and Right move along a row, and on the tab row they open the next tab as you go. Enter or a click acts, and Esc closes.
- `/claudia status`: everything as text.
- `/claudia login`: connect another Claude account in the browser.
- `/claudia provider <id>`: send every model request to that provider. `/claudia provider off`: back to the Claude accounts.
- `/claudia model <id>`: the active provider's main model.
- `/claudia mode off|lite|full|ultra`: lazy mode level.
- `/claudia prompt`: open the system prompt file. `/claudia prompt on|off`: send the edited prompt or Claude Code's own.
- `/claudia overdrive`: Overdrive on/off.

## Providers

Open `/claudia` and go to **Providers**. Pick a provider from the catalog (71 of them in three dropdowns: model makers, routers and clouds, local and custom): Claudia fills in the format, address and key header, then you paste the key and the models are fetched. Or paste into **Or paste** and press Enter:

| You paste | You get |
|---|---|
| `sk-ant-api03-...` | Anthropic API (`x-api-key`) |
| `sk-ant-oat01-...` | a Claude subscription token as a provider |
| `sk-or-...` | OpenRouter |
| `AIza...` | Google Gemini |
| `xai-...`, `gsk_...`, `sk-proj-...` | xAI, Groq, OpenAI |
| `https://host/path key` | anything else; the format is guessed from the address |
| `http://localhost:11434/v1` | a local server with no key (Ollama, LM Studio, vLLM) |

Claudia then fetches the model list. Pick the **Main model** and optionally a **Small model** for Claude Code's quick haiku requests from their dropdowns (type part of a name to narrow long lists), press **Test the connection** to send one tiny test request, then choose the provider under **Send requests to** (or press **Send requests here**). Everything Claude Code sends to the model now goes there; pick **Claude accounts** to go back. The **API endpoint** field overrides the request address, and the line under it shows exactly where requests go.

Per provider, in the menu:

- **Format**: `anthropic`, `openai` (Chat Completions), `responses` (OpenAI Responses), `gemini`.
- **Key header**: `bearer`, `x-api-key`, `api-key` (Azure), `x-goog-api-key`, `none`.
- **Look like**: `none`, `claude-code`, `codex` (Codex CLI's headers and request body: `originator`, `session-id`, `store: false`, streaming, system prompt as a developer message), `openai-js` (the OpenAI Node SDK's headers).
- **User-Agent**: your own, over the mimic's.
- **Max tokens**: a cap on `max_tokens`. Claude Code asks for up to 128000, which many providers refuse; set their limit here.
- **Fetch models**, **Refresh balance**, **Remove provider**, **Open providers.json**.

### providers.json

`~/.claudia/providers.json` holds every option and is read on each request, so an edit applies at once. Besides the fields above:

```json
{
  "id": "relay",
  "format": "openai",
  "url": "https://relay.example.com/v1",
  "key": "sk-...",
  "model": "gpt-5",
  "smallModel": "gpt-5-mini",
  "modelMap": { "sonnet": "gpt-5-mini" },
  "headers": { "x-team": "core", "x-stainless-os": null },
  "body": { "reasoning_effort": "high", "stream_options": null },
  "endpoint": "",
  "modelsUrl": "",
  "balanceUrl": "",
  "balancePath": "",
  "stream": true,
  "systemAs": "",
  "maxTokens": 0
}
```

- `modelMap`: part of the model Claude Code asks for → the model to send, checked before `model` and `smallModel`.
- `headers` and `body` go over everything Claudia sends; `null` removes a header or field.
- `endpoint`: the full request URL when the provider's path is unusual; `{model}` is replaced (Azure deployments).
- `modelsUrl`: where the model list is.
- `balanceUrl` + `balancePath`: a JSON endpoint and the dot path to the amount (`data.balance`).
- `systemAs` (responses format): `instructions` or `developer`; empty picks `developer` for the codex mimic.

### Balance

Shown for OpenRouter, DeepSeek, Moonshot, SiliconFlow, one-api / new-api style relays (`/dashboard/billing/...`) and any provider you give a `balanceUrl`. The Anthropic, OpenAI and Google APIs have no balance endpoint for an API key, so Claudia says so instead of guessing.

### Limits

- A provider in the `anthropic` format streams live. The other formats are translated, and the reply appears when it is complete.
- A translated request has a 4 MiB limit; run `/compact` on very long conversations.
- Server tools that only Anthropic runs (web search inside the API) are left out for other providers.
- While a provider is in use, `count_tokens` is not sent to Anthropic.

## Claude accounts

Connect as many Claude accounts as you like on the **Accounts** tab:

- **Connect a Claude account** (or `/claudia login`): the browser opens Claude's sign-in, the same one `claude setup-token` uses. Authorize, copy the code the page shows, paste it into **Code**. The account is saved under its email name.
- **Anthropic API key**: an organization's `sk-ant-api03-…` key (or `name sk-ant-api03-…`). It is checked with a free request first, sent as `x-api-key`, billed to that organization, and its per-minute limits (RPM, ITPM, OTPM) become its meters and switching points. Admin keys can't send requests and are refused.
- **Or paste a token**: `sk-ant-oat01-…`, or `name sk-ant-oat01-…` to name it.
- **Run claude setup-token**: the official command in a new terminal window, if the browser sign-in can't finish.

Tokens live in `~/.claudia/accounts/<name>.txt`, one per account (older `~/.claudia/ultra.txt` and `pro.txt` are still read). **Primary account** lists only connected accounts. `✎ rename` gives an account a new name (its file, place in the order and readings go with it), `✕ remove` disconnects it.

- Each request goes on the first account in priority order that is under the threshold (95% by default), and back to the primary when it resets. The 5-hour and weekly windows count the same.
- When every account is full Claudia waits for the first reset, then sends "continue" by itself.
- A refused request (429) is resent on the next account at once; a bad token (401) moves on too.
- Overdrive: heavy work on the primary, light work in parallel on the last account through the `claudia:light` subagent.
- With no account connected Claudia uses Claude Code's own login (the **LOGIN** row) and shows its usage.

## System prompt

On the **System prompt** tab: **Send the edited file** turns the edited prompt on and writes `~/.claudia/system-prompt.md` the first time, **Open the file** opens it, **Export again** exports it again (the old file becomes `.bak`). The tab also lists every section Claude Code sends: press one to stop or start sending it (works with or without the file), **Send every section** sends them all again.

Every section of the prompt sits under a marker line. Change a section and it goes with your text on every request; sections you leave alone stay live (date, git status, tools). Delete a section with its marker and it is not sent. Add your own with `<!-- claudia:section id=my-rules scope=session -->`. Remove every marker and the file alone becomes the system prompt. A save takes effect on the next request.

## Lazy mode

On by default at `full`. Pick the level on the **Lazy mode** tab (off, lite, full, ultra), on the band above the prompt, or with `/claudia mode <level>`; saying "normal mode" alone turns it off. The rules ride in the system prompt and in every subagent's task (**Rules for subagents**), and the first message carries a short map of the repo's top-level definitions so existing code gets reused (**Codebase map**). The tab starts the skills (Review, Audit, Debt, Help) and shows this session's cost, context, turns and agent time (**Copy as Markdown** copies them).

The band above the prompt shows the level buttons, the session's figures and Review / Audit / Claudia buttons. Hide it, the status line row or toasts on the **General** tab.

## Files

Everything lives in `~/.claudia` (set `CLAUDIA_HOME` to move it): `providers.json` (keys in plain text), `ultra.txt`, `pro.txt`, `system-prompt.md`. Never commit them.

## Development

```
git clone https://github.com/veyselpavyoncuoglu/claudia
claude plugin marketplace add ./claudia
claude plugin install claudia@claudia
```

Installed from a local folder, edits load with `/reload-plugins`.

- Tests: `claude plugin test .`
- Validate: `claude plugin validate .`

Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
