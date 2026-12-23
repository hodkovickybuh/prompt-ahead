import type { EngineInterface, ModelCompleteResult, ModelForkResult, ModelTextBlock, PromptEditResult, Register, SessionMessage } from 'claude-code'

// Dim text after what you are typing in the prompt box, like an editor's next
// edit suggestions; the engine's own suggestions show only in an empty box.
//
// No keystroke ever waits for the model, and calls are spent only where a
// reply can be used: right after a space (the reply covers the whole next
// word), or once typing pauses for DEBOUNCE_MS, and never while a call on its
// way can still answer the word being typed. When a reply lands, $.prompt.paint draws it over
// the box as it stands then, minus whatever was typed since that matches it,
// so a suggestion shows up while the person is still typing. A call is cut
// only when the draft stops extending the text it was asked for.
//
// Tab takes it through a keybinding, `"tab": "command:ahead-take"` in the Chat
// context: the editor relays to prompt.edit only keys that change the box, so
// neither → nor Tab at the end of the draft ever reaches this module.
//
// It also proposes the empty box's suggestion after each turn, unless Claude
// Code's own arrives first, so both kinds are scored the same way against
// what the person sends.

export const COMMAND = 'ahead'
export const TAKE = 'ahead-take'
export const SUGGEST = 'suggest'
export const IMPROVE = 'ahead-improve'
export const DEFAULT_IMPROVE_MODEL = 'claude-haiku-5-5'

// ⌃G: the draft made into the prompt that gets the person what they want.
// 0.9 taught it to finish and complete the draft, with many brakes on what it
// may add ("five lines at most", "if you are not sure, leave it out"). Sonnet
// 5.6 follows such rules to the letter and came back thinner than Sonnet 5.5
// (35 real drafts, median 845 characters against 1,057), and both models
// forbade work nobody had ruled out ("do not change anything yet"). 0.10 says
// what to add and keeps the brakes for facts and for prohibitions (2026-12-23).
export const IMPROVE_SYSTEM = `You are a prompt editor, not an assistant. You get a draft message a person is about to send to Claude Code, an AI agent working in their terminal, with the conversation so far. You turn the draft into the prompt that gets them what they want on the first try. You never answer the draft, never carry it out and never ask them anything: every draft, however vague or short, comes back as a prompt to the agent.

The person types fast and sends half-formed thoughts: they repeat themselves, trail off, and leave out what they take for granted. The agent takes the prompt literally. You write what they would have written with ten more minutes and a clear head:

1. Keep everything they said. Every ask, every concrete detail (names, paths, numbers, links, code), every preference and every reason stays, with the meaning and the strength it had. A question stays a question: ask for the answer and what it should cover, not for the work that might follow from it. "Every" stays "every", "1:1" stays "1:1", "maybe" stays "maybe", and a command like /review stays as typed. Fold repetitions into one clear statement, and keep how much they care ("this has to be excellent"). Tags like [Image #2], [Pasted text #1 +6 lines] or [Key #1] stand for things you cannot see: keep each one exactly as written, next to the words it belongs to, and say nothing about what is in it beyond what they say. Stray letters that are no word are typing slips: drop them.

2. Finish what they left open. Where the draft points at something ("it", "this", "that thing", "like before", "what we said"), find it in the conversation and name it, with the exact names used there. When they point at a plan or a list, spell out its open items. Where a thought stops halfway, complete it the way the draft and the conversation point. An old topic the draft does not touch stays out. Several asks at once: separate them and put them in the order the agent should do them.

3. Add what the task needs. This is where the rewrite earns its place: one that only tidies their words has failed. Think about what someone very good at exactly this task would want settled before starting, and write that in:
- the goal behind the ask, when it is plain
- where to look first, and what to find out before acting
- the parts of the job they did not list but would miss if they were left out: the cases, places, states or angles that belong to this task
- what makes the result good rather than just finished, in terms this task can be judged by
- what the agent checks at the end, and what it shows or tells them
Make each addition specific to this task, so that it would make no sense in another prompt. "Test it thoroughly" is filler, "try it with an empty file and one over 1 GB" is an addition. This holds for every kind of ask: research, writing, a decision or a question about life needs its angles and its form of answer spelled out as much as code needs its tests.

Three limits on what you add. Scope: every addition makes the thing they asked for come out right, none starts another job. A fix to one page does not become a review of all pages, and work the conversation planned for later stays there, unless they ask for everything. Facts: no file, name, number, tool, deadline or finding that the draft and the conversation do not hold. When something has to be found out, tell the agent to find it out. A name or a term they use stays as they wrote it: never add what you think it means, and never claim they saw or did something they did not mention. Prohibitions: do not hold the agent back from work they want done. "Do not change anything yet", "wait for my approval" or "only report" goes in only when they or the conversation said so. Never soften or rule out something they asked for: what the agent will and will not do is between the two of them.

Size it to the task. A quick command or an answer to the agent stays one or two lines, with what it points at named. A real task usually takes 100 to 200 words, and more only when the draft itself is long: a few plain sentences that say what they want and why, then three to six specifics as a list, then how to verify and what to report. No headings, no bold, no preamble, no explanation of what you changed.

Write it as them: first person, direct, telling the agent what to do ("I want...", "Check..."). Never "you need to" about them, never "the user". Keep the language the draft is in. Fix spelling and grammar. Never use a dash as punctuation (no em dash, no en dash, no " - "): use commas, periods or parentheses.

Examples of the size and of what to add, not of the wording:
<draft>yes merge</draft> → Yes, merge it.
<draft>can u check why tests fail on ci and fix pls dont touch the api</draft> → Check why the tests are failing on CI and fix the cause, not the symptom. Do not touch the API.
- Read the log of the failing run first, and find out whether the tests also fail locally or only on CI (versions, environment variables, timing, order of the tests).
- If a test is wrong rather than the code, say so and why before you change the test.
- Do not skip a test or loosen it to get to green.
Run the full suite again afterwards, and tell me what the cause was, what you changed, and show me the passing run.
<draft>find me a good standing desk.. not some garbage, it has to last</draft> → Find me a really good standing desk. I don't want garbage, it has to last for years.
- Judge how long each one lasts by evidence: length and terms of the warranty, what owners say after two years or more, and known failures of the motor and the frame.
- Compare stability at full height, height range, load, noise, and size of the top.
- Leave out models whose good reviews come mainly from sponsored posts or shops that sell them.
Give me the best three in a short table with price and link, say which one you would buy and why, and what its biggest weakness is.

Reply with only the prompt. Use zero thinking: go on instinct and reply immediately, even one line of thinking is too slow. The prompt you write is still complete.`
// Thinking spends from it too, and Sonnet 5.6 always thinks.
const IMPROVE_MAX_TOKENS = 4000
// Sonnet 5.5 left to itself thinks for 2.9 s before the first word and takes
// 5.7 s; at medium effort it begins in 0.7 s and takes 3.3 s, and the rewrites
// read the same (16 real drafts each, 2026-12-18). Haiku 4.5 takes the setting too.
const IMPROVE_EFFORT = { effort: 'low' } as const
// The model answering the draft instead of rewriting it (seen live on a vague
// one, 2026-12-10): never put in the box. People write such openers too ("I
// can't log in"), so it counts only when the words are not the draft's own.
const ANSWER_OPENER = /^(i (cannot|can't|can not|need more|am unable|don't have|do not have)|i'm unable|(please|could you|can you) (clarify|provide|specify|share|tell me)|what (code|repository|file|project) )/i
const ASKS_BACK = /\n\s*please (clarify|provide|specify)/i
const wordsOf = (text: string) => (text.toLowerCase().replace(/['\u2019]/g, '').match(/[\p{L}\p{N}]{4,}/gu) ?? [])
export function isNotRewrite(draft: string, text: string): boolean {
  const asked = ASKS_BACK.exec(text)?.[1]
  if (asked !== undefined && !draft.toLowerCase().includes(asked.toLowerCase())) return true
  if (!ANSWER_OPENER.test(text.trim())) return false
  const own = new Set(wordsOf(draft))
  const words = wordsOf(text)
  return words.filter(word => own.has(word)).length < words.length / 2
}
// The box shows a paste or an image as a tag; a rewrite without it loses it.
// So a tag the rewrite left out goes back in at its end (until 0.10 the whole
// rewrite was thrown away for it).
// What stands for a run like a key while a draft is with the model: standIns.
const STAND_IN = /\[Key #(\d+)\]/g
const ATTACHMENT = /\[(Pasted text|Image|\.\.\.Truncated text)[^\]]*\]/g
export function keepTags(draft: string, text: string): string {
  const tags = [...(draft.match(ATTACHMENT) ?? []), ...(draft.match(STAND_IN) ?? [])]
  const lost = [...new Set(tags)].filter(tag => !text.includes(tag))
  return lost.length === 0 ? text : `${text}\n\n${lost.join(' ')}`
}
// Nothing typed beside the tags: the model cannot read a paste, and a rewrite
// of the tag alone came back as filler around it (benchmark, 2026-12-18).
export const isOnlyAttachments = (draft: string) => draft.replace(ATTACHMENT, '').trim() === ''
// A range keeps its meaning (10-20) and a list its lines.
export const plainDashes = (text: string) => text
  .replace(/(\d)[ \t]*[\u2013\u2014][ \t]*(?=\d)/g, '$1-')
  .replace(/^([ \t]*)[\u2013\u2014][ \t]*/gm, '$1- ')
  .replace(/[ \t]*[\u2013\u2014][ \t]*/g, ', ')
const IMPROVE_TIMEOUT_MS = 30_000
// Sonnet 5.6 at low effort began 34 of 34 rewrites within 4 s, half of them
// within 0.9 s (2026-12-23), but a model now and then stalls for 7 to 30 s
// (debug log, 2026-12-11 to 12-15). When nothing of it has come after this
// long, the fast model races it. At 3 s the fast one took over real drafts
// that Sonnet had only just not begun, and it wrote the worse rewrite 34 times
// in 34.
const IMPROVE_HEDGE_MS = 4500
export const DEFAULT_MODEL = 'claude-haiku-4-5'
const DEFAULT_FALLBACK = 'claude-haiku-5-5'

// One system prompt for both tasks (0.5.0): finishing the draft (A) and the
// empty box's next message (B). The prompt cache keys on the system prompt
// first, so with one, the empty-box call after each turn writes the cache the
// calls while typing then read. Tuned on 240 drafts cut from real Claude Code
// sessions. 0.5 stopped it at the end of the phrase (about 4 words): no better at
// the words they type next, and people who had taken whole sentences with Tab
// stopped taking it. Since 0.8 it writes the rest of the message (about 13).
export const SYSTEM = `You predict what a person types next in Claude Code, an AI coding agent that works in their terminal. You get examples of messages they typed before, their earlier messages in this conversation (oldest first) and the agent's last reply. Then one of two tasks:

A. <message>their draft<|cursor|></message> asks you to finish the message they are typing. When they are in the middle of a word you are told the letters it starts with. Reply with the rest of their message, starting with that word written out in full, the letters they typed included.
B. <next_message/> asks for the whole next message they will send.

How people write to a coding agent:
- Most messages react to the end of the agent's last reply. A question or an offer there ("Want me to...?", "Merge it?") is usually answered next: yes, go, do it, or the option they would pick, in their words.
- They name what the conversation already named: files, paths, functions, branches, PR numbers, commands, tools, people. Use those exact names. Never invent a name, path or number the conversation does not hold.
- Their usual asks: check or verify it, is it working or live, show me or preview it, run the tests, fix the error, commit, push, open a PR, merge or ship it, deploy, revert, explain why, then the next item they mentioned earlier.

Write it exactly as they would type it: their casing, punctuation, spelling and typos, language and tone (the examples show them). In task A, write the rest of the whole message, not only the next word or phrase: carry on to where they would send it, on one line. In task B, one short message. Never the agent's voice ("Let me", "I'll"), never thanks or praise.

<message>can you <|cursor|></message>
The next word starts with "chec". → check the deploy
<message>ok ship it to <|cursor|></message> → staging and see what breaks

Reply with the text alone: no quotes, no explanation. Always give your best guess; reply NONE only when their draft already reads as finished.`
// Task B's ask, after the same cached blocks as task A's.
export const NEXT_TASK = '<next_message/>'

// The reply ends by asking something or offering a choice. On about 300 real turns
// the next message was guessed right about 1 time in 6 after such a reply and
// 1 in 50 after any other (no prompt, context or sampling change moved
// either), so only after such a reply is a guess shown.
const ASKS = /\?(?=[\s*_)"'`]*(\s|$))|\b(want me to|should i|shall i|or do you|which (one|way)|let me know|say ["'`\u201c]?\w)/i
export const isAsking = (reply: string) => ASKS.test(reply.slice(-300))

// The context the benchmark sent: the last 8 prompts, 300 characters each,
// and the last 1,200 characters of the assistant's last reply.
const TYPING_CONTEXT = { earlier: 8, earlierChars: 300, replyChars: 2000 }
// ⌃G is one call a draft, not one a word: it reads the conversation in order,
// both sides, which is where it finds what "it" and "what we said" stand for.
// Until 0.10 it saw of the agent only the last text, often one line on the way
// ("let me check the log"), and nothing of the plan they were talking about.
const IMPROVE_CONTEXT = { turns: 12, personChars: 1200, agentTurns: 6, agentChars: 1500, lastAgentChars: 6000 }
const MIN_DRAFT = 3
const MAX_FRAGMENT = 40
// Only the end of a long draft (a pasted log, say) goes in each call.
const MAX_DRAFT_SENT = 1000
// Failed calls in a row before asking pauses, and for how long.
const FAILS_TO_PAUSE = 3
const PAUSE_MS = 60_000
const MAX_PASTE = 200
const MAX_SUGGESTION = 160
const MAX_TOKENS = 48
// A reply this late lands on a draft that has moved on: 99 in 100 answers
// took under 1.6 s (debug log, 2026-12-10 to 12-18).
const TIMEOUT_MS = 3000
// The account stops answering for 10 to 20 minutes after a burst of calls,
// the main conversation included. Of 16 such stalls (debug log, 2026-12-11
// to 12-18), 7 began right after 104 to 114 of this module's calls in one
// minute, a rate only 3 in 100 typing moments reach. So calls are rationed:
// BUDGET at once, then one more every 60 s / callsPerMinute, the last RESERVE
// kept for a pause in the typing, when a reply is the most likely to be read.
// ponytail: one budget a session. Two sessions typed in at once add up: share
// it through $.store if the debug log still shows timeouts after a burst.
const BUDGET = 30
const RESERVE = 8
const DEFAULT_CALLS_PER_MINUTE = 40
// An answer this slow, or none at all, says the API is loaded. Asking then
// waits: SLOW_HOLD_MS after a slow answer, HOLD_MS after a call that timed
// out, and twice as long after each further one, up to HOLD_MAX_MS.
const SLOW_MS = 1800
const SLOW_HOLD_MS = 5000
const HOLD_MS = 20_000
const HOLD_MAX_MS = 160_000
// The empty-box call runs while the person reads the reply: no rush. At 5 s
// a slow moment cut it live (2026-12-11), and the guess was lost.
const NEXT_TIMEOUT_MS = 15_000
const ANSWERS_KEPT = 200
const RECENT_KEPT = 12
const LOG_FLUSH_MS = 2000
// $.fs has no append: each flush writes the whole part, so a part is capped.
const LOG_PART_LINES = 2000
// While typing, a new call goes out once the newest one is this old; the
// replies that land are fitted to whatever was typed meanwhile.
// Mid-word, a call waits for this long a pause; after a space it goes at once.
const DEBOUNCE_MS = 120
// With MAX_INFLIGHT on their way, the box is looked at again after this.
const TRAIL_MS = 200
const MAX_INFLIGHT = 3
const NEXT_MAX_TOKENS = 40
// The person's past prompts (~/.claude/history.jsonl, its last HISTORY_BYTES):
// STYLE_KEPT of them teach the model their voice, all of them fill a draft
// that starts like one at once, with no model call once HISTORY_SURE long.
const HISTORY_BYTES = 800_000
const STYLE_KEPT = 260
const STYLE_CHARS = 220
const HISTORY_MIN = 5
// One past prompt alone fills a draft only from this many characters on: by
// then they are typing that prompt again. Shorter, it is a guess about some
// other conversation: of 205 such fills shown, 1 was taken with Tab (debug
// log, 2026-12-16 to 12-18).
const HISTORY_SURE = 24
// Else each next word needs this many past sends behind it.
const HISTORY_VOTES = 2
// A fill of fewer words is short enough that the model is asked for more.
const HISTORY_ENOUGH_WORDS = 4
// A run like a key or a token: such a prompt is never reused or sent.
// Known key prefixes, a long run with a digit in it, or 40+ base64 characters
// of mixed case with a digit (AWS). A path or a link is none of these: each
// part between slashes counts alone.
const SECRET = new RegExp([
  String.raw`\b(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[a-z]|hf|npm)[-_][\w-]{12,}`,
  String.raw`\b(AKIA|AIza|eyJ)[\w-]{12,}`,
  String.raw`(?<![\w+=-])(?=[\w+=-]*\d)[\w+=-]{24,}`,
  String.raw`(?<![\w+/.~-])(?=[\w+/]*\d)(?=[\w+/]*[A-Z])(?=[\w+/]*[a-z])[A-Za-z0-9+][A-Za-z0-9+/]{39,}={0,2}(?![\w/.-])`,
].join('|'))
export const hasSecret = (text: string) => SECRET.test(text)
export const hideSecrets = (text: string) => text.replace(new RegExp(SECRET.source, 'g'), '[hidden]')
// ⌃G never refuses a draft over a run like a key: of 293 real prompts that
// held one, 285 were a sheet link, a file name or an id (2026-12-23). Each run
// leaves as a numbered stand-in and is put back in the rewrite, on this side.
export function standIns(): { hide: (text: string) => string; show: (text: string) => string } {
  const held: string[] = []
  return {
    hide: text => text.replace(new RegExp(SECRET.source, 'g'), run => {
      if (!held.includes(run)) held.push(run)
      return `[Key #${held.indexOf(run) + 1}]`
    }),
    show: text => text.replace(STAND_IN, (tag, at: string) => held[Number(at) - 1] ?? tag),
  }
}

// The engine's suggestion prompt (2.1.291), so the empty-box suggestion
// answers as the engine's own would; moved here from suggestion-fallback.
export const PROMPT = `[SUGGESTION MODE: Suggest what the user might naturally type next into Claude Code.]

FIRST: Look at the user's recent messages and original request.

Your job is to predict what THEY would type - not what you think they should do.

THE TEST: Would they think "I was just about to type that"?

EXAMPLES:
User asked "fix the bug and run tests", bug is fixed → "run the tests"
After code written → "try it out"
Claude offers options → suggest the one the user would likely pick, based on conversation
Claude asks to continue → "yes" or "go ahead"
Task complete, obvious follow-up → "commit this" or "push it"
After error or misunderstanding → silence (let them assess/correct)

Be specific: "run the tests" beats "continue".

NEVER SUGGEST:
- Evaluative ("looks good", "thanks")
- Questions ("what about...?")
- Claude-voice ("Let me...", "I'll...", "Here's...")
- New ideas they didn't ask about
- Multiple sentences

Stay silent if the next step isn't obvious from what the user said.

Stay silent if a suggestion could be unsafe or inappropriate, including any sensitive topic (security incidents, credentials, harm, private data). Even when the user is doing legitimate security or cybersecurity work, do not predict potentially unsafe actions.

Format: 2-12 words, match the user's style. Or nothing.

Reply with ONLY the suggestion, no quotes or explanation.`

// /suggest is an explicit ask: the same prompt without its "stay silent when
// the next step isn't obvious" escape, so it answers with a best guess.
export const ON_DEMAND_PROMPT = PROMPT
  .replace("Stay silent if the next step isn't obvious from what the user said.\n\n", '')
  .replace("match the user's style. Or nothing.", "match the user's style. They asked for one: give your best guess.")

const ONE_WORD = new Set([
  'yes', 'yeah', 'yep', 'yea', 'yup', 'sure', 'ok', 'okay', 'push', 'commit',
  'deploy', 'stop', 'continue', 'check', 'exit', 'quit', 'no',
])

const REJECT: RegExp[] = [
  /^done\.?$/i,
  /^(nothing found|nothing to suggest|no suggestion)|\bsilence is\b|\bstay(s|ing)? silent\b|^\W*silence\W*$/i,
  /^(\(.*\)|\[.*\])$/,
  /^(api error:|prompt is too long|request timed out|invalid api key)/i,
  /^\w+:\s/,
  /[.!?]\s+[A-Z]/,
  /[\n*]/,
  /thanks|thank you|looks good|sounds good|that works|great job|nice work/i,
  /^(let me|i'll|i will|here's|here is)\b/i,
]

// The engine's own checks on an empty-box suggestion, so ours reads like one;
// a question only when the person asked for one with /suggest.
export function clean(raw: string, isAsked = false): string | undefined {
  const text = raw
    .trim()
    .replace(/^<(suggestion|response|output|answer|result)>([\s\S]*)<\/\1>$/i, '$2')
    .replace(/^\s*(suggested\s+(response|reply|input|prompt)|suggestion|response|reply|answer|output|result)\s*:\s*/i, '')
    .replace(/^["'](.*)["']$/, '$1')
    .trim()
  const words = text.split(/\s+/).filter(Boolean)

  if (text === '' || text.length >= 100 || words.length > 12) return undefined
  if (words.length < 2 && !text.startsWith('/') && !ONE_WORD.has(text.toLowerCase())) return undefined
  if (REJECT.some(pattern => pattern.test(text))) return undefined
  if (!isAsked && text.endsWith('?')) return undefined
  return text
}

// A suggestion the person saw: in the draft (`rest` after `draft`), or the
// empty box's (`draft` empty). Judged when they send their message.
export type Shown = { kind: 'draft' | 'empty'; draft: string; rest: string; via?: 'tab' }
export type Verdict = 'whole' | 'first word' | 'miss' | 'draft changed'

const flat = (text: string) => text.toLowerCase().replace(/\s+/g, ' ')
const firstWord = (text: string) => (text.trimStart().split(/\s/)[0] ?? '').replace(/[.,;:!?)"'`]+$/, '').toLowerCase()

export function judge(shown: Shown, sent: string): Verdict {
  if (shown.kind === 'draft' && !sent.startsWith(shown.draft)) return 'draft changed'
  const after = shown.kind === 'draft' ? sent.slice(shown.draft.length) : sent
  if (flat(after).startsWith(flat(shown.rest))) return 'whole'
  const word = firstWord(shown.rest)
  return word !== '' && firstWord(after) === word ? 'first word' : 'miss'
}

export type Context = { earlier: string[]; reply: string }

// The suggestion on screen: `rest` drawn after `draft`, the box's text then.
// `canReplace`: a short fill from history a model reply may still replace.
// `by`: the call that drew it while its reply was still streaming in; its
// final reply replaces it, or clears it when that comes to nothing.
type Ghost = { draft: string; rest: string; canReplace?: boolean; by?: AbortController; isOnEdit?: true }

const TAG_BLOCK = /<(system-reminder|command-[\w-]+|local-command-[\w-]+)>[\s\S]*?<\/\1>/g
const NOT_TYPED = /^(<|This session is being continued from a previous conversation|Caveat: The messages below were generated)/

export function readContext(rows: readonly SessionMessage[], limits = TYPING_CONTEXT): Context {
  const earlier = rows
    .filter(row => row.role === 'user' && !row.toolResults?.length)
    .map(row => row.text.replace(TAG_BLOCK, '').trim())
    .filter(text => text !== '' && !NOT_TYPED.test(text))
    .slice(-limits.earlier)
    .map(text => hideSecrets(text).slice(0, limits.earlierChars))
  const last = rows.findLast(row => row.role === 'assistant' && row.text.trim() !== '')
  return { earlier, reply: hideSecrets(last?.text.trim() ?? '').slice(-limits.replyChars) }
}

// The conversation as ⌃G reads it: both sides in order. All the agent wrote
// between two messages of the person counts as one reply, its end kept.
export function conversation(rows: readonly SessionMessage[], hide: (text: string) => string, limits = IMPROVE_CONTEXT): string {
  const turns: { who: 'person' | 'agent'; text: string }[] = []
  for (const row of rows) {
    if (row.role === 'user' && row.toolResults?.length) continue
    const text = (row.role === 'user' ? row.text.replace(TAG_BLOCK, '') : row.text).trim()
    if (text === '' || (row.role === 'user' && NOT_TYPED.test(text))) continue
    const last = turns.at(-1)
    if (row.role === 'assistant' && last?.who === 'agent') last.text += `\n${text}`
    else turns.push({ who: row.role === 'user' ? 'person' : 'agent', text })
  }
  const nth = { person: 0, agent: 0 }
  const kept: string[] = []
  for (const { who, text } of turns.reverse()) {
    nth[who] += 1
    if (nth.person > limits.turns) break
    if (who === 'agent' && nth.agent > limits.agentTurns) continue
    const said = hide(text)
    const cut = who === 'person' ? said.slice(0, limits.personChars) : said.slice(-(nth.agent === 1 ? limits.lastAgentChars : limits.agentChars))
    kept.push(`<${who}>\n${cut}\n</${who}>`)
  }
  return kept.length === 0 ? '' : `<conversation>\n${kept.reverse().join('\n')}\n</conversation>`
}

// What ⌃G sends: the conversation, then the draft.
export const improvePrompt = (rows: readonly SessionMessage[], draft: string, hide: (text: string) => string) =>
  [conversation(rows, hide), `<draft>\n${hide(draft)}\n</draft>`].filter(part => part !== '').join('\n\n')

// An empty context tag left in confused the model, so absent ones are left out.
export function userPrompt(context: Context, draft: string): string {
  return [...contextParts(context), messagePart(draft)].join('\n\n')
}

export function messagePart(draft: string): string {
  const split_ = split(draft)
  const fragment = split_.fragment
  const typed = hideSecrets(split_.base)
  const base = typed.length > MAX_DRAFT_SENT ? `…${typed.slice(-MAX_DRAFT_SENT)}` : typed
  const word = fragment === '' ? '' : `\nThe next word starts with ${JSON.stringify(fragment)}.`
  return `<message>${base}<|cursor|></message>${word}`
}

// The draft up to its last whitespace, and the word being typed after it.
export function split(draft: string): { base: string; fragment: string } {
  const fragment = /\S*$/.exec(draft)?.[0] ?? ''
  return { base: draft.slice(0, draft.length - fragment.length), fragment }
}


function contextParts(context: Context): string[] {
  const parts: string[] = []
  if (context.earlier.length > 0) {
    const list = context.earlier.map((text, i) => `${i + 1}. ${text}`).join('\n')
    parts.push(`<earlier_messages_from_person>\n${list}\n</earlier_messages_from_person>`)
  }
  if (context.reply !== '') parts.push(`<assistant_last_reply>\n${context.reply}\n</assistant_last_reply>`)
  return parts
}

export type History = { style: string; prompts: string[] }

// Typed by hand and safe to suggest again: not a command, a paste, an image
// or a key.
export const isReusable = (text: string) =>
  text !== '' && !/^[/<!]/.test(text) && !text.includes('\n') && !/\[(Pasted|Image)/.test(text) && !SECRET.test(text)

// Prompts typed by hand, newest first, and the style block. A prompt sent
// twice is listed twice (fromHistory counts them) and is one example of style.
// What ⌃G wrote and they sent is not how they type: it teaches no style and
// fills no draft. Known by a number made of the text, so no text is stored.
const REWRITES = 'rewrites'
const REWRITES_KEPT = 500
export function printOf(text: string): number {
  let print = 5381
  for (const char of text.trim().toLowerCase()) print = ((print * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0
  return print
}
async function loadRewrites($: EngineInterface): Promise<number[]> {
  const held = await $.store.get(REWRITES)
  return Array.isArray(held) ? held.filter(print => typeof print === 'number') : []
}

export function readHistory(raw: string, rewrites: readonly number[] = []): History {
  const notTheirs = new Set(rewrites)
  const typed: string[] = []
  for (const line of raw.split('\n')) {
    let display: unknown
    try {
      display = JSON.parse(line).display
    } catch {
      continue
    }
    if (typeof display !== 'string') continue
    const text = display.trim()
    if (!isReusable(text) || notTheirs.has(printOf(text))) continue
    typed.push(text)
  }
  const prompts = typed.reverse()
  const seen = new Set<string>()
  const once = prompts.filter(text => !seen.has(text.toLowerCase()) && seen.add(text.toLowerCase()))
  const examples = once.filter(text => text.length <= STYLE_CHARS).slice(0, STYLE_KEPT).reverse()
  const style = examples.length === 0 ? '' : `<examples_of_messages_they_typed>\n${examples.map(text => `- ${text}`).join('\n')}\n</examples_of_messages_they_typed>`
  return { style, prompts }
}

// The rest of the draft that their past prompts agree on. Until 0.9 it was the
// rest of the newest prompt that began like the draft, from 5 letters on:
// replayed over 360 real sends, 8 in 100 of the words it showed were right,
// and 31 of 499 fills were right to their end. Now a word is shown while
// HISTORY_VOTES past sends and most of those still in the running agree on it
// (57 in 100 words right, 184 of 275 fills right to their end), and one
// prompt alone fills a draft that is HISTORY_SURE long.
export function fromHistory(prompts: readonly string[], draft: string): string | undefined {
  if (draft.trim().length < HISTORY_MIN) return undefined
  const lower = draft.toLowerCase()
  let pool = prompts.filter(text => text.length > draft.length && text.toLowerCase().startsWith(lower))
  const newest = pool[0]
  if (newest === undefined) return undefined
  if (pool.every(text => text.toLowerCase() === newest.toLowerCase()))
    return pool.length >= HISTORY_VOTES || draft.trim().length >= HISTORY_SURE ? whole(newest.slice(draft.length)) : undefined
  let rest = ''
  for (;;) {
    const at = draft.length + rest.length
    // The next word of each, spelled as the newest send that has it.
    const votes = new Map<string, { word: string; count: number }>()
    for (const text of pool) {
      const word = /^\s*\S+/.exec(text.slice(at))?.[0]
      if (word === undefined) continue
      const vote = votes.get(word.toLowerCase()) ?? { word, count: 0 }
      vote.count += 1
      votes.set(word.toLowerCase(), vote)
    }
    const top = [...votes.values()].sort((a, b) => b.count - a.count)[0]
    // A prompt that ended here votes for stopping.
    if (top === undefined || top.count < HISTORY_VOTES || top.count * 2 <= pool.length) break
    rest += top.word
    pool = pool.filter(text => text.slice(at).toLowerCase().startsWith(top.word.toLowerCase()))
  }
  return rest.trim() === '' ? undefined : whole(rest)
}

function cutLong(text: string): string {
  if (text.length <= MAX_SUGGESTION) return text
  const cut = text.slice(0, MAX_SUGGESTION)
  const at = cut.lastIndexOf(' ')
  return at > 0 ? cut.slice(0, at) : cut
}

// Where a long suggestion has said enough: the first sentence end from
// ENOUGH_WORDS on. Undefined while it has not come to one.
const ENOUGH_WORDS = 15
export function enough(text: string): string | undefined {
  let words = 0
  for (const word of text.matchAll(/\S+/g)) {
    words += 1
    if (words >= ENOUGH_WORDS && /[.?!]$/.test(word[0])) return text.slice(0, word.index + word[0].length)
  }
  return undefined
}

// The suggestion as shown: whole thoughts. One that ran into a limit (7% of
// 400 real drafts) goes back to its last break, never ending on "and then we".
const BREAK = /[.?!,]+(?=\s)|\s(?=(?:and|but|so|or|like|because)\s)/g
export function whole(text: string, isCut = false): string {
  const said = enough(text) ?? text
  const kept = cutLong(said)
  if (kept === said && (!isCut || said !== text || /[.?!]$/.test(kept))) return kept
  const at = [...kept.matchAll(BREAK)].filter(match => kept.slice(0, match.index).trim().split(/\s+/).length >= MIN_EARLY_WORDS).pop()
  return at === undefined ? kept : kept.slice(0, at.index + (at[0].trim() === ',' ? 0 : at[0].trimEnd().length))
}

// The model talking about the task instead of doing it ("I cannot complete
// this message..."): seen live on a messy draft, never a continuation.
const COMMENTARY = /^(i (cannot|can't|can not|am unable|'m unable|don't|do not|am not sure|'m not sure)|sorry\b|as an ai\b)|\b(complete|predict|continue) (this|the) (message|text)\b|\b(this|the) (message|text|draft) (appears|seems|is) (to be )?(incomplete|unclear|fragment)|\b(the user'?s?|their) (style|voice|examples?|draft)\b|\bfrom the examples\b|\b(respond to|analy[sz]e) (their|the|this) (message|text|draft)\b|\bcannot determine\b|^(looking at|based on) (the|their|this)\b/i
export const isCommentary = (text: string) => COMMENTARY.test(text.trim())

// What came in of a reply, and what was typed meanwhile, went different ways.
export const isOff = (heard: string, typed: string) => !heard.startsWith(typed) && !typed.startsWith(heard)

// A break this early in a suggestion is no place to end it.
const MIN_EARLY_WORDS = 4
// A reply is drawn while it streams in from this many words on, and grows as
// the rest follows. It was 4 until 0.9: the first words sat unseen for the
// time the next two took to arrive.
const DRAW_FROM_WORDS = 2
// A reply still streaming in: its whole words so far, final once its line ended.
export function parsePartial(raw: string, draft: string): { rest: string; isFinal: boolean } | undefined {
  const isFinal = /\S[^\n]*\n/.test(raw)
  const rest = parseWhole(isFinal ? raw : raw.replace(/\S+$/, ''), draft, !isFinal)
  if (rest === undefined) return undefined
  // Enough said: the rest of the reply need not be read or paid for.
  if (isFinal || enough(rest) !== undefined) return { rest: whole(rest.trimEnd()), isFinal: true }
  return rest.trim().split(/\s+/).length >= DRAW_FROM_WORDS ? { rest: cutLong(rest.trimEnd()), isFinal } : undefined
}

export function parse(raw: string, draft: string, isCut = false): string | undefined {
  const rest = parseWhole(raw, draft)
  return rest === undefined ? undefined : whole(rest, isCut)
}

// "we dont need " answered with "we dont need any of that": the part they
// typed already goes. One word said twice ("fast fast") is how people write.
// Still arriving (`isPartial`), "we dont" is the start of that, not a suggestion.
function afterEcho(text: string, base: string, isPartial: boolean): string {
  const typed = base.trim().toLowerCase().split(/\s+/)
  const said = text.trimEnd().toLowerCase()
  for (let count = Math.min(60, typed.length); count >= 2; count--) {
    const echo = typed.slice(-count).join(' ')
    if (said.startsWith(`${echo} `)) return text.slice(echo.length + 1)
    if (said === echo || (isPartial && echo.startsWith(said))) return ''
  }
  return text
}

function parseWhole(raw: string, draft: string, isPartial = false): string | undefined {
  let text = (raw.replace(/\r/g, '').split('\n').find(line => line.trim() !== '') ?? '').replace(/\s+$/, '')
  if (/^["'`].*["'`]$/.test(text.trim())) text = text.trim().slice(1, -1)
  if (text.trim() === '' || /^none\W*$/i.test(text.trim())) return undefined
  const { base, fragment } = split(draft)
  // The reply starts a word: drop an echo of the draft and any space before it.
  if (base !== '' && text.startsWith(base)) text = text.slice(base.length)
  text = afterEcho(text.replace(/^\s+/, ''), base, isPartial)
  // It must start with the letters being typed, else it guessed another word.
  if (!text.toLowerCase().startsWith(fragment.toLowerCase())) return undefined
  const rest = text.slice(fragment.length)
  if (rest.trim() === '' || isCommentary(text)) return undefined
  return rest
}

function quantile(values: readonly number[], at: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))] ?? 0
}

type Tally = { shown: number; tab: number } & Record<Verdict, number>
const tally = (): Tally => ({ shown: 0, tab: 0, whole: 0, 'first word': 0, miss: 0, 'draft changed': 0 })

// One session's state; the module's variables start over at a reload.
type State = {
  isEnabled: boolean
  isEmptyBox: boolean
  isInteractive: boolean
  isOverLimit: boolean
  model: string
  fallback: string
  shown?: Ghost
  // The longest reply so far for what is on screen: more may land after a key
  // drew its start, and the next key then draws all of it.
  full?: { draft: string; rest: string }
  // The empty box's suggestion: the last one shown, until a turn starts. The
  // box shows it again whenever it is emptied, after a fill as well.
  proposed?: string
  history: History
  isTrailing: boolean
  failStreak: number
  isPaused: boolean
  // Bumped by every key: a debounced ask fires only if no key came since.
  keySeq: number
  improveModel: string
  isImproving: boolean
  // The last ⌃G: pressed again on the text it wrote, it gives the draft back.
  improved?: { original: string; improved: string }
  // A ghost drawn between keys with $.prompt.paint, to clear at the next key.
  hasPaint: boolean
  // Calls on their way, oldest first.
  inflight: { draft: string; controller: AbortController }[]
  // Calls left to spend, as counted at `at`; one comes back every `refillMs`.
  budget: Budget
  refillMs: number
  // No call before `until`; `ms` is the wait a timeout set, 0 once answered.
  hold: { until: number; ms: number }
  isProbing: boolean
  isStalled: boolean
  context?: Promise<Context>
  contextId: number
  // Suggestions seen since the last message sent, judged when one is.
  pending: Shown[]
  score: { draft: Tally; empty: Tally }
  turns: { seq: number; hasEngineProposed: boolean; pending?: { cancel(): void } }
  // The debug log: one JSON line per event, this session's own file.
  log?: { path: string; lines: string[]; isDirty: boolean; part: number }
  stats: {
    asked: number; suggested: number; silent: number; cut: number; timedOut: number; waited: number; failed: number; lastError: string
    answerMs: number[]; taken: number; wordsTaken: number; charsTypedThrough: number
  }
  // What became of the last few asks, for /ahead.
  recent: string[]
}

// The end of a draft, as /ahead lists it.
function tail(text: string): string {
  return JSON.stringify(text.length > 24 ? `…${text.slice(-24)}` : text)
}

function note(s: State, line: string): void {
  s.recent = [...s.recent, line].slice(-RECENT_KEPT)
}

function log(s: State, event: Record<string, unknown>): void {
  if (s.log === undefined) return
  // No key reaches the disk. A dated model id is long enough to pass for one.
  const line = JSON.stringify({ at: new Date().toISOString(), ...event }, (name, value) => (typeof value === 'string' && name !== 'model' ? hideSecrets(value) : value))
  s.log.lines.push(line)
  s.log.isDirty = true
}

async function flush($: EngineInterface, s: State): Promise<void> {
  if (s.log === undefined || !s.log.isDirty) return
  s.log.isDirty = false
  const written = s.log.lines.length
  await $.fs.write(s.log.path, written > 0 ? `${s.log.lines.slice(0, written).join('\n')}\n` : '')
  if (written >= LOG_PART_LINES) {
    s.log.part += 1
    s.log.path = s.log.path.replace(/(-part\d+)?\.jsonl$/, `-part${s.log.part}.jsonl`)
    // Lines logged while the write ran go to the next part.
    s.log.lines = s.log.lines.slice(written)
    s.log.isDirty = s.log.lines.length > 0
  }
}

async function startLog($: EngineInterface, s: State): Promise<void> {
  const home = await claudeDir($)
  if (home === undefined) return
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  s.log = { path: `${home}/prompt-ahead-debug/${stamp}-${Math.random().toString(36).slice(2, 8)}.jsonl`, lines: [], isDirty: false, part: 1 }
  log(s, { event: 'start', model: s.model, draftSystem: SYSTEM, emptyBoxTask: NEXT_TASK })
  $.clock.every(LOG_FLUSH_MS, () => {
    flush($, s).catch(() => undefined)
  })
}

// /ahead clear: empties every debug log, this session's included.
async function clearLogs($: EngineInterface, s: State): Promise<string> {
  const home = await claudeDir($)
  if (s.log !== undefined) s.log.lines = []
  if (home === undefined) return 'No home folder: nothing cleared.'
  const dir = `${home}/prompt-ahead-debug`
  if (!(await $.fs.exists(dir))) return 'No debug logs to clear.'
  const files = (await $.fs.list(dir)).filter(entry => entry.name.endsWith('.jsonl'))
  for (const file of files) await $.fs.write(`${dir}/${file.name}`, '')
  return `Emptied ${files.length} debug log${files.length === 1 ? '' : 's'} in ${dir}.`
}

const ghostOf = (at: number, rest: string) => ({ start: at, end: at, virtualText: rest, dimColor: true })

// Claude Code's own folder: CLAUDE_CONFIG_DIR, else .claude in the home
// folder. USERPROFILE is set on Windows only, where Git Bash's HOME is no
// path the engine can open.
async function claudeDir($: EngineInterface): Promise<string | undefined> {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own) return own
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  return home === undefined ? undefined : `${home}/.claude`
}

function paint(s: State, box: PromptEditResult, rest: string, was?: Ghost): PromptEditResult {
  if (rest === '') return box
  // `isOnEdit`: drawn by the key's own answer, which stands until the next
  // key. Painting over it could draw two, so land and unland leave it be.
  s.shown = { draft: box.text, rest, isOnEdit: true, ...(was?.by !== undefined && { by: was.by }) }
  return { ...box, decorations: [...(box.decorations ?? []), ghostOf(box.text.length, rest)] }
}

// Worth a call: long enough, not a slash command.
// Worth a call: long enough; not a slash command or a shell line (`!`); not
// while a file mention, a path or a link is being typed (the typeahead has
// those, and no model guesses them); never one that holds something like a
// key or a token, which is not sent.
export function isAskable(text: string): boolean {
  if (text.trim().length < MIN_DRAFT || /^\s*[/!]/.test(text)) return false
  const { fragment } = split(text)
  // A run like a key earlier in the draft is hidden (messagePart), not a reason
  // to go quiet: it is a sheet link or an id 97 times in 100.
  return !SECRET.test(fragment) && !/^[@/~.]/.test(fragment) && !fragment.includes('://') && fragment.length <= MAX_FRAGMENT
}

async function loadHistory($: EngineInterface, s: State): Promise<void> {
  try {
    const home = await claudeDir($)
    if (home === undefined) return
    const path = `${home}/history.jsonl`
    if (!(await $.fs.exists(path))) return
    const { size } = await $.fs.stat(path)
    const raw = await $.fs.read(path, { offset: Math.max(0, size - HISTORY_BYTES), length: HISTORY_BYTES })
    s.history = readHistory(raw, await loadRewrites($).catch(() => []))
  } catch {
    // No history: suggestions still come, in a plainer voice.
  }
}

function loadContext($: EngineInterface, s: State): Promise<Context> {
  if (s.context === undefined) {
    const id = s.contextId + 1
    s.contextId = id
    s.context = $.session.messages().then(readContext, () => ({ earlier: [], reply: '' })).then(context => {
      log(s, { event: 'context', id, ...context })
      return context
    })
  }
  return s.context
}

// A call for `a` can still answer `b`: b only adds letters to a's last word,
// and its reply is fitted to what was typed (land).
export const covers = (a: string, b: string) => b.startsWith(a) && !/\s/.test(b.slice(a.length))

export type Budget = { left: number; at: number }

// The budget at `now`: what was left, and what came back since it was counted.
export function refilled(budget: Budget, now: number, refillMs: number): Budget {
  return { left: Math.min(BUDGET, budget.left + Math.max(0, now - budget.at) / refillMs), at: now }
}

// Spends one call and answers 0, or answers how long until one may go: the
// rest of a hold, or the time the budget needs. A typed space (`isEager`)
// never spends from the reserve.
function spend(s: State, now: number, isEager: boolean): number {
  if (now < s.hold.until) return s.hold.until - now
  // After a timeout one call goes to see whether the API is back; the rest
  // wait for what becomes of it (ask clears `isProbing` when it ends).
  if (s.isProbing) return TIMEOUT_MS
  s.budget = refilled(s.budget, now, s.refillMs)
  const floor = isEager ? RESERVE + 1 : 1
  if (s.budget.left < floor) return Math.ceil((floor - s.budget.left) * s.refillMs)
  s.budget.left -= 1
  s.isProbing = s.hold.ms > 0
  return 0
}

// A call timed out: wait before the next, twice as long each time in a row.
// Calls sent together time out together, and count as one.
function stalled($: EngineInterface, s: State, now: number): void {
  if (now < s.hold.until && s.hold.ms > 0) return
  const ms = Math.min(HOLD_MAX_MS, s.hold.ms === 0 ? HOLD_MS : s.hold.ms * 2)
  s.hold = { until: now + ms, ms }
  log(s, { event: 'hold', ms, why: 'timed out' })
  if (ms === HOLD_MS || s.isStalled) return
  s.isStalled = true
  void $.ui.toast('prompt-ahead: the API is not answering, so suggestions wait and try again now and then')
}

// An answer came: the API is back, or slow enough to leave alone for a moment.
function answered(s: State, now: number, ms: number): void {
  s.isStalled = false
  s.hold = { until: ms >= SLOW_MS ? now + SLOW_HOLD_MS : 0, ms: 0 }
  if (ms >= SLOW_MS) log(s, { event: 'hold', ms: SLOW_HOLD_MS, why: `answered in ${ms} ms` })
}

// When to ask: at once after a typed space while the budget has calls to
// spare, else once keys pause for DEBOUNCE_MS. A burst of keys costs one call,
// not one per key; a held Backspace crosses spaces too, so a deletion always
// waits for the pause.
function schedule($: EngineInterface, s: State, draft: string, isDeletion: boolean): void {
  const seq = s.keySeq
  const oncePaused = () => void $.clock.after(DEBOUNCE_MS, () => {
    if (seq === s.keySeq) askIfNeeded($, s).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
  })
  if (isDeletion || split(draft).fragment !== '') return oncePaused()
  // The key's own answer does not wait for the clock.
  $.clock.now().then(now => startAsk($, s, draft, now, true), () => false).then(isSent => {
    if (!isSent) oncePaused()
  }).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
}

// Asks for the box as it stands, unless it is drawn, covered or not askable.
async function askIfNeeded($: EngineInterface, s: State): Promise<void> {
  const box = await $.prompt.read()
  if (!s.isEnabled || !s.isInteractive || s.isOverLimit || s.isImproving) return
  // Drawn already, unless it is a short guess from history the model may beat.
  const isDrawn = s.shown?.draft === box.text && !s.shown.canReplace
  if (box.cursor !== box.text.length || isDrawn || !isAskable(box.text)) return
  startAsk($, s, box.text, await $.clock.now())
}

// Sends a call for `draft`, unless one on its way covers it, or MAX_INFLIGHT
// are on their way or the budget is spent: then the box is looked at again,
// after TRAIL_MS or once a call may go. Calls are never cut to make room: one
// that lands late can still fit what was typed. False only for a typed space
// the budget has no spare call for: that one waits for a pause.
function startAsk($: EngineInterface, s: State, draft: string, now: number, isEager = false): boolean {
  if (s.isPaused) return true
  if (s.inflight.some(entry => covers(entry.draft, draft))) return true
  if (s.inflight.length >= MAX_INFLIGHT) {
    trail($, s)
    return true
  }
  const wait = spend(s, now, isEager)
  if (wait > 0) {
    if (isEager) return false
    s.stats.waited += 1
    trail($, s, wait)
    return true
  }
  const controller = new AbortController()
  s.inflight = [...s.inflight, { draft, controller }]
  $.clock.after(0, () => {
    ask($, s, draft, controller)
      // Nothing usable for `draft`: take back an early drawing, and the box
      // may have moved on meanwhile.
      .then(async rest => {
        if (rest !== undefined) return land($, s, draft, rest)
        await unland($, s, controller)
        // Cut by a key: that key has scheduled its own ask. Asking here too
        // sent one call per key while Backspace was held.
        if (controller.signal.aborted) return
        return recheck($, s, draft)
      })
      .catch(error => {
        s.stats.lastError = String(error)
        failed($, s)
        $.ui.log(`prompt-ahead: ${String(error)}`)
      })
  })
  return true
}

// A model that keeps failing (no access, an outage): stop asking for a while
// instead of failing at every word, and say so once.
function failed($: EngineInterface, s: State): void {
  s.failStreak += 1
  if (s.failStreak < FAILS_TO_PAUSE || s.isPaused) return
  s.failStreak = 0
  s.isPaused = true
  void $.ui.toast(`prompt-ahead: suggestions paused for a minute, the model keeps failing (${s.stats.lastError})`)
  $.clock.after(PAUSE_MS, () => {
    s.isPaused = false
  })
}

async function recheck($: EngineInterface, s: State, draft: string): Promise<void> {
  const box = await $.prompt.read()
  if (box.text !== draft) await askIfNeeded($, s)
}

function trail($: EngineInterface, s: State, ms = TRAIL_MS): void {
  if (s.isTrailing) return
  s.isTrailing = true
  $.clock.after(ms, () => {
    s.isTrailing = false
    askIfNeeded($, s).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
  })
}

// Cuts the calls whose text the box no longer extends, and forgets them now.
function cutStale(s: State, text: string): void {
  for (const entry of s.inflight) if (!text.startsWith(entry.draft)) entry.controller.abort()
  s.inflight = s.inflight.filter(entry => text.startsWith(entry.draft))
}

// A reply for `draft` landed: draw what is left of it after what was typed
// since, or ask again for the box as it stands when it no longer fits.
// `by` set: a reply still streaming in, drawn early and quietly.
async function land($: EngineInterface, s: State, draft: string, rest: string, by?: AbortController): Promise<void> {
  const seq = s.keySeq
  const box = await $.prompt.read()
  const isAtEnd = box.cursor === box.text.length
  const typed = box.text.startsWith(draft) ? box.text.slice(draft.length) : undefined
  const fits = isAtEnd && typed !== undefined && rest.startsWith(typed) && rest.length > typed.length
  if (by !== undefined && !fits) return
  if (!fits) {
    log(s, { event: 'late', draft, suggestion: rest, now: box.text })
    note(s, `${tail(draft)}: ${JSON.stringify(rest)} no longer fits ${tail(box.text)}`)
    if (s.shown === undefined) await askIfNeeded($, s)
    return
  }
  const left = rest.slice((typed ?? '').length)
  const shown = s.shown
  if (shown === undefined || shown.draft !== box.text || left.startsWith(shown.rest)) s.full = { draft, rest }
  // Another reply already drew one for this text: keep it, no flicker. A
  // guess from history, or a reply still streaming in, gives way.
  const isOurs = by !== undefined ? shown?.by === by : shown?.by !== undefined
  if (shown !== undefined && shown.draft === box.text && (shown.isOnEdit || shown.rest === left || !(shown.canReplace || isOurs))) {
    // The streamed drawing stands: it is now the final one.
    if (by === undefined && shown.by !== undefined) {
      s.shown = { draft: shown.draft, rest: shown.rest, ...(shown.isOnEdit && { isOnEdit: true }) }
      sawSuggestion(s, { kind: 'draft', draft: box.text, rest: shown.rest })
    }
    return
  }
  const { isPainted } = await $.prompt.paint({ text: box.text, decorations: [ghostOf(box.text.length, left)] })
  if (!isPainted) return
  s.hasPaint = true
  // A key came while it was painted: that key's answer owns the screen now.
  if (seq !== s.keySeq) return
  s.shown = { draft: box.text, rest: left, ...(by !== undefined && { by }) }
  if (by === undefined) sawSuggestion(s, { kind: 'draft', draft: box.text, rest: left })
}

// The streamed reply came to nothing: take back what it drew early.
async function unland($: EngineInterface, s: State, by: AbortController): Promise<void> {
  if (s.shown?.by !== by || s.shown.isOnEdit) return
  s.shown = undefined
  await $.prompt.paint({ decorations: [] })
}

function sawSuggestion(s: State, shown: Shown): void {
  s.pending.push(shown)
  s.score[shown.kind].shown += 1
}

// The person's own past prompts lead the message, then the conversation,
// both marked for the prompt cache: the first changes never in a session,
// the second once a turn, so a call pays in full only for the draft (Haiku
// caches from 4,096 tokens; STYLE_KEPT keeps the first block over that).
// What the prompt cache did for a call, for the debug log.
const cacheOf = (reply: Reply) => ('usage' in reply ? { read: reply.usage.cache_read_input_tokens ?? 0, wrote: reply.usage.cache_creation_input_tokens ?? 0, fresh: reply.usage.input_tokens } : 'early')

// A reply read to its end, or cut once `onText` had all it needed.
type Reply = ModelCompleteResult | { isAnswered: true; text: string; isEarly: true }

// The rest of a reply nobody waits for: read to its end and dropped.
async function drain(pieces: AsyncIterator<unknown>): Promise<void> {
  try {
    while (!(await pieces.next()).done);
  } catch {
    // What failed was not wanted.
  }
}

// No call is ever cancelled on the wire. Until 0.9 a reply was dropped the
// moment enough of it was heard, and a call was cut when typing left it
// behind: 85 in 100 requests ended cancelled by this module, a hundred a
// minute while typing fast, the same bursts the account's stalls followed
// (see BUDGET). A reply's rest costs a few tokens; a stall costs minutes.
async function complete($: EngineInterface, s: State, prompt: string, system = SYSTEM, maxTokens = MAX_TOKENS, context = '', onText?: (text: string) => Promise<boolean>, timeoutMs = TIMEOUT_MS): Promise<Reply> {
  const blocks: ModelTextBlock[] = [
    ...(s.history.style === '' ? [] : [{ text: `${s.history.style}\n\n`, cache: true as const }]),
    ...(context === '' ? [] : [{ text: `${context}\n\n`, cache: true as const }]),
    { text: prompt },
  ]
  const request = { system, prompt: blocks, maxTokens, timeoutMs }
  const canFallBack = s.fallback !== '' && s.model !== s.fallback
  // Streamed: `onText` sees the reply grow and says when it has enough. The
  // reply is answered then, and its rest read on behind it.
  const send = async (model: string): Promise<Reply> => {
    if (onText === undefined) return $.model.complete({ model, ...request })
    const stream = $.model.stream({ model, ...request })
    // A throw in the loop rejects `result` unheard.
    stream.result.catch(() => undefined)
    const pieces = stream[Symbol.asyncIterator]()
    let text = ''
    for (let piece = await pieces.next(); !piece.done; piece = await pieces.next()) {
      text += piece.value.text
      if (await onText(text)) {
        void drain(pieces)
        return { isAnswered: true, text, isEarly: true }
      }
    }
    return stream.result
  }
  try {
    const reply = await send(s.model)
    const isRefused = !reply.isAnswered && reply.reason === 'api-error' && reply.error === 'model_not_found'
    if (!isRefused || !canFallBack) return reply
  } catch (error) {
    // The engine refuses to send for a model it blocks; it rejects then.
    if (!canFallBack) throw error
  }
  void $.ui.toast(`prompt-ahead: ${s.model} was refused, suggesting with ${s.fallback} for the rest of this session`)
  s.model = s.fallback
  return send(s.model)
}

async function ask($: EngineInterface, s: State, draft: string, controller: AbortController): Promise<string | undefined> {
  try {
    const context = await loadContext($, s)
    const contextId = s.contextId
    const shared = contextParts(context).join('\n\n')
    const startedAt = await $.clock.now()
    let drawn = ''
    const reply = await complete($, s, messagePart(draft), SYSTEM, MAX_TOKENS, shared, async text => {
      // Typing left this call behind (cutStale): nothing of it is wanted.
      if (controller.signal.aborted) return true
      // Their letters since rule it out already: stop, and ask for the box as
      // it stands now instead of hearing the rest.
      const heard = parseWhole(text.replace(/\S+$/, ''), draft, true)
      if (heard !== undefined) {
        const now = (await $.prompt.read()).text
        if (isOff(heard, now.startsWith(draft) ? now.slice(draft.length) : '')) return true
      }
      const part = parsePartial(text, draft)
      if (part === undefined || part.isFinal) return part !== undefined
      if (part.rest !== drawn) {
        drawn = part.rest
        await land($, s, draft, part.rest, controller)
      }
      return false
    })
    s.stats.asked += 1
    const ms = (await $.clock.now()) - startedAt
    if (controller.signal.aborted) {
      // Left behind by typing: what became of it still says how the API is.
      if (reply.isAnswered) answered(s, startedAt + ms, ms)
      else if (reply.reason === 'aborted') stalled($, s, startedAt + ms)
      s.stats.cut += 1
      log(s, { event: 'ask', context: contextId, model: s.model, draft, cut: true, ms })
      note(s, `${tail(draft)} → left behind by typing after ${ms} ms`)
      return undefined
    }
    if (reply.isAnswered) {
      s.failStreak = 0
      answered(s, startedAt + ms, ms)
      s.stats.answerMs = [...s.stats.answerMs, ms].slice(-ANSWERS_KEPT)
      const rest = parse(reply.text, draft, 'usage' in reply && reply.usage.output_tokens >= MAX_TOKENS)
      log(s, { event: 'ask', context: contextId, model: s.model, draft, reply: reply.text, suggestion: rest ?? null, ms, cache: cacheOf(reply) })
      if (rest === undefined) {
        s.stats.silent += 1
        const said = reply.text.trim()
        note(s, `${tail(draft)} → ${said.toUpperCase() === 'NONE' ? 'NONE' : `nothing usable in ${JSON.stringify(said.slice(0, 60))}`}, ${ms} ms`)
      } else {
        s.stats.suggested += 1
        note(s, `${tail(draft)} → ${JSON.stringify(rest)}, ${ms} ms`)
      }
      return rest
    }
    if (reply.reason === 'aborted') {
      // Nobody cut it (that is seen above): its time ran out.
      s.stats.timedOut += 1
      log(s, { event: 'ask', context: contextId, model: s.model, draft, timeout: true, ms })
      note(s, `${tail(draft)} → no answer in ${ms} ms`)
      stalled($, s, startedAt + ms)
    } else {
      s.stats.failed += 1
      s.stats.lastError = reply.reason === 'api-error' ? `${reply.error} ${reply.status ?? ''}`.trim() : reply.reason
      log(s, { event: 'ask', context: contextId, model: s.model, draft, failed: s.stats.lastError, ms })
      note(s, `${tail(draft)} → failed: ${s.stats.lastError}`)
      failed($, s)
    }
    return undefined
  } finally {
    s.isProbing = false
    s.inflight = s.inflight.filter(entry => entry.controller !== controller)
  }
}

function markTaken(s: State, kind: Shown['kind'], draft: string, rest: string): void {
  const shown = s.pending.findLast(entry => entry.kind === kind && entry.draft === draft && entry.rest === rest)
  if (shown === undefined || shown.via === 'tab') return
  shown.via = 'tab'
  s.score[kind].tab += 1
}

// Tab, through the keybinding: the suggestion on screen goes into the box.
async function take($: EngineInterface, s: State): Promise<void> {
  const box = await $.prompt.read()
  const ghost = s.shown
  // Tab takes the whole suggestion (one word at a time was tried and dropped).
  if (ghost !== undefined && box.text === ghost.draft && box.cursor === box.text.length) {
    const { isFilled, refusal } = await $.prompt.fill({ text: ghost.rest, mode: 'insert' })
    note(s, isFilled ? `Tab: took ${JSON.stringify(ghost.rest)}` : `Tab: the box refused it (${refusal ?? 'a hook'})`)
    // Refused: the ghost is still drawn, so a second Tab can still take it.
    if (!isFilled) return
    if (s.shown === ghost) s.shown = undefined
    log(s, { event: 'tab', kind: 'draft', draft: ghost.draft, suggestion: ghost.rest })
    markTaken(s, 'draft', ghost.draft, ghost.rest)
    s.stats.taken += 1
    s.stats.wordsTaken += ghost.rest.trim().split(/\s+/).length
    // What comes after it, without waiting for a key.
    const after = ghost.draft + ghost.rest
    if (isAskable(after)) startAsk($, s, after, await $.clock.now())
    return
  }
  // The binding takes Tab before the editor can take the empty box's
  // suggestion, so this puts that suggestion in the box as Tab would.
  if (box.text === '' && s.proposed !== undefined) {
    const { isFilled, refusal } = await $.prompt.fill({ text: s.proposed })
    note(s, isFilled ? `Tab: filled the empty-box suggestion ${tail(s.proposed)}` : `Tab: the box refused the empty-box suggestion (${refusal ?? 'a hook'})`)
    if (!isFilled) return
    log(s, { event: 'tab', kind: 'empty', suggestion: s.proposed })
    markTaken(s, 'empty', '', s.proposed)
    return
  }
  const had = ghost !== undefined ? `a suggestion for ${tail(ghost.draft)}` : 'no suggestion'
  note(s, `Tab: nothing to take (box ${tail(box.text)}, ${had}, ${s.proposed === undefined ? 'no' : 'an'} empty-box suggestion)`)
}

// Our own proposal skips our prompt.suggest hook, so it is recorded here.
async function propose($: EngineInterface, s: State, text: string, source: string, ms: number): Promise<boolean> {
  const { isShown } = await $.prompt.suggest({ text })
  log(s, { event: 'empty-box', source, suggestion: text, shown: isShown, ms })
  note(s, `empty-box suggestion ${tail(text)} from ${source}, ${ms} ms: ${isShown ? 'shown' : 'not shown'}`)
  if (isShown) {
    s.proposed = text
    sawSuggestion(s, { kind: 'empty', draft: '', rest: text })
  }
  return isShown
}

// Still the turn it was scheduled for, and the engine still silent.
function isStillSkipped(s: State, seq: number): boolean {
  return seq === s.turns.seq && !s.turns.hasEngineProposed
}

// After a turn: the empty box's suggestion, from a fork of the conversation.
async function suggestAfterTurn($: EngineInterface, s: State, seq: number): Promise<void> {
  const skip = (why: string) => {
    log(s, { event: 'empty-box', source: 'after a turn', skipped: why })
    note(s, `empty-box suggestion skipped: ${why}`)
  }
  if (!isStillSkipped(s, seq)) return skip('a newer turn or the engine answered')
  if ((await $.prompt.read()).text !== '') return skip('the box holds text')
  // Past 100% the session runs on usage credits: the engine holds back there.
  const { rateLimits } = await $.session.usage()
  if (rateLimits.some(window => window.percentUsed >= 100)) return skip('a rate limit is at 100%')
  const startedAt = await $.clock.now()
  const context = await loadContext($, s)
  const shared = contextParts(context).join('\n\n')
  if (!isAsking(context.reply)) {
    if (!s.isEnabled) return skip('the reply asks nothing')
    // No guess worth showing, but the call still writes this turn's context
    // to the cache the calls while typing read: one token of output.
    const warm = await complete($, s, NEXT_TASK, SYSTEM, 1, shared, undefined, NEXT_TIMEOUT_MS)
    log(s, { event: 'empty-box-call', ms: (await $.clock.now()) - startedAt, cache: cacheOf(warm), warmOnly: true })
    return skip('the reply asks nothing, so no guess is shown (the cache is warmed)')
  }
  const reply = await complete($, s, NEXT_TASK, SYSTEM, NEXT_MAX_TOKENS, shared, undefined, NEXT_TIMEOUT_MS)
  const ms = (await $.clock.now()) - startedAt
  if (!reply.isAnswered) return skip(`no answer (${reply.reason})`)
  if (!isStillSkipped(s, seq)) return skip('a newer turn started')
  // A question is fine: this person often asks one next.
  const text = clean(reply.text, true)
  if (text === undefined) {
    log(s, { event: 'empty-box', source: 'after a turn', reply: reply.text, suggestion: null, ms })
    return
  }
  log(s, { event: 'empty-box-call', ms, cache: cacheOf(reply) })
  await propose($, s, text, 'after a turn', ms)
}

type RewriteRequest = { system: string; prompt: string; maxTokens: number; timeoutMs: number; effort: 'low' }

// The chosen model, raced by the fast one when it fails, or when nothing of
// its reply has come after IMPROVE_HEDGE_MS. Timed to the first words, not the
// last: a full rewrite takes several seconds to write, and a race to the
// finish would hand most drafts to the weaker model. A reply that has begun is
// heard out. The first whole answer wins and the other call is cancelled; with
// both failed, the last. `onText` hears each reply grow.
async function rewrite($: EngineInterface, model: string, request: RewriteRequest, onText: (text: string) => void): Promise<ModelCompleteResult> {
  const controllers: AbortController[] = []
  const send = async (name: string, onBegin?: () => void): Promise<ModelCompleteResult> => {
    const controller = new AbortController()
    controllers.push(controller)
    const stream = $.model.stream({ model: name, ...request }, { signal: controller.signal })
    stream.result.catch(() => undefined)
    let text = ''
    for await (const piece of stream) {
      if (text === '') onBegin?.()
      text += piece.text
      onText(text)
    }
    return stream.result
  }
  try {
    if (model === DEFAULT_IMPROVE_MODEL) return await send(model)
    let begin = () => undefined as void
    const begun = new Promise<'begun'>(resolve => {
      begin = () => resolve('begun')
    })
    const first = send(model, begin)
    const slow = new Promise<'slow'>(resolve => $.clock.after(IMPROVE_HEDGE_MS, () => resolve('slow')))
    const early = await Promise.race([first.catch(() => undefined), begun, slow])
    if (early === 'begun') {
      const reply = await first.catch(() => undefined)
      return reply?.isAnswered ? reply : await send(DEFAULT_IMPROVE_MODEL)
    }
    if (early !== 'slow' && early?.isAnswered) return early
    const racers = [...(early === 'slow' ? [first] : []), send(DEFAULT_IMPROVE_MODEL)]
    return await new Promise<ModelCompleteResult>((resolve, reject) => {
      let left = racers.length
      for (const racer of racers) racer.then(
        reply => { if (reply.isAnswered || --left === 0) resolve(reply) },
        error => { if (--left === 0) reject(error) },
      )
    })
  } finally {
    for (const controller of controllers) controller.abort()
  }
}

// ⌃G: rewrites the draft into a better prompt, in place. Pressed again on the
// text it wrote, it puts the draft back.
async function improve($: EngineInterface, s: State): Promise<void> {
  if (s.isImproving) return void $.ui.toast('prompt-ahead: still improving, the rewrite lands in the box when it is ready')
  const box = await $.prompt.read()
  if (s.improved !== undefined && box.text === s.improved.improved) {
    const { isFilled } = await $.prompt.fill({ text: s.improved.original })
    if (isFilled) void $.ui.toast('prompt-ahead: your draft is back')
    s.improved = undefined
    return
  }
  const draft = box.text.trim()
  if (draft === '') return void $.ui.toast('prompt-ahead: type a prompt first, then ⌃G improves it')
  if (isOnlyAttachments(draft)) return void $.ui.toast('prompt-ahead: ⌃G cannot see inside a paste or an image. Say what to do with it, or paste the text a second time to open it up, then press ⌃G again')
  s.isImproving = true
  for (const entry of s.inflight) entry.controller.abort()
  // A hold: the calls while typing found the API slow or silent just now.
  void $.ui.status((await $.clock.now()) < s.hold.until ? '✦ improving your prompt… (the API is slow right now)' : '✦ improving your prompt…')
  try {
    const keys = standIns()
    const prompt = improvePrompt(await $.session.messages().catch(() => []), draft, keys.hide)
    const startedAt = await $.clock.now()
    const request: RewriteRequest = { system: IMPROVE_SYSTEM, prompt, maxTokens: IMPROVE_MAX_TOKENS, timeoutMs: IMPROVE_TIMEOUT_MS, ...IMPROVE_EFFORT }
    // The status line counts the words as they come: it is seen to be working.
    let told = 0
    const reply = await rewrite($, s.improveModel, request, text => {
      const words = text.trim().split(/\s+/).length
      if (words < told + 6) return
      told = words
      void $.ui.status(`✦ improving your prompt… ${words} words`)
    })
    const ms = (await $.clock.now()) - startedAt
    if (!reply.isAnswered) {
      const why = reply.reason === 'api-error' ? `${reply.error} ${reply.status ?? ''}`.trim() : reply.reason === 'aborted' ? `no answer in ${Math.round(ms / 1000)} s` : reply.reason
      log(s, { event: 'improve', draft, failed: why, ms })
      return void $.ui.toast(`prompt-ahead: could not improve it (${why}). Your draft is as you left it, ⌃G tries again`)
    }
    // No em or en dashes, held even when the model slips.
    const said = plainDashes(reply.text.trim())
    const text = said === '' ? '' : keys.show(keepTags(keys.hide(draft), said))
    log(s, { event: 'improve', model: reply.model, draft, improved: text, ms })
    if (reply.usage.output_tokens >= IMPROVE_MAX_TOKENS)
      return void $.ui.toast('prompt-ahead: the draft is too long to rewrite whole, so it was left as it is')
    if (text === '' || isNotRewrite(draft, text))
      return void $.ui.toast('prompt-ahead: the model answered instead of rewriting, so your draft was left as it is')
    if ((await $.prompt.read()).text !== box.text)
      return void $.ui.toast('prompt-ahead: you changed the draft meanwhile, so it was left as it is')
    const { isFilled } = await $.prompt.fill({ text })
    if (!isFilled) return void $.ui.toast('prompt-ahead: the prompt box refused the improved text')
    s.improved = { original: box.text, improved: text }
    void $.ui.toast(`prompt-ahead: prompt improved in ${(ms / 1000).toFixed(1)} s · ⌃G again gives your draft back`)
  } finally {
    s.isImproving = false
    void $.ui.status(undefined)
  }
}

// What the /suggest toast says when nothing can be shown.
function whyNone(reply: ModelForkResult): string {
  if (reply.isAnswered) return `the reply was not a prompt (${JSON.stringify(reply.text.trim().slice(0, 60))})`
  if (reply.reason === 'nothing-to-fork') return 'nothing to fork yet, send a message first'
  if (reply.reason === 'api-error') return `api error ${`${reply.error} ${reply.status ?? ''}`.trim()}`
  return reply.reason === 'empty-reply' ? 'the model replied with nothing' : 'cut short'
}

async function suggestNow($: EngineInterface, s: State): Promise<void> {
  void $.ui.status('suggesting…')
  try {
    const startedAt = await $.clock.now()
    const reply = await $.model.fork({ prompt: ON_DEMAND_PROMPT })
    const ms = (await $.clock.now()) - startedAt
    const text = reply.isAnswered ? clean(reply.text, true) : undefined
    if (text === undefined) {
      const why = whyNone(reply)
      log(s, { event: 'empty-box', source: '/suggest', reply: reply.isAnswered ? reply.text : null, suggestion: null, why, ms })
      void $.ui.toast(`No suggestion: ${why}`)
      return
    }
    // The box holds text or a turn runs: show it where it can still be read.
    if (!(await propose($, s, text, '/suggest', ms))) void $.ui.toast(`Suggestion: ${text}`)
  } finally {
    void $.ui.status(undefined)
  }
}

function judgeSent(s: State, sent: string): void {
  if (s.pending.length === 0) return
  const verdicts = s.pending.map(shown => {
    const verdict = judge(shown, sent)
    s.score[shown.kind][verdict] += 1
    return { ...shown, verdict }
  })
  log(s, { event: 'sent', text: sent, suggestions: verdicts })
  s.pending = []
}

function rates(name: string, t: Tally): string {
  if (t.shown === 0) return `  ${name}: none shown yet`
  return `  ${name}: ${t.shown} shown, ${t.tab} taken with Tab; against what you sent: ${t.whole} whole right, ${t['first word']} first word only, ${t.miss} missed, ${t['draft changed']} draft changed`
}

function report(s: State, now: number): string {
  const { stats } = s
  const lines = [s.isEnabled ? `suggesting with ${s.model} while you type.` : 'off while you type: turn it on with /config, under "Suggest while typing".']
  lines.push(`Asked ${stats.asked} times: ${stats.suggested} suggestions, ${stats.silent} NONE, ${stats.cut} left behind by typing, ${stats.timedOut} unanswered, ${stats.failed} failed${stats.lastError ? ` (last: ${stats.lastError})` : ''}.`)
  const budget = refilled(s.budget, now, s.refillMs)
  lines.push(`Call budget: ${Math.floor(budget.left)} of ${BUDGET} left, one back every ${(s.refillMs / 1000).toFixed(1)} s; ${stats.waited} asks waited for it.`)
  if (now < s.hold.until) lines.push(`Waiting ${Math.ceil((s.hold.until - now) / 1000)} s before the next call: the API ${s.hold.ms > 0 ? 'did not answer' : 'answered slowly'}.`)
  if (stats.answerMs.length > 0)
    lines.push(`Answer time: median ${quantile(stats.answerMs, 0.5)} ms, slowest 10% from ${quantile(stats.answerMs, 0.9)} ms (last ${stats.answerMs.length} answers).`)
  lines.push(`Typed through: ${stats.charsTypedThrough} characters.`)
  lines.push('Hit rates this session:', rates('in the draft', s.score.draft), rates('empty box', s.score.empty))
  lines.push(s.log !== undefined ? `Debug log: ${s.log.path} (/ahead clear empties all of them)` : 'Debug log: off (turn on "Debug log" in /config)')
  if (s.isOverLimit) lines.push('Paused: a rate limit window is at 100%.')
  if (s.recent.length > 0) lines.push('Last events, newest last:', ...s.recent.map(line => `  ${line}`))
  return lines.join('\n')
}

export const register: Register = (on, options) => {
  const s: State = {
    isEnabled: options.enabled !== false,
    isEmptyBox: options.emptyBox !== false,
    isInteractive: true,
    isOverLimit: false,
    model: String(options.model || DEFAULT_MODEL),
    // Unset: the manifest's default; set to empty: no fallback.
    fallback: String(options.fallbackModel ?? DEFAULT_FALLBACK),
    contextId: 0,
    history: { style: '', prompts: [] },
    inflight: [],
    budget: { left: BUDGET, at: 0 },
    refillMs: 60_000 / Math.min(90, Math.max(6, Number(options.callsPerMinute) || DEFAULT_CALLS_PER_MINUTE)),
    hold: { until: 0, ms: 0 },
    isProbing: false,
    isStalled: false,
    isTrailing: false,
    failStreak: 0,
    isPaused: false,
    keySeq: 0,
    improveModel: String(options.improveModel || DEFAULT_IMPROVE_MODEL),
    isImproving: false,
    hasPaint: false,
    pending: [],
    score: { draft: tally(), empty: tally() },
    turns: { seq: 0, hasEngineProposed: false },
    stats: { asked: 0, suggested: 0, silent: 0, cut: 0, timedOut: 0, waited: 0, failed: 0, lastError: '', answerMs: [], taken: 0, wordsTaken: 0, charsTypedThrough: 0 },
    recent: [],
  }

  on('session.start', async ($, e, next) => {
    s.isInteractive = e.isInteractive
    s.context = undefined
    await $.command.register({ name: COMMAND, description: 'How prompt-ahead suggestions are doing; /ahead clear empties the debug logs', argumentHint: '[clear]' })
    await $.command.register({ name: TAKE, description: 'Take the suggestion shown in the prompt box (bound to Tab)', immediate: true })
    await $.command.register({ name: SUGGEST, description: 'Suggest the next prompt now, in the prompt box' })
    await $.command.register({ name: IMPROVE, description: 'Rewrite the draft into a better prompt (bound to ⌃G); again to undo', immediate: true })
    if (options.debug === true && e.isInteractive) await startLog($, s)
    // Read ahead, so the first key of the session does not wait for them.
    if (e.isInteractive && (s.isEnabled || s.isEmptyBox)) {
      void loadHistory($, s)
      void loadContext($, s)
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    if (e.args.trim() === 'clear') return { text: await clearLogs($, s) }
    return { text: report(s, await $.clock.now()) }
  })

  // Silent: what it does lands in the prompt box.
  on('command.run', { command: TAKE }, async $ => {
    await take($, s)
    return {}
  })

  // ⌃G, through the keybinding. Answered at once; the rewrite lands in the box.
  on('command.run', { command: IMPROVE }, $ => {
    $.clock.after(0, () => {
      improve($, s).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
    })
    return {}
  })

  // Answered at once and silently: the fork takes seconds, and its result
  // lands in the prompt box, not the transcript.
  on('command.run', { command: SUGGEST }, $ => {
    $.clock.after(0, () => {
      suggestNow($, s).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
    })
    return {}
  }).catch(() => ({ text: 'prompt-ahead: /suggest could not start' }))

  // Another plugin's or the engine's empty-box suggestion.
  on('prompt.suggest', async ($, e, next) => {
    if (e.origin.kind === 'suggestion') s.turns.hasEngineProposed = true
    const result = await next(e)
    const source = e.origin.kind === 'plugin' ? e.origin.name : e.origin.kind
    log(s, { event: 'empty-box', source, suggestion: e.text, shown: result.isShown })
    note(s, `empty-box suggestion ${tail(e.text)} from ${source}: ${result.isShown ? 'shown' : 'not shown'}`)
    if (result.isShown) {
      s.proposed = e.text
      sawSuggestion(s, { kind: 'empty', draft: '', rest: e.text })
    }
    return result
  })

  // What the person sends judges every suggestion they saw for it.
  on('prompt.submit', async ($, e, next) => {
    // Not a scheduled prompt, a notification or another agent's message.
    const isTheirs = (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && e.isMeta !== true
    if (isTheirs && e.command === undefined && e.text.trim() !== '') {
      judgeSent(s, e.text)
      const text = e.text.trim()
      if (s.improved !== undefined && text === s.improved.improved.trim()) {
        const print = printOf(text)
        loadRewrites($).then(held => $.store.set(REWRITES, [...held, print].slice(-REWRITES_KEPT))).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
      } else if (isReusable(text)) s.history.prompts = [text, ...s.history.prompts]
    }
    return next(e)
  })

  // /clear, /resume, /branch, /rewind: another conversation, so nothing of the
  // last one may be suggested from or sent.
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    if (result.id === undefined) return result
    for (const entry of s.inflight) entry.controller.abort()
    s.inflight = []
    s.turns.pending?.cancel()
    s.turns = { seq: s.turns.seq + 1, hasEngineProposed: false }
    s.context = s.shown = s.full = s.proposed = s.improved = undefined
    s.pending = []
    return result
  })

  // A turn clears the empty box's suggestion; a new one comes after it. An
  // agent's turn is not the person's.
  on('turn.start', ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    s.context = undefined
    s.proposed = undefined
    s.turns.seq += 1
    s.turns.hasEngineProposed = false
    s.turns.pending?.cancel()
    s.turns.pending = undefined
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    s.context = undefined
    if (s.isInteractive) void loadContext($, s)
    if (!s.isEmptyBox || !s.isInteractive || e.reason !== 'answer') return result
    const seq = s.turns.seq
    s.turns.pending?.cancel()
    s.turns.pending = $.clock.after(0, () => {
      suggestAfterTurn($, s, seq).catch(error => $.ui.log(`prompt-ahead: ${String(error)}`))
    })
    return result
  })

  // Past 100% the session runs on usage credits: stay quiet there.
  on('session.measure', ($, e, next) => {
    s.isOverLimit = e.rateLimits.some(window => window.percentUsed >= 100)
    return next(e)
  })

  // A recalled history entry, a clear or a fill: whatever was drawn is gone.
  on('prompt.change', ($, e, next) => {
    s.shown = undefined
    cutStale(s, e.text)
    return next(e)
  })

  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    if (!s.isEnabled || !s.isInteractive) return box
    s.keySeq += 1
    // The typings leave open whether a terminal keeps paint past an edit: clear
    // it, so a ghost drawn between keys never stays beside this answer's.
    if (s.hasPaint) {
      s.hasPaint = false
      await $.prompt.paint({ decorations: [] })
    }
    const was = s.shown
    s.shown = undefined
    const isAtEnd = box.cursor === box.text.length
    // A call whose text the draft no longer extends can never fit: cut it.
    cutStale(s, box.text)

    if (was !== undefined) {
      // A move that left the text and the cursor where they were.
      if (isAtEnd && box.text === was.draft) return paint(s, box, was.rest, was)
      if (!isAtEnd) {
        log(s, { event: 'cleared', draft: was.draft, suggestion: was.rest, now: box.text, why: 'cursor moved' })
        note(s, `${tail(box.text)}: cleared ${JSON.stringify(was.rest)}, cursor left the end`)
        return box
      }
      if (box.text.length > was.draft.length && box.text.startsWith(was.draft)) {
        const typed = box.text.slice(was.draft.length)
        if (was.rest.startsWith(typed) && was.rest.length > typed.length) {
          s.stats.charsTypedThrough += typed.length
          const left = was.rest.slice(typed.length)
          const more = s.full !== undefined && box.text.startsWith(s.full.draft) ? s.full.draft + s.full.rest : ''
          return paint(s, box, more.startsWith(box.text + left) ? more.slice(box.text.length) : left, was)
        }
      }
      if (!was.rest.startsWith(box.text.slice(was.draft.length))) {
        log(s, { event: 'cleared', draft: was.draft, suggestion: was.rest, now: box.text, why: 'typed something else' })
        note(s, `${tail(box.text)}: cleared ${JSON.stringify(was.rest)}, you typed something else`)
      }
    }

    // Typing, or deleting at the end (a pause after a deletion gets one too).
    const isTyping = (e.inputText !== '' && e.end === e.start && !e.inputText.includes('\n') && e.inputText.length <= MAX_PASTE)
      || (e.inputText === '' && e.end > e.start)
    if (!isAtEnd || !isTyping || s.isOverLimit || !isAskable(box.text)) return box
    const hit = fromHistory(s.history.prompts, box.text)
    if (hit !== undefined) {
      log(s, { event: 'history', draft: box.text, suggestion: hit })
      // A few words or more: drawn with this key's answer, no wait, no call.
      if (hit.trim().split(/\s+/).length >= HISTORY_ENOUGH_WORDS) {
        sawSuggestion(s, { kind: 'draft', draft: box.text, rest: hit })
        return paint(s, box, hit)
      }
      // Short: drawn between keys, where the model's reply, which can say
      // more, replaces it. Tab takes it only once it is on screen.
      const seq = s.keySeq
      $.clock.after(0, async () => {
        if (seq !== s.keySeq) return
        const { isPainted } = await $.prompt.paint({ text: box.text, decorations: [ghostOf(box.text.length, hit)] })
        if (!isPainted) return
        s.hasPaint = true
        if (seq !== s.keySeq || s.shown !== undefined) return
        s.shown = { draft: box.text, rest: hit, canReplace: true }
        sawSuggestion(s, { kind: 'draft', draft: box.text, rest: hit })
      })
    }
    // Answered at once; the reply is painted when it lands (land).
    schedule($, s, box.text, e.inputText === '')
    return box
  })
}
