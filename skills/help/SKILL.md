---
name: help
description: >
  Quick reference for Claudia's lazy mode levels, skills and commands. One-shot display.
  Use for /claudia:help, "claudia help", "how do I use lazy mode".
---

# Claudia help

Display this reference card when invoked. One-shot: do not change the mode or write any file.

## Lazy mode levels

| Level | Command | What changes |
|-------|---------|--------------|
| **lite** | `/claudia mod lite` | Build what was asked, name the smaller option in one line. |
| **full** | `/claudia mod full` | The smallest complete change, a check where the logic needs one, and a reply that names what was skipped and any risk. Default. |
| **ultra** | `/claudia mod ultra` | Also questions the request and pushes back before building. |
| **off** | `/claudia mod off` or say "normal mode" | Normal Claude Code behavior. |

The level is kept across sessions until changed. The mode rides in the system prompt and is given to every subagent too. While it is on, the first message also carries a short codebase map (top-level functions and exports per folder) so existing code is reused.

## Skills

| Skill | What it does |
|-------|--------------|
| `/claudia:lazy` | The lazy mode rules themselves. |
| `/claudia:review` | Quality review of a change: bugs, security, load, missing tests, speed, what to cut. |
| `/claudia:audit` | The same review for the whole repo, ranked. |
| `/claudia:debt` | Collects `shortcut:` comments into a debt ledger. |
| `/claudia:help` | This card. |

## Other Claudia commands

- `/claudia`: the menu (accounts, providers, system prompt and mode).
- `/claudia durum`: status as text.
- `/claudia saglayici <id>|kapat`: switch the model provider, or back to the Claude accounts.
- `/claudia model <id>`: the active provider's main model.
- `/claudia istem`: open the editable system prompt file.
