# prompt-ahead

A Claude Code mod that writes ahead of you:

- **While you type:** the rest of your message shows as dim text after the cursor. **Tab** takes it. Typing the same letters keeps it, anything else clears it.
- **After a reply that asks you something** ("Ship it?", "Want me to open the PR?", "Say 2 for the next one"): your likely answer waits in the empty box. **Tab** takes it, `/suggest` asks for one any time.
- **⌃G improves your prompt:** the draft is rewritten in place into a clearer prompt, keeping every name, path and number. **⌃G again** gives your draft back.

**It learns how you write.** Its memory is what you typed into Claude Code before (the last 8 MB of `~/.claude/history.jsonl`, without slash commands, shell lines, messages with a paste or an image, and anything that looks like a key), and it grows with each message you send. On every key it looks up how you went on after the same words before, and shows an ending only when it is likely enough to be right. That part is instant, runs on your machine and calls no model. Haiku is asked only when you pause and the memory has nothing.

## Install

1. Install the mod. At the prompt of a Claude Code terminal session:

   ```
   /plugin install prompt-ahead --marketplace hodkovickybuh/prompt-ahead
   ```

   Answer `y` to add the marketplace, then press Enter for the user scope. From a shell instead: `claude plugin install prompt-ahead --marketplace hodkovickybuh/prompt-ahead`. In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `hodkovickybuh/prompt-ahead`, then Add plugin.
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

## How good it is

Measured on one person's real messages, typed again key by key, with only what they had sent before each message in memory. The weights and bars were set on other messages of theirs, so expect your own numbers to differ.

| | suggestions per message | right | typing saved | model calls per message |
|---|---|---|---|---|
| 0.5.2 (Haiku at every word, every reply shown) | 2.5 | 16% | 3.3% | 12.9 |
| **0.6 (memory, only likely ones shown)** | 3.0 | **45%** | **10.4%** | **0 while typing** |

"Right" means exactly what was typed next, to the end of a word. Suggestions at a pause are not in these numbers.

**It gets better as it learns you.** The same test with only part of the memory:

| messages it knows | 50 | 200 | 1,000 | 6,700 |
|---|---|---|---|---|
| typing saved | 3.0% | 4.9% | 7.4% | 10.4% |
| suggestions right | 32% | 42% | 41% | 45% |

Two more things adapt:

- **The bar.** Each message you send says which guesses were right. Right ones lower the bar for showing, wrong ones raise it. It is kept between sessions.
- **The week's score.** `/ahead` lists how many suggestions were shown, right and taken in each of the last 12 weeks, so you can see if it improves for you.

What did not help, tried on 240 to 827 real drafts: a written profile of the person, similar past messages in the prompt, three endings per call, the model's own word on how sure it is, and bigger models (exactly right on 240 drafts: Haiku 4.5 24, Sonnet 5.5 22, Haiku 5.5 19, with Haiku 4.5 twice as fast). Earlier versions of this README gave 43 of 240 for Haiku: those drafts were easier ones.

### The empty box after a reply

On about 300 real turns, the guessed next message was right about 1 time in 6 when the reply ended with a question or an offer, and 1 time in 50 otherwise: after a plain report, the next message is usually a new request no model can know. So Haiku is asked, and a guess shown, only after a reply that asks something.

## Speed and cost

Memory answers in about 1 ms. A model call goes out only when you pause for 0.4 s and the memory has nothing likely, and after a reply that asks you something; it takes about 0.7 s. Each reads your last 260 short prompts and the conversation from the prompt cache. ⌃G takes 1 to 3 s with Sonnet, less with Haiku; a slow moment at the API can stretch it. Typing itself never waits. On a subscription calls count toward your usage limits; with an API key they are billed.

## Privacy

The memory stays on your machine: it is read from Claude Code's own history file, and the mod saves only counts (how many suggestions were shown, right and taken) and the bar. When Haiku is asked, your last 260 short prompts (any that look like a key or token are left out), the last 8 messages of the session, the end of the last reply and your draft go to Anthropic through Claude Code's own client and login, as your prompts already do. `/suggest` sends the whole conversation, as a normal turn does. Drafts that look like they hold a key are not sent, and keys in the conversation are hidden first: this catches known key formats and long random runs, not every possible secret. The debug log (off by default) writes your drafts to `~/.claude/prompt-ahead-debug/` in plain text.

## Requirements

- A Claude Code build with mods (hooks modules, an early access API that can change between releases). Checked with `claude plugin validate` and `claude plugin test` (73 tests) on 2.1.341.

## Settings

`/config` lists them under the mod's name:

| Setting | Default | What it does |
| --- | --- | --- |
| Suggest while typing | on | Off: no dim text and no model calls while typing. |
| Suggest in the empty box after a turn | on | Off: the mod proposes nothing after a turn. `/suggest` still works. |
| Model | `claude-haiku-4-5` | Model asked when you pause, and after a reply that asks something. |
| Fallback model | `claude-haiku-5-5` | Used for the rest of the session once the model above is refused. |
| Prompt improver model | `claude-haiku-4-5` | Model for ⌃G. Falls back to Haiku 4.5 when refused; `claude-sonnet-5-5` writes better, slower. |
| Debug log | off | Writes the log described below. |

**Claude Code's own suggestions.** If they are on, you have two sources for the empty box. The mod starts its own right after each turn and drops it when Claude Code's arrives first, so you pay for both. Pick one:

- keep Claude Code's and turn "Suggest in the empty box after a turn" off. The mod still logs and scores Claude Code's suggestions, and Tab still takes them.
- or let the mod do it: `"promptSuggestionEnabled": false` in `~/.claude/settings.json`.

## Commands

- `/ahead`: how it is doing. Size of the memory, the score by week, this session's calls, answer times and hit rates, the last few events.
- `/ahead clear`: empties every debug log.
- `/suggest`: proposes the next prompt now.
- `/ahead-improve` (⌃G): rewrites the draft into a better prompt; again to undo.

## Logging

Turn on "Debug log" in `/config` and start a new session.

Each session writes one file, `~/.claude/prompt-ahead-debug/<start time>-<random>.jsonl`, one JSON object per line, flushed every 2 seconds. **The files hold your drafts, your sent messages and the end of the assistant's replies in plain text.** Do not share them unread.

| `event` | Fields | Meaning |
| --- | --- | --- |
| `start` | `model`, `draftSystem`, `emptyBoxTask` | The prompts this session runs with. Split your logs on these to compare prompt versions. |
| `context` | `id`, `earlier`, `reply` | What the model gets besides the draft: your last 8 messages (300 characters each) and the last 2,000 characters of the last reply. |
| `ask` | `context`, `model`, `draft`, `ms`, then `reply`, `suggestion` and `cache` (tokens read, written and fresh), or `cut: true`, or `failed` | One model call. `suggestion: null` means the model said NONE or nothing usable. `cut` means you typed on and the call was cancelled. |
| `late` | `draft`, `suggestion` | The answer came after you typed on. It was never shown. |
| `cleared` | `draft`, `suggestion`, `now`, `why` | A shown suggestion was removed: `typed something else` or `cursor moved`. |
| `tab` | `kind` (`draft` or `empty`), `suggestion` | You took it with Tab. |
| `empty-box` | `source`, `suggestion`, `shown`, `ms` | An empty-box suggestion. `source` is `after a turn`, `/suggest`, `suggestion` (Claude Code's own) or another plugin's name. With `suggestion: null`, `reply` holds what the filter dropped. |
| `shown` | `draft`, `suggestion`, `chance`, `from` | A suggestion drawn while typing, how likely it was thought, and whether it came from `memory` or the `model`. |
| `held` | `draft`, `suggestion` | A model reply not shown: not likely enough. |
| `empty-box-call` | `ms`, `cache` | The call after a reply that asks something. |
| `improve` | `model`, `draft`, `improved`, `ms`, or `failed` | One ⌃G. |
| `sent` | `text`, `suggestions[]` with `kind`, `draft`, `rest`, `verdict` | The message you sent, and a verdict for every suggestion you saw since the last one. |

Verdicts: `whole` (you sent exactly what was suggested, at that place), `first word` (only its first word was right), `miss`, `draft changed` (you rewrote the text before it, so it cannot be judged).

Three things to know when you count:

- **Shown is not suggested.** Count the `shown` events: many `ask` replies arrive `late` or are `held`.
- **Not every taken suggestion is a Tab.** Claude Code can send the empty box's suggestion straight from the empty box. The log has no `tab` event for that, only a `sent` with verdict `whole`. Claude Code's transcripts mark those prompts with `"promptSource":"suggestion_accepted"`.
- **Not every `sent` is you.** Task notifications and messages from other agents are scored too. Their `text` starts with `<`. Leave them out.

## Iterating

The prompts are constants at the top of `hooks/register.ts`:

- `SYSTEM`: both kinds of suggestion, while you type and after a reply. Keep it one prompt: the cache is shared only while it is the same text.
- `IMPROVE_SYSTEM`: ⌃G.
- `PROMPT` and `ON_DEMAND_PROMPT`: `/suggest`, after Claude Code's own suggestion prompt (2.1.291).

What is shown is decided in `hooks/memory.ts`: `WHILE_TYPING` and `ON_PAUSE` are the bars, higher for fewer and surer suggestions.

The model's knobs sit right under `SYSTEM` in `hooks/register.ts`: `EARLIER`, `EARLIER_CHARS`, `REPLY_CHARS` (context size), `MIN_DRAFT` (characters before the first call), `MAX_TOKENS`, `TIMEOUT_MS`.

The loop:

1. Run it for a week with the debug log on.
2. Read the `sent` events: which suggestions missed, and how (too long, wrong voice, a finished message continued).
3. Change one thing in a prompt, then `/reload-plugins`. The next `start` event records the new text.
4. Compare the two versions on the same numbers: first word right, whole right, Tab per shown.

After an edit, check the mod with `claude plugin validate .` and `claude plugin test .` from this folder.
