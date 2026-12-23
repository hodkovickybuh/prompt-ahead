# prompt-ahead

A Claude Code mod that writes ahead of you:

- **While you type:** the rest of your message shows as dim text after the cursor. **Tab** takes it. Typing the same letters keeps it, anything else clears it.
- **After a reply that asks you something** ("Ship it?", "Want me to open the PR?", "Say 2 for the next one"): your likely answer waits in the empty box. **Tab** takes it, `/suggest` asks for one any time.
- **⌃G improves your prompt:** the draft becomes, in place, the prompt that gets you what you want. Every name, path and number is kept, what you left open ("it", "that page", a thought that trails off) is finished from the conversation, and what the task needs is added: where to look first, the cases and angles that belong to it, what makes the result good, how the agent shows that it works. A quick command stays a line or two. **⌃G again** gives your draft back.

Suggestions are written in your own voice: each call shows the model the last 260 prompts you typed (from `~/.claude/history.jsonl`). Words you have sent before at the same place (twice or more, or one prompt you are plainly typing again) are filled at once from that history, with no wait.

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

## Speed and cost

Measured in a live session (Claude Code 2.1.341, Haiku 4.5): a suggestion shows 0.5 to 1.3 s after a word, often while you type on (median answer 0.7 s), and at once when it comes from your history. The next-prompt suggestion after a reply takes about 0.7 s, ⌃G takes about 3.5 s on a real draft with Sonnet 5.6 (it usually starts writing in under a second, and the status line counts the words as they come) and about 2.7 s with Haiku 5.5.

Calls go only where a reply can be used: right after a space (the reply covers the whole next word), or once you pause for 120 ms mid-word, never while a call on its way can still answer the word you are typing. Replies stream in and are drawn as whole words arrive, from the second word on, and a reply your next letters rule out is dropped at its first wrong word.

Calls are rationed and never cancelled. 30 may go at once, then 40 a minute ("Calls per minute" in `/config`), and the last 8 are kept for a pause in your typing, which is when a suggestion gets read. A call that gets no answer in 3 s makes the mod wait 20 s before the next one, then twice as long each time up to 160 s, with a single call out at a time until the API answers again. `/ahead` shows the budget and any wait. The reason is in a log of real use (one account, eight days): until 0.9 the mod sent up to 137 calls a minute and cancelled 85 in 100 of them, and 7 of the 16 times the account stopped answering for 10 to 20 minutes, the main conversation included, began right after such a burst. That is a pattern, not a proven cause, so the mod now does neither.

Both kinds of suggestion share one system prompt and one prompt cache (your past prompts, then the conversation). The call after each reply writes the conversation into the cache; every call while you type then pays in full for only its draft, about 15 to 40 tokens. Typing steadily costs up to one call per word, and 40 a minute at most once the first 30 are spent. On a subscription this counts toward your usage limits; with an API key it is billed. Turn "Suggest while typing" off in `/config` to stop it.

## How the suggestions are tuned

A suggestion is the rest of your message, about 13 words, not only the next phrase. It stops at the first sentence end after 15 words, and one that runs into the length limit goes back to its last break, so it never ends mid-thought. Type along to keep it, or take all of it with Tab and edit the end.

Compared on 120 drafts cut from real Claude Code messages:

| | words per suggestion | only one word | first word right |
|---|---|---|---|
| 0.5 to 0.7 (stops at the end of the phrase) | 3.6 | 16 | 42 |
| **0.8 (rest of the message)** | 13.5 | 3 | 41 |

So the longer ones cost nothing in the words you type next, and one Tab can save a whole sentence. The far end of a long one is often not what you had in mind: about 1 in 20 is right to the last word.

Bigger models did not guess better: on 240 drafts Haiku 4.5 had 24 exactly right, Sonnet 5.5 22 and Haiku 5.5 19, and Haiku 4.5 answered about twice as fast. **Does it sound like you?** On 393 real drafts of one person, suggestions had about the same length (14.7 words against 12.3 typed), dots, small letters, swearing and typos as the real endings, and a judge model shown both picked the real one 41% of the time, no better than a coin. What ⌃G writes is left out of the examples, so its polished English does not become your style.

Version 0.6 tried a local memory that showed only short endings it was sure of: better on paper, worse to use.

### The empty box after a reply

On about 300 real turns, the guessed next message was right about 1 time in 6 when the reply ended with a question or an offer, and 1 time in 50 otherwise: after a plain report, the next message is usually a new request no model can know. Real past answers to the agent, more conversation, thinking, sampling three guesses and fixed follow-ups all stayed within noise. So a guess is shown only after a reply that asks something. After any other reply the call still runs with one token of output, to put the conversation in the cache the suggestions while you type read.

## Privacy

Everything goes to Anthropic through Claude Code's own client and login, as your prompts already do: your last 260 typed prompts (any that look like a key or token are left out), the last 8 messages of the session and the end of the last reply (⌃G reads further back: your last 12 messages and the agent's replies between them, the last 6,000 characters of the newest and 1,500 of the five before it). Anything that looks like a key is hidden before a draft or the conversation is sent. ⌃G sends a numbered stand-in and puts the original back in the rewrite, so a sheet link or a long id never stops it. This catches known key formats and long random runs, not every possible secret. `/suggest` sends the whole conversation, as a normal turn does. To know your ⌃G rewrites again, the mod keeps a number made from each, never the text. The debug log (off by default) writes your drafts to `~/.claude/prompt-ahead-debug/` in plain text.

## Requirements

- A Claude Code build with mods (hooks modules, an early access API that can change between releases). Checked with `claude plugin validate` and `claude plugin test` (79 tests) on 2.1.357.

## Settings

`/config` lists them under the mod's name:

| Setting | Default | What it does |
| --- | --- | --- |
| Suggest while typing | on | Off: no dim text and no model calls while typing. |
| Suggest in the empty box after a turn | on | Off: the mod proposes nothing after a turn. `/suggest` still works. |
| Model | `claude-haiku-4-5` | Model for the while-you-type suggestions. |
| Fallback model | `claude-haiku-5-5` | Used for the rest of the session once the model above is refused. |
| Calls per minute | 40 | Suggestion calls a minute once the first 30 are spent (6 to 90). Lower it if `/ahead` shows unanswered calls, raise it if suggestions feel sparse. |
| Prompt improver model | `claude-haiku-5-5` | Model for ⌃G. `claude-sonnet-5-6` writes the best prompts, in about 3.5 s; Haiku 5.5 is quicker and cheaper, and drops a detail more often. Haiku 5.5 steps in when the model is refused or has not begun after 4.5 s. |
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
| `start` | `model`, `draftSystem`, `emptyBoxTask` | The prompts this session runs with. Split your logs on these to compare prompt versions. |
| `context` | `id`, `earlier`, `reply` | What the model gets besides the draft: your last 8 messages (300 characters each) and the last 1,200 characters of the last reply. |
| `ask` | `context`, `model`, `draft`, `ms`, then `reply` and `suggestion`, or `cut: true`, or `timeout: true`, or `failed` | One model call. `suggestion: null` means the model said NONE or nothing usable. `cut` means you typed on and its reply was dropped (the call itself is heard out, never cancelled). `timeout` means no answer came in 3 s. |
| `hold` | `ms`, `why` | The mod waits this long before its next call: the API answered slowly, or not at all. |
| `late` | `draft`, `suggestion` | The answer came after you typed on. It was never shown. |
| `cleared` | `draft`, `suggestion`, `now`, `why` | A shown suggestion was removed: `typed something else` or `cursor moved`. |
| `tab` | `kind` (`draft` or `empty`), `suggestion` | You took it with Tab. |
| `empty-box` | `source`, `suggestion`, `shown`, `ms` | An empty-box suggestion. `source` is `after a turn`, `/suggest`, `suggestion` (Claude Code's own) or another plugin's name. With `suggestion: null`, `reply` holds what the filter dropped. |
| `sent` | `text`, `suggestions[]` with `kind`, `draft`, `rest`, `verdict` | The message you sent, and a verdict for every suggestion you saw since the last one. |

Verdicts: `whole` (you sent exactly what was suggested, at that place), `first word` (only its first word was right), `miss`, `draft changed` (you rewrote the text before it, so it cannot be judged).

Two things to know when you count:

- **Shown is not suggested.** Shown while typing = `ask` events with a suggestion, minus `late` events. About half arrive late.
- **Not every taken suggestion is a Tab.** Claude Code can send the empty box's suggestion straight from the empty box. The log has no `tab` event for that, only a `sent` with verdict `whole`. Claude Code's transcripts mark those prompts with `"promptSource":"suggestion_accepted"`.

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

## Hall of fame

<p align="center">
  <img src="assets/andreas.jpg" width="420" alt="Andreas Sonnleitner in a purple harlequin doublet and a white ruff, riding a wave of cotton candy through space">
</p>

<p align="center">
  <b>Andreas Sonnleitner</b><br>
  <i>King of the Cotton Candy Cosmos, First of His Ruff, Lord of the Tab Key</i>
</p>

This plugin was created with the help of Andreas Sonnleitner. Because of him we could create this masterpiece. Every time you press Tab and the rest of your sentence appears, bow slightly.

He is alive and well. The monument is just early.
