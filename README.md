# prompt-ahead

A Claude Code mod that writes ahead of you:

- **While you type:** the rest of your message shows as dim text after the cursor. **Tab** takes it. Typing the same letters keeps it, anything else clears it.
- **After a reply that asks you something** ("Ship it?", "Want me to open the PR?", "Say 2 for the next one"): your likely answer waits in the empty box. **Tab** takes it, `/suggest` asks for one any time.
- **⌃G improves your prompt:** the draft is rewritten in place into a clearer prompt, keeping every name, path and number. **⌃G again** gives your draft back.

Suggestions are written in your own voice: each call shows the model the last 260 prompts you typed (from `~/.claude/history.jsonl`). A draft that starts like something you sent before is filled at once from that history, with no model call.

## Install

1. Install the mod. At the prompt of a Claude Code terminal session:

   ```
   /plugin install prompt-ahead --marketplace hodkovickybuh/prompt-ahead
   ```

   Answer `y` to add the marketplace, then press Enter for the user scope. From a shell instead: `claude plugin install prompt-ahead --marketplace hodkovickybuh/prompt-ahead`. In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `hodkovickybuh/prompt-ahead`, then Add plugin.

   The repository is private: it installs only for people invited to it on GitHub whose machine already holds a git credential for github.com (an SSH key, or `gh auth login` then `gh auth setup-git`). The install never asks for one.
2. Add the keys to `~/.claude/keybindings.json` (create the file if there is none; merge if there is):

   ```json
   {
     "bindings": [
       { "context": "Chat", "bindings": { "tab": "command:ahead-take", "ctrl+g": "command:ahead-improve", "cmd+g": "command:ahead-improve" } },
       { "context": "Autocomplete", "bindings": { "tab": "autocomplete:accept" } }
     ]
   }
   ```

   ⌃G replaces Claude Code's "open in external editor" key, which stays on ⌃X ⌃E. ⌘G works only in terminals that pass the Cmd key on (most do not); ⌃G works everywhere.
3. Turn off Claude Code's own next-prompt suggestions, so you are not paying for two: `"promptSuggestionEnabled": false` in `~/.claude/settings.json`.

Start a new session and run `/ahead`. If the command is unknown, the mod did not load.

## Speed and cost

Measured in a live session (Claude Code 2.1.341, Haiku 4.5): a suggestion shows 0.15 to 0.6 s after a space (median answer 0.6 s), and at once when it comes from your history. The next-prompt suggestion after a reply takes about 0.7 s, ⌃G about 0.6 s.

Calls go only where a reply can be used: right after a space (the reply covers the whole next word), or once you pause for 120 ms mid-word, never while a call on its way can still answer the word you are typing. Replies stream in and are drawn as whole words arrive; once the phrase is complete the rest of the reply is not read or paid for.

Both kinds of suggestion share one system prompt and one prompt cache (your past prompts, then the conversation). The call after each reply writes the conversation into the cache; every call while you type then pays in full for only its draft, about 15 to 40 tokens. Typing steadily costs roughly one call per word. On a subscription this counts toward your usage limits; with an API key it is billed. Turn "Suggest while typing" off in `/config` to stop it.

## How the suggestions are tuned

The prompt was tuned on 240 drafts cut from real Claude Code sessions, scored by whether the suggestion was exactly what was typed next (the only kind worth a Tab):

| | right whole | characters saved | median |
|---|---|---|---|
| 0.4 prompt | 17 | 226 | 0.77 s |
| 0.5 prompt | 43 | 432 | 0.64 s |

What made the difference: the model is told how people write to a coding agent (they answer the agent's last question, name the files, branches and PRs the conversation already named, and ask to check, run, commit, push, open a PR, merge or deploy), and every suggestion, from the model or from your history, stops at the end of the phrase being typed. You take all of it or none, so a few right words beat a long guess.

### The empty box after a reply

On 600 real turns, the guessed next message was right about 1 time in 6 when the reply ended with a question or an offer, and 1 time in 50 otherwise: after a plain report, the next message is usually a new request no model can know. Real past answers to the agent, more conversation, thinking, sampling three guesses and fixed follow-ups all stayed within noise. So a guess is shown only after a reply that asks something. After any other reply the call still runs with one token of output, to put the conversation in the cache the suggestions while you type read.

## Privacy

Everything goes to Anthropic through Claude Code's own client and login, as your prompts already do: your last 260 typed prompts (any that look like a key or token are left out), the last 8 messages of the session and the end of the last reply. Drafts that look like they hold a key are never sent. Nothing else leaves your machine. The debug log (off by default) writes your drafts to `~/.claude/prompt-ahead-debug/` in plain text.

## Requirements

- A Claude Code build with mods (hooks modules, an early access API that can change between releases). Checked with `claude plugin validate` and `claude plugin test` (48 tests) on 2.1.341.

## Settings

`/config` lists them under the mod's name:

| Setting | Default | What it does |
| --- | --- | --- |
| Suggest while typing | on | Off: no dim text and no model calls while typing. |
| Suggest in the empty box after a turn | on | Off: the mod proposes nothing after a turn. `/suggest` still works. |
| Model | `claude-haiku-4-5` | Model for the while-you-type suggestions. |
| Fallback model | `claude-haiku-5-5` | Used for the rest of the session once the model above is refused. |
| Prompt improver model | `claude-haiku-4-5` | Model for ⌃G. Falls back to Haiku 4.5 when refused; `claude-sonnet-5-5` writes better, slower. |
| Debug log | off | Writes the log described below. |

**Claude Code's own suggestions.** If they are on, you have two sources for the empty box. The mod starts its own right after each turn and drops it when Claude Code's arrives first, so you pay for both. Pick one:

- keep Claude Code's and turn "Suggest in the empty box after a turn" off. The mod still logs and scores Claude Code's suggestions, and Tab still takes them.
- or let the mod do it: `"promptSuggestionEnabled": false` in `~/.claude/settings.json`.

## Commands

- `/ahead`: this session's numbers. Calls, answer times, hit rates for both kinds, the last few events.
- `/ahead clear`: empties every debug log.
- `/suggest`: proposes the next prompt now.
- `/ahead-improve` (⌃G): rewrites the draft into a better prompt; again to undo.

## Logging

Turn on "Debug log" in `/config` and start a new session.

Each session writes one file, `~/.claude/prompt-ahead-debug/<start time>-<random>.jsonl`, one JSON object per line, flushed every 2 seconds. **The files hold your drafts, your sent messages and the end of the assistant's replies in plain text.** Do not share them unread.

| `event` | Fields | Meaning |
| --- | --- | --- |
| `start` | `model`, `draftSystem`, `emptyBoxPrompt` | The prompts this session runs with. Split your logs on these to compare prompt versions. |
| `context` | `id`, `earlier`, `reply` | What the model gets besides the draft: your last 8 messages (300 characters each) and the last 1,200 characters of the last reply. |
| `ask` | `context`, `model`, `draft`, `ms`, then `reply` and `suggestion`, or `cut: true`, or `failed` | One model call. `suggestion: null` means the model said NONE or nothing usable. `cut` means you typed on and the call was cancelled. |
| `late` | `draft`, `suggestion` | The answer came after you typed on. It was never shown. |
| `cleared` | `draft`, `suggestion`, `now`, `why` | A shown suggestion was removed: `typed something else` or `cursor moved`. |
| `tab` | `kind` (`draft` or `empty`), `suggestion` | You took it with Tab. |
| `empty-box` | `source`, `suggestion`, `shown`, `ms` | An empty-box suggestion. `source` is `after a turn`, `/suggest`, `suggestion` (Claude Code's own) or another plugin's name. With `suggestion: null`, `reply` holds what the filter dropped. |
| `sent` | `text`, `suggestions[]` with `kind`, `draft`, `rest`, `verdict` | The message you sent, and a verdict for every suggestion you saw since the last one. |

Verdicts: `whole` (you sent exactly what was suggested, at that place), `first word` (only its first word was right), `miss`, `draft changed` (you rewrote the text before it, so it cannot be judged).

Three things to know when you count:

- **Shown is not suggested.** Shown while typing = `ask` events with a suggestion, minus `late` events. About half arrive late.
- **Not every taken suggestion is a Tab.** Claude Code can send the empty box's suggestion straight from the empty box. The log has no `tab` event for that, only a `sent` with verdict `whole`. Claude Code's transcripts mark those prompts with `"promptSource":"suggestion_accepted"`.
- **Not every `sent` is you.** Task notifications and messages from other agents are scored too. Their `text` starts with `<`. Leave them out.

## Iterating

The prompts are constants at the top of `hooks/register.ts`:

- `SYSTEM`: the while-you-type prompt.
- `PROMPT`: the empty-box prompt. It is Claude Code's own suggestion prompt, copied from 2.1.291.
- `ON_DEMAND_PROMPT`: `PROMPT` as `/suggest` sends it.

The knobs sit right under `SYSTEM`: `EARLIER`, `EARLIER_CHARS`, `REPLY_CHARS` (context size), `MIN_DRAFT` (characters before the first call), `MAX_TOKENS`, `TIMEOUT_MS`.

The loop:

1. Run it for a week with the debug log on.
2. Read the `sent` events: which suggestions missed, and how (too long, wrong voice, a finished message continued).
3. Change one thing in a prompt, then `/reload-plugins`. The next `start` event records the new text.
4. Compare the two versions on the same numbers: first word right, whole right, Tab per shown.

After an edit, check the mod with `claude plugin validate .` and `claude plugin test .` from this folder.
