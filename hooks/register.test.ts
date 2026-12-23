import type { FsEntry, On, PromptEditInput, PromptEditResult, SessionMessage } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'
import { enough, whole, printOf, hasSecret, hideSecrets, plainDashes, keepTags, standIns, conversation, improvePrompt, isOnlyAttachments, refilled, clean, COMMAND, covers, isAsking, fromHistory, IMPROVE, IMPROVE_SYSTEM, isAskable, isNotRewrite, messagePart, judge, NEXT_TASK, ON_DEMAND_PROMPT, parse, isOff, parsePartial, readContext, readHistory, SUGGEST, SYSTEM, TAKE, userPrompt } from './register'

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

type World = { onStore?: (store: Map<string, unknown>, versions: Map<string, number>) => void; gate?: Promise<void>; env?: Record<string, string>; outputTokens?: number; refusePaint?: boolean; refuseFill?: () => boolean; history?: string[]; replies?: string[]; rows?: SessionMessage[]; store?: Map<string, unknown>; fork?: string; isForkEmpty?: boolean; rateLimits?: { kind: string; percentUsed: number }[]; stall?: string }

const row = (role: 'user' | 'assistant', text: string): SessionMessage => ({ role, text, toolUses: [] })

// Said often enough that the ranker trusts it.
const OFTEN = Array.from({ length: 12 }, (_, i) => ['please run the tests now', 'run the tests now', 'can you run the tests now'][i % 3] ?? '')

async function begin($: Engine, on: On, world: World = {}) {
  const clock = mock.clock(on)
  const calls: { model: string; prompt: string; system?: string; maxTokens?: number; timeoutMs?: number; effort?: unknown }[] = []
  const toasts: string[] = []
  const forks: string[] = []
  const files = new Map<string, string>()
  if (world.history !== undefined)
    files.set('/home/me/.claude/history.jsonl', world.history.map(display => JSON.stringify({ display })).join('\n'))
  let box = ''
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('model.fork', ($, e) => {
    forks.push(e.prompt)
    if (world.isForkEmpty) return { value: { isAnswered: false, reason: 'nothing-to-fork' } }
    return { value: { isAnswered: true, text: world.fork ?? 'run the tests', usage } }
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: world.rateLimits ?? [] } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('env.get', ($, e) => ({ value: (world.env ?? { HOME: '/home/me' })[e.name] }))
  on('fs.write', ($, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.exists', ($, e) => ({ value: [...files.keys()].some(path => path.startsWith(e.path)) }))
  on('fs.stat', ($, e) => ({ value: { kind: 'file', size: files.get(e.path)?.length ?? 0, mtimeMs: 0, isLink: false } }))
  on('fs.read', ($, e) => ({ value: (files.get(e.path) ?? '').slice(e.offset ?? 0, e.length === undefined ? undefined : (e.offset ?? 0) + e.length) }))
  on('fs.list', ($, e) => {
    const entries: FsEntry[] = [...files.keys()].filter(path => path.startsWith(e.path)).map(path => ({ name: path.split('/').pop() ?? '', kind: 'file', size: 0, mtimeMs: 0, isLink: false }))
    return { value: entries }
  })
  const store = world.store ?? new Map<string, unknown>()
  const versions = new Map<string, number>()
  const at = (key: string) => versions.get(key) ?? 0
  on('store.get', ($, e) => ({ value: store.get(e.key), ...(e.isVersioned && { version: at(e.key) }) }))
  on('store.set', ($, e) => {
    world.onStore?.(store, versions)
    if (e.ifVersion !== undefined && e.ifVersion !== at(e.key)) return { value: { isSet: false, version: at(e.key) } }
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    versions.set(e.key, at(e.key) + 1)
    return { value: { isSet: true, version: at(e.key) } }
  })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.messages', () => ({ value: world.rows ?? [] }))
  on('model.complete', async ($, e) => {
    calls.push({ model: e.model, prompt: e.prompt, maxTokens: e.maxTokens, timeoutMs: e.timeoutMs, effort: e.effort, ...(e.system !== undefined && { system: e.system }) })
    const reply = world.replies?.[calls.length - 1] ?? 'NONE'
    if (e.model === world.stall) await new Promise(() => undefined)
    await world.gate
    if (reply === 'refused')
      return { value: { isAnswered: false, reason: 'api-error', status: 404, error: 'model_not_found', usage } }
    // What the engine answers once a call's timeoutMs has passed.
    if (reply === 'timeout') {
      await clock.sleep(e.timeoutMs ?? 0)
      return { value: { isAnswered: false, reason: 'aborted', usage } }
    }
    return { value: { isAnswered: true, text: reply, usage: { ...usage, output_tokens: world.outputTokens ?? 1 } } }
  })
  // The editor: applies the splice, and the box reads back what it holds.
  on('prompt.edit', ($, e) => {
    box = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)
    return { text: box, cursor: e.start + e.inputText.length }
  })
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  // $.prompt.paint: the ghost drawn between keys, dropped at the next change.
  let painted: string | undefined
  on('prompt.paint', ($, e) => {
    const isPainted = !world.refusePaint && e.text === box
    if (isPainted) painted = e.decorations.find(d => d.virtualText !== undefined)?.virtualText
    return { value: { isPainted, text: box, cursor: box.length } }
  })
  on('prompt.fill', ($, e) => {
    if (world.refuseFill?.()) return { isFilled: false as const, refusal: 'dialog' as const }
    box = e.mode === 'replace' ? e.text : box + e.text
    return { isFilled: true }
  })
  const setBox = (text: string) => { box = text }
  on('prompt.suggest', () => ({ isShown: box === '' }))
  on('ui.toast', ($, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await clock.settle()
  // A key: the editor's answer, then the replies of the calls it started land.
  const key = async (e: PromptEditInput) => {
    painted = undefined
    const r = await edit($, e)
    await clock.advance(450)
    await clock.settle()
    return ghostOf(r) ?? painted
  }
  return { store, calls, toasts, forks, files, clock, box: () => box, setBox, key, painted: () => painted }
}

// One character typed at the end of the draft `text`.
function type(text: string, input: string): PromptEditInput {
  const at = text.length
  return { origin: { kind: 'composer' }, key: { key: input }, text, cursor: at, start: at, end: at, inputText: input }
}
// The test engine raises prompt.edit as the composer does; its typings
// leave the composer's own events off the prompt noun.
type Composer = { edit: (e: PromptEditInput) => Promise<PromptEditResult> }
const edit = ($: Engine, e: PromptEditInput) => ($.prompt as unknown as Composer).edit(e)
const ghostOf = (r: PromptEditResult) => r.decorations?.find(d => d.virtualText !== undefined)?.virtualText

test('suggests the rest of the draft, with the conversation as context', async ($, on) => {
  const w = await begin($, on, {
    replies: ['tests'],
    rows: [row('user', 'fix the login bug'), row('assistant', 'Fixed it. Want me to run the tests?')],
  })
  // The key is answered at once, before the model replied.
  const r = await edit($, type('run the', ' '))
  expect(r.text).toBe('run the ')
  expect(ghostOf(r)).toBe(undefined)
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.painted()).toBe('tests')
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.model).toBe('claude-haiku-4-5')
  expect(w.calls[0]?.system).toBe(SYSTEM)
  expect(w.calls[0]?.prompt).toBe(
    '<earlier_messages_from_person>\n1. fix the login bug\n</earlier_messages_from_person>\n\n'
      + '<assistant_last_reply>\nFixed it. Want me to run the tests?\n</assistant_last_reply>\n\n'
      + '<message>run the <|cursor|></message>',
  )
})

test('typing what it suggested keeps the rest without asking again', async ($, on) => {
  const w = await begin($, on, { replies: ['tests now'] })
  await w.key(type('run the', ' '))
  const r = await edit($, type('run the ', 't'))
  expect(ghostOf(r)).toBe('ests now')
  expect(w.calls.length).toBe(1)
})

test('keys typed while the reply is on its way: it lands as the rest of what was typed', async ($, on) => {
  const w = await begin($, on, { replies: ['tests now'] })
  await edit($, type('run the', ' '))
  await edit($, type('run the ', 't'))
  await edit($, type('run the t', 'e'))
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.prompt).toContain('<message>run the <|cursor|></message>')
  expect(w.painted()).toBe('sts now')
})

test('a reply that no longer fits is dropped and the box as it stands is asked', async ($, on) => {
  const w = await begin($, on, { replies: ['tests', 'docs'] })
  await edit($, type('run the', ' '))
  await edit($, type('run the ', 'd'))
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.calls.length).toBe(2)
  expect(w.calls[1]?.prompt).toContain('<message>run the <|cursor|></message>\nThe next word starts with "d".')
  expect(w.painted()).toBe('ocs')
})

test('typing fast: fewer calls than keys, and the last draft is always asked', async ($, on) => {
  const w = await begin($, on, { replies: ['NONE', 'NONE', 'NONE', 'NONE'] })
  await edit($, type('run the', ' '))
  await edit($, type('run the ', 'a'))
  await edit($, type('run the a', 'b'))
  await edit($, type('run the ab', 'c'))
  for (let i = 0; i < 4; i++) {
    await w.clock.advance(250)
    await w.clock.settle()
  }
  expect(w.calls.length).toBeLessThan(4)
  expect(w.calls.at(-1)?.prompt).toContain('The next word starts with "abc".')
})

async function tab($: Engine) {
  return $.command.run({ command: TAKE, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
}

test('Tab, through ahead-take, puts the whole suggestion in the box', async ($, on) => {
  const w = await begin($, on, { replies: ['tests now'] })
  await w.key(type('run the', ' '))
  const answer = await tab($)
  expect(answer.text).toBe(undefined)
  expect(w.box()).toBe('run the tests now')
  // Taken: another Tab finds nothing.
  await tab($)
  expect(w.box()).toBe('run the tests now')
})

test('Tab takes nothing once the box moved away from the suggestion', async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await w.key(type('run the', ' '))
  w.setBox('something else')
  await tab($)
  expect(w.box()).toBe('something else')
})

test('Tab in an empty box takes the suggestion shown there', async ($, on) => {
  const w = await begin($, on)
  await $.prompt.suggest({ text: 'commit this', origin: { kind: 'suggestion' } } as Parameters<typeof $.prompt.suggest>[0])
  await tab($)
  expect(w.box()).toBe('commit this')
})

test('Tab fills the empty-box suggestion again once the box is emptied', async ($, on) => {
  const w = await begin($, on)
  await $.prompt.suggest({ text: 'commit this', origin: { kind: 'suggestion' } } as Parameters<typeof $.prompt.suggest>[0])
  await tab($)
  expect(w.box()).toBe('commit this')
  w.setBox('')
  await tab($)
  expect(w.box()).toBe('commit this')
})

test('a turn forgets the empty-box suggestion', async ($, on) => {
  const w = await begin($, on)
  await $.prompt.suggest({ text: 'commit this', origin: { kind: 'suggestion' } } as Parameters<typeof $.prompt.suggest>[0])
  await $.turn.start({ text: 'go', turnId: 't1' })
  await tab($)
  expect(w.box()).toBe('')
})

test('a key that does not match clears it at once and the next one asks again', async ($, on) => {
  const w = await begin($, on, { replies: ['tests', 'NONE'] })
  await w.key(type('run the', ' '))
  const cleared = await edit($, type('run the ', 'x'))
  expect(ghostOf(cleared)).toBe(undefined)
  await w.clock.advance(150)
  await w.clock.settle()
  expect(w.calls.length).toBe(2)
})

test('stays quiet on NONE, slash commands, short drafts and deletions mid-draft', async ($, on) => {
  const w = await begin($, on, { replies: ['NONE'] })
  expect(await w.key(type('run the', ' '))).toBe(undefined)
  expect(w.calls.length).toBe(1)
  await w.key(type('/comp', 'a'))
  await w.key(type('a', 'b'))
  // A deletion in the middle asks nothing; one at the end asks for the rest.
  await w.key({ origin: { kind: 'composer' }, key: { key: 'backspace' }, text: 'run the', cursor: 2, start: 1, end: 2, inputText: '' })
  expect(w.calls.length).toBe(1)
  await w.clock.advance(250)
  await w.key({ origin: { kind: 'composer' }, key: { key: 'backspace' }, text: 'run the', cursor: 7, start: 6, end: 7, inputText: '' })
  expect(w.calls.length).toBe(2)
})

test('falls back to Haiku 5.5 once the model is refused', async ($, on) => {
  const w = await begin($, on, { replies: ['refused', 'tests', 'NONE'] })
  expect(await w.key(type('run the', ' '))).toBe('tests')
  expect(w.calls.map(c => c.model)).toEqual(['claude-haiku-4-5', 'claude-haiku-5-5'])
  expect(w.toasts.length).toBe(1)
  await w.key(type('run the ', 'x'))
  expect(w.calls[2]?.model).toBe('claude-haiku-5-5')
})

test('off in /config: no calls', { options: { enabled: false } }, async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  expect(await w.key(type('run the', ' '))).toBe(undefined)
  expect(w.calls.length).toBe(0)
})

test('/ahead reports the session so far', async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await w.key(type('run the', ' '))
  await tab($)
  const answer = await $.command.run({ command: COMMAND, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  expect(answer.text).toContain('Asked 1 times: 1 suggestions')
  expect(answer.text).toContain('in the draft: 1 shown, 1 taken with Tab')
})

test('readContext keeps what the person typed and the last reply', () => {
  const rows: SessionMessage[] = [
    row('user', 'This session is being continued from a previous conversation that ran out of context.'),
    row('user', '<command-name>/compact</command-name>'),
    row('user', 'first prompt<system-reminder>noise</system-reminder>'),
    row('assistant', 'Working on it.'),
    { role: 'user', text: '', toolUses: [], toolResults: [] },
    row('assistant', ''),
    row('user', 'x'.repeat(400)),
    row('assistant', 'Done. ' + 'y'.repeat(2100)),
  ]
  const context = readContext(rows)
  expect(context.earlier).toEqual(['first prompt', 'x'.repeat(300)])
  expect(context.reply).toBe('y'.repeat(2000))
})

test('userPrompt leaves out empty context', () => {
  expect(userPrompt({ earlier: [], reply: '' }, 'hi ')).toBe('<message>hi <|cursor|></message>')
})

test('parse takes one line as typed', () => {
  expect(parse('NONE', 'a')).toBe(undefined)
  expect(parse('"the tests"', 'run ')).toBe('the tests')
  expect(parse('run the tests', 'run ')).toBe('the tests')
  expect(parse(' tests\nmore', 'run the ')).toBe('tests')
  expect(parse('run the tests', 'run')).toBe(' the tests')
  expect(parse(`${'word '.repeat(40)}`, 'a ')?.length).toBeLessThanOrEqual(160)
})

const answered = { answer: 'Fixed.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const

async function endTurn($: Engine, w: Awaited<ReturnType<typeof begin>>) {
  await $.turn.start({ text: 'fix it', turnId: 't1' })
  await $.turn.complete(answered)
  await w.clock.advance(0)
  await w.clock.settle()
}

async function send($: Engine, text: string) {
  return $.prompt.submit({ text, origin: { kind: 'composer' } } as Parameters<typeof $.prompt.submit>[0])
}

async function ahead($: Engine, args = '') {
  return $.command.run({ command: COMMAND, args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
}

test('after a turn the empty box gets a suggestion from Haiku, and Tab takes it', async ($, on) => {
  const w = await begin($, on, { replies: ['run the tests'], rows: [row('user', 'fix the login bug'), row('assistant', 'Fixed it. Want me to run the tests?')] })
  await endTurn($, w)
  expect(w.forks.length).toBe(0)
  // The same system prompt and cached blocks as the calls while typing.
  expect(w.calls[0]?.system).toBe(SYSTEM)
  expect(w.calls[0]?.prompt).toContain(NEXT_TASK)
  await tab($)
  expect(w.box()).toBe('run the tests')
})

test('no empty-box suggestion past a rate limit, or with the setting off', async ($, on) => {
  const w = await begin($, on, { rateLimits: [{ kind: 'seven_day', percentUsed: 100 }] })
  await endTurn($, w)
  expect(w.calls.length).toBe(0)
})

test('emptyBox off: no suggestion after a turn', { options: { emptyBox: false } }, async ($, on) => {
  const w = await begin($, on)
  await endTurn($, w)
  expect(w.calls.length).toBe(0)
})

test('/suggest asks with the on-demand prompt and shows the result', async ($, on) => {
  const w = await begin($, on)
  await $.command.run({ command: SUGGEST, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.forks).toEqual([ON_DEMAND_PROMPT])
  await tab($)
  expect(w.box()).toBe('run the tests')
})

test('/suggest may answer with a question; after a turn a question is dropped', async ($, on) => {
  const w = await begin($, on, { fork: 'why did 8 requests stay open?' })
  expect(ON_DEMAND_PROMPT).not.toContain("isn't obvious")
  expect(ON_DEMAND_PROMPT).toContain('give your best guess')
  await $.command.run({ command: SUGGEST, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await w.clock.advance(0)
  await w.clock.settle()
  await tab($)
  expect(w.box()).toBe('why did 8 requests stay open?')
  expect(clean('why did 8 requests stay open?')).toBe(undefined)
})

test('/suggest says why nothing came back', async ($, on) => {
  const w = await begin($, on, { isForkEmpty: true })
  await $.command.run({ command: SUGGEST, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.toasts).toEqual(['No suggestion: nothing to fork yet, send a message first'])
})

test('sending scores the suggestions shown for it', async ($, on) => {
  const w = await begin($, on, { replies: ['run the tests now please', 'tests now'], rows: [row('user', 'fix it'), row('assistant', 'Fixed. Want me to run the tests?')] })
  await endTurn($, w)
  await w.key(type('run the', ' '))
  await send($, 'run the tests now please')
  const report = (await ahead($)).text ?? ''
  expect(report).toContain('in the draft: 1 shown, 0 taken with Tab; against what you sent: 1 whole right')
  expect(report).toContain('empty box: 1 shown, 0 taken with Tab; against what you sent: 1 whole right')
})

test('judge compares what was suggested with what was sent', () => {
  expect(judge({ kind: 'draft', draft: 'run the', rest: ' tests' }, 'run the tests')).toBe('whole')
  expect(judge({ kind: 'draft', draft: 'run the', rest: ' tests now' }, 'run the tests later')).toBe('first word')
  expect(judge({ kind: 'draft', draft: 'run the', rest: ' docs' }, 'run the tests')).toBe('miss')
  expect(judge({ kind: 'draft', draft: 'run the', rest: ' tests' }, 'please run the tests')).toBe('draft changed')
  expect(judge({ kind: 'empty', draft: '', rest: 'commit this' }, 'Commit this')).toBe('whole')
})

test('the debug log is off unless asked for', async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await edit($, type('run the', ' '))
  await w.clock.advance(5000)
  expect(w.files.size).toBe(0)
})

test('the debug log records asks and what was sent, and /ahead clear empties it', { options: { debug: true } }, async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await w.key(type('run the', ' '))
  await send($, 'run the tests')
  await w.clock.advance(2000)
  await w.clock.settle()
  const [path, text] = [...w.files.entries()][0] ?? ['', '']
  expect(path.startsWith('/home/me/.claude/prompt-ahead-debug/')).toBe(true)
  const events = text.trim().split('\n').map(line => JSON.parse(line).event)
  expect(events).toEqual(['start', 'context', 'ask', 'sent'])
  expect((await ahead($, 'clear')).text).toContain('Emptied 1 debug log')
  expect(w.files.get(path)).toBe('')
})

test('clean keeps short prompts and strips wrappers', () => {
  expect(clean('<suggestion>commit this</suggestion>')).toBe('commit this')
  expect(clean('Suggestion: push it')).toBe('push it')
  expect(clean('yes')).toBe('yes')
  expect(clean('maybe')).toBe(undefined)
  expect(clean('Let me run the tests')).toBe(undefined)
})

test('parse answers from the start of the word being typed, never glues words', () => {
  expect(parse('check the design', 'can you chec')).toBe('k the design')
  expect(parse('check the design', 'can you check')).toBe(' the design')
  expect(parse('the design', 'can you check ')).toBe('the design')
  expect(parse('kimi or claude', 'is it ki')).toBe('mi or claude')
  expect(parse('Kimi', 'is it ki')).toBe('mi')
  // A reply for another word is dropped, never glued on.
  expect(parse('mi or claude', 'is it ki')).toBe(undefined)
  expect(parse('the design', 'can you check')).toBe(undefined)
})

test('readHistory keeps typed prompts, newest first, once, and never a key', () => {
  const raw = ['push it', '/ahead', 'is it really everything??', 'here FAKE_TOKEN_FOR_TESTS_0123456789abcdef', 'Push it', 'two\nlines', 'withthe typo']
    .map(display => JSON.stringify({ display })).join('\n')
  const h = readHistory(raw)
  // Sent twice, listed twice: a repeat is a vote. One example of style.
  expect(h.prompts).toEqual(['withthe typo', 'Push it', 'is it really everything??', 'push it'])
  expect(h.style.match(/push it/gi)?.length).toBe(1)
  expect(h.style).toContain('- is it really everything??')
  expect(h.style).not.toContain('FAKE_TOKEN')
  expect(fromHistory(h.prompts, 'push i')).toBe('t')
  expect(fromHistory(h.prompts, 'is i')).toBe(undefined)
})

test('fromHistory fills what past prompts agree on, never one old prompt from a few letters', () => {
  // The fills nobody took: one prompt from some other conversation.
  expect(fromHistory(['sorry wrong window.. carry on with the tests'], 'sorry')).toBe(undefined)
  expect(fromHistory(['can you check similar pages like example.com'], 'can y')).toBe(undefined)
  // Typed that far, it is that prompt again.
  expect(fromHistory(['can you check similar pages like example.com'], 'can you check similar pag')).toBe('es like example.com')
  // Word by word while two sends, and most of those left, agree.
  const sends = ['merge it', 'merge it asap', 'merge it', 'merge the website affiliate', 'open pr and merge it please']
  expect(fromHistory(sends, 'merge')).toBe(' it')
  expect(fromHistory(sends, 'merge i')).toBe('t')
  expect(fromHistory(sends, 'merge the')).toBe(undefined)
  expect(fromHistory(['can you check it', 'can you merge it', 'can you add it', 'can you check it'], 'can y')).toBe('ou')
})

test('a prompt sent before is filled with the key itself, with no call', async ($, on) => {
  const w = await begin($, on, { history: ['ship it live on example.com right now please', 'ship it live on example.com right now please'] })
  const r = await edit($, type('ship it live on', ' '))
  expect(ghostOf(r)).toBe('example.com right now please')
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.calls.length).toBe(0)
})

test('one old prompt fills nothing from a few letters: the model is asked', async ($, on) => {
  const w = await begin($, on, { history: ['ship it now'], replies: ['ship it live'] })
  expect(await w.key(type('ship ', 'i'))).toBe('t live')
  expect(w.calls.length).toBe(1)
})

test('a short fill from history is drawn at once, and the longer reply of the model takes its place', async ($, on) => {
  let answer = () => undefined as void
  const gate = new Promise<void>(resolve => {
    answer = resolve
  })
  const w = await begin($, on, { history: ['merge it', 'merge it', 'merge it asap'], replies: ['it and tell me when it is live'], gate })
  const r = await edit($, type('merge', ' '))
  // Not with the key's own answer: there the reply could not replace it.
  expect(ghostOf(r)).toBe(undefined)
  await w.clock.advance(0)
  expect(w.painted()).toBe('it')
  answer()
  await w.clock.advance(300)
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.painted()).toBe('it and tell me when it is live')
})

test('the past prompts lead every call, marked for the cache', async ($, on) => {
  const w = await begin($, on, { history: ['push it'], replies: ['tests'] })
  await w.key(type('run the', ' '))
  expect(w.calls[0]?.prompt).toContain('<examples_of_messages_they_typed>')
})

test('the model gets the draft up to the last space and the letters typed', () => {
  expect(userPrompt({ earlier: [], reply: '' }, 'is it fu')).toBe('<message>is it <|cursor|></message>\nThe next word starts with "fu".')
  expect(userPrompt({ earlier: [], reply: '' }, 'is it ')).toBe('<message>is it <|cursor|></message>')
})

test('after Tab it asks at once for what comes next', async ($, on) => {
  const w = await begin($, on, { replies: ['tests', 'and push'] })
  await w.key(type('run the', ' '))
  await tab($)
  await w.clock.advance(0)
  await w.clock.settle()
  expect(w.box()).toBe('run the tests')
  expect(w.calls[1]?.prompt).toContain('<message>run the <|cursor|></message>\nThe next word starts with "tests".')
})

test('a key in the draft is never sent, and the suggestions go on without it', async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await w.key(type('use FAKE_TOKEN_FOR_TESTS_0123456789ab', 'c'))
  expect(w.calls.length).toBe(0)
  await w.key(type('use FAKE_TOKEN_FOR_TESTS_0123456789abc', ' '))
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.prompt).toContain('<message>use [hidden] <|cursor|></message>')
  expect(w.calls[0]?.prompt).not.toContain('FAKE_TOKEN')
})

test('parse drops NONE with punctuation and never cuts to a lone space', () => {
  expect(parse('None.', 'can you ')).toBe(undefined)
  expect(parse(' ' + 'x'.repeat(200), 'a ')).toBe('x'.repeat(160))
})

test('a refused Tab leaves the suggestion takeable', async ($, on) => {
  let refuse = true
  const w = await begin($, on, { replies: ['tests'], refuseFill: () => refuse })
  await w.key(type('run the', ' '))
  await tab($)
  expect(w.box()).toBe('run the ')
  refuse = false
  await tab($)
  expect(w.box()).toBe('run the tests')
})

async function improveKey($: Engine, w: Awaited<ReturnType<typeof begin>>) {
  await $.command.run({ command: IMPROVE, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await w.clock.advance(0)
  await w.clock.settle()
}

test('covers: a call answers the rest of its last word, not past a space', () => {
  expect(covers('is it ', 'is it fu')).toBe(true)
  expect(covers('is it f', 'is it fu')).toBe(true)
  expect(covers('is it ', 'is it fu ')).toBe(false)
  expect(covers('is it fu', 'is it f')).toBe(false)
})

test('a burst of keys mid-word costs one call, sent once the keys pause', async ($, on) => {
  const w = await begin($, on, { replies: ['NONE', 'NONE'] })
  await edit($, type('run th', 'e'))
  await edit($, type('run the', 'x'))
  await edit($, type('run thex', 'y'))
  await w.clock.advance(50)
  await w.clock.settle()
  expect(w.calls.length).toBe(0)
  await w.clock.advance(150)
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.prompt).toContain('The next word starts with "thexy".')
})

test('after a space the call goes at once, and covers the next word', async ($, on) => {
  const w = await begin($, on, { replies: ['tests now'] })
  await edit($, type('run the', ' '))
  await edit($, type('run the ', 't'))
  await edit($, type('run the t', 'e'))
  await w.clock.advance(300)
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.painted()).toBe('sts now')
})

test('⌃G rewrites the draft, and again gives the draft back', async ($, on) => {
  const w = await begin($, on, { replies: ['Fix the login bug and run the tests.'] })
  w.setBox('fix login bug n run tests')
  await improveKey($, w)
  expect(w.calls[0]?.system).toBe(IMPROVE_SYSTEM)
  expect(w.calls[0]?.prompt).toContain('<draft>\nfix login bug n run tests\n</draft>')
  expect(w.box()).toBe('Fix the login bug and run the tests.')
  await improveKey($, w)
  expect(w.box()).toBe('fix login bug n run tests')
})

test('⌃G improves a draft with a sheet link: the id never leaves, and comes back whole', async ($, on) => {
  const id = '1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT1uV2wX3yZ4a5b6'
  const w = await begin($, on, { replies: ['Add the totals row in https://docs.google.com/spreadsheets/d/[Key #1]/edit and check the sums.', 'Add the totals row.'] })
  const draft = `add totals to https://docs.google.com/spreadsheets/d/${id}/edit`
  w.setBox(draft)
  await improveKey($, w)
  expect(w.calls[0]?.prompt).toContain('/spreadsheets/d/[Key #1]/edit')
  expect(w.calls[0]?.prompt).not.toContain(id)
  expect(w.box()).toBe(`Add the totals row in https://docs.google.com/spreadsheets/d/${id}/edit and check the sums.`)
  // A rewrite that forgets it gets it back at the end.
  await improveKey($, w)
  await improveKey($, w)
  expect(w.box()).toBe(`Add the totals row.\n\n${id}`)
})

test('standIns: one number for each run, the same run the same number, and unknown tags stay', () => {
  const keys = standIns()
  const a = 'FAKE_TOKEN_FOR_TESTS_0123456789abc'
  const b = 'FAKE_TOKEN_FOR_TESTS_9876543210xyz'
  expect(keys.hide(`${a} ${b} ${a}`)).toBe('[Key #1] [Key #2] [Key #1]')
  expect(keys.show('[Key #2], [Key #1], [Key #7]')).toBe(`${b}, ${a}, [Key #7]`)
})

test('conversation: both sides in order, the steps of a reply as one, older replies cut to their end', () => {
  const row = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] })
  const rows = [row('user', 'plan it'), row('assistant', `${'x'.repeat(2000)} old plan`), row('user', 'go'), row('assistant', 'The plan: A, B.'), row('assistant', 'Let me check.')]
  const text = conversation(rows, said => said)
  expect(text).toContain('<person>\ngo\n</person>\n<agent>\nThe plan: A, B.\nLet me check.\n</agent>')
  expect(text.indexOf('plan it')).toBeLessThan(text.indexOf('old plan'))
  expect(text.length).toBeLessThan(1800)
  expect(improvePrompt([], 'fix it', said => said)).toBe('<draft>\nfix it\n</draft>')
})

test('⌃G strips em and en dashes, and sends no empty draft', async ($, on) => {
  const w = await begin($, on, { replies: ['Ship it \u2014 then check prices \u2013 all of them.'] })
  await improveKey($, w)
  expect(w.calls.length).toBe(0)
  w.setBox('ship it then check prices')
  await improveKey($, w)
  expect(w.box()).toBe('Ship it, then check prices, all of them.')
})

test('⌃G: a model that has not begun after 4.5 s is raced by Haiku, and a second press says it is busy', { options: { improveModel: 'claude-sonnet-5-6' } }, async ($, on) => {
  const w = await begin($, on, { replies: ['never', 'Fix the login bug.'], stall: 'claude-sonnet-5-6' })
  w.setBox('fix login bug')
  await improveKey($, w)
  expect(w.calls.map(c => c.model)).toEqual(['claude-sonnet-5-6'])
  await improveKey($, w)
  expect(w.toasts.some(t => t.includes('still improving'))).toBe(true)
  await w.clock.advance(4400)
  await w.clock.settle()
  expect(w.calls.map(c => c.model)).toEqual(['claude-sonnet-5-6'])
  await w.clock.advance(100)
  await w.clock.settle()
  expect(w.calls.map(c => c.model)).toEqual(['claude-sonnet-5-6', 'claude-haiku-5-5'])
  expect(w.box()).toBe('Fix the login bug.')
})

test('isAskable skips shell lines, mentions, paths, links and long tokens', () => {
  expect(isAskable('run the tests')).toBe(true)
  expect(isAskable('!git status')).toBe(false)
  expect(isAskable('look at @src/ma')).toBe(false)
  expect(isAskable('open ~/Proj')).toBe(false)
  expect(isAskable('see https://exa')).toBe(false)
  expect(isAskable('a ' + 'x'.repeat(41))).toBe(false)
})

test('a long pasted draft sends only its end', () => {
  const part = messagePart('x'.repeat(5000) + ' and then ')
  expect(part.length).toBeLessThan(1100)
  expect(part).toContain('…')
})

test('a model that keeps failing pauses asking, and says so once', async ($, on) => {
  const w = await begin($, on, { replies: ['refused', 'refused', 'refused', 'refused', 'refused', 'refused'] })
  for (const word of ['one ', 'two ', 'three ', 'four ', 'five ']) await w.key(type(`run ${word}`, 'x '))
  expect(w.toasts.filter(t => t.includes('paused')).length).toBe(1)
  const before = w.calls.length
  await w.key(type('run six', ' '))
  expect(w.calls.length).toBe(before)
})

test('parse drops the model talking about the task', () => {
  expect(parse('I cannot confidently complete this message. The text appears to be fragmentary', 'fix teh ')).toBe(undefined)
  expect(parse("Sorry, I can't predict this", 'so ')).toBe(undefined)
  expect(parse('check the deploy', 'can you ')).toBe('check the deploy')
  expect(parse('cannot wait to ship it', 'i ')).toBe('cannot wait to ship it')
})

test('parsePartial draws whole words only, from two on, and is final at the line end', () => {
  expect(parsePartial('check th', 'can you ')).toBe(undefined)
  expect(parsePartial('check the dep', 'can you ')).toEqual({ rest: 'check the', isFinal: false })
  expect(parsePartial('check the deploy, then me', 'can you ')).toEqual({ rest: 'check the deploy, then', isFinal: false })
  expect(parsePartial('check it\nmore', 'can you ')).toEqual({ rest: 'check it', isFinal: true })
  expect(parsePartial('NONE', 'can you ')).toBe(undefined)
  expect(parsePartial('I cannot complete this one ', 'so ')).toBe(undefined)
  expect(parsePartial('deploy now', 'can you chec')).toBe(undefined)
})

test('a suggestion is the rest of the message, past commas and joining words', async ($, on) => {
  const whole = 'check the deploy, and if it works then merge it and tell me'
  expect(parse(whole, 'can you ')).toBe(whole)
  const w = await begin($, on, { replies: [whole] })
  await w.key(type('can you', ' '))
  await tab($)
  expect(w.box()).toBe(`can you ${whole}`)
})

test('parse drops the model describing its own task', () => {
  expect(parse("I need to follow the user's style from the examples. Looking at", 'ask me if i')).toBe(undefined)
  expect(parse('Looking at the examples, they would', 'so ')).toBe(undefined)
  expect(parse('need to check the user table', 'i ')).toBe('need to check the user table')
})

test('⌃G never puts an answer to the draft in the box', async ($, on) => {
  expect(isNotRewrite('pls make it work', 'I need more details. What code or repository should I work with?')).toBe(true)
  expect(isNotRewrite('fix teh login bug', 'Fix the login bug.\n\nPlease clarify which branch.')).toBe(true)
  expect(isNotRewrite('can u check why tests fail', 'Can you check why the tests fail?')).toBe(false)
  expect(isNotRewrite('i see the button cant click', 'I see the button but cannot click it.')).toBe(false)
  const w = await begin($, on, { replies: ['I need more details. What code or repository should I work with?'] })
  w.setBox('pls make the rebase thing work n test it')
  await improveKey($, w)
  expect(w.box()).toBe('pls make the rebase thing work n test it')
  expect(w.toasts.some(t => t.includes('answered instead of rewriting'))).toBe(true)
})

test('after a reply that asks nothing, no guess is shown but the cache is warmed', async ($, on) => {
  const w = await begin($, on, { replies: ['run the tests'], rows: [row('user', 'fix the login bug'), row('assistant', 'Fixed the login bug in auth.ts.')] })
  await endTurn($, w)
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.maxTokens).toBe(1)
  expect(w.calls[0]?.system).toBe(SYSTEM)
  await tab($)
  expect(w.box()).toBe('')
})

test('isAsking: a question or an offer at the end of the reply', () => {
  expect(isAsking('Done. Ship it live on example.com?')).toBe(true)
  expect(isAsking('Bubble 1 is on your clipboard. Say "2" for the next one.')).toBe(true)
  expect(isAsking('Want me to open the PR now.')).toBe(true)
  expect(isAsking('Fixed it, see https://x.com/a?b=1 for the build.')).toBe(false)
  expect(isAsking('All 53 tests pass.')).toBe(false)
})

const backspace = (text: string): PromptEditInput =>
  ({ origin: { kind: 'composer' }, key: { key: 'backspace' }, text, cursor: text.length, start: text.length - 1, end: text.length, inputText: '' })

test('a held Backspace costs one call once it stops, not one per key', async ($, on) => {
  const w = await begin($, on, { replies: ['x'] })
  let text = 'please run all the tests now and then'
  await edit($, type(text, ' '))
  text += ' '
  await w.clock.advance(0)
  const before = w.calls.length
  for (let i = 0; i < 20; i++) {
    await edit($, backspace(text))
    text = text.slice(0, -1)
    await w.clock.advance(30)
    await w.clock.settle()
  }
  expect(w.calls.length - before).toBe(0)
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.calls.length - before).toBe(1)
})

test('hasSecret: keys are caught, paths, links and names are not', () => {
  const run = 'a1B2c3D4e5F6g7H8'
  for (const key of [`sk-${run}`, `ghp_${run}${run}`, `github_pat_${run}`, `AKIA${run}`, `${run}${run}`, `${run}/${run}+${run}`])
    expect(hasSecret(`use ${key} now`)).toBe(true)
  for (const text of ['src/components/dashboard/settings.tsx', 'https://github.com/some-org/some-repo-name/pull/314', '/Users/me/Projects/tools2/Prompt/hooks/register.ts', 'my-very-long-repository-name', 'task-something-quite-long'])
    expect(hasSecret(`look at ${text} please`)).toBe(false)
})

test('⌃G leaves the draft when the rewrite was cut off, and puts back a paste it lost', async ($, on) => {
  expect(keepTags('fix [Image #1] like [Pasted text #2 +20 lines]', 'Fix [Image #1] like [Pasted text #2 +20 lines].')).toBe('Fix [Image #1] like [Pasted text #2 +20 lines].')
  expect(keepTags('fix [Image #1]', 'Fix the image.')).toBe('Fix the image.\n\n[Image #1]')
  const w = await begin($, on, { replies: ['Fix the first half of'], outputTokens: 4000 })
  w.setBox('fix all of it')
  await improveKey($, w)
  expect(w.box()).toBe('fix all of it')
  expect(w.toasts.some(t => t.includes('too long'))).toBe(true)
})

test('an agent starting a turn leaves the empty-box suggestion', async ($, on) => {
  const w = await begin($, on, { rows: [row('assistant', 'Fixed. Want me to run the tests now?')], replies: ['run the tests now'] })
  await endTurn($, w)
  await $.turn.start({ turnId: 'a1', agentId: 'agent' } as unknown as Parameters<typeof $.turn.start>[0])
  await tab($)
  expect(w.box()).toBe('run the tests now')
})

test('isNotRewrite lets through what the person said themselves', () => {
  expect(isNotRewrite('i cant log in to the app find out why', "I can't log in to the app. Find out why.")).toBe(false)
  expect(isNotRewrite('tell me why tests fail on ci', 'Can you tell me why the tests fail on CI?')).toBe(false)
  expect(isNotRewrite('what file holds the config', 'What file holds the config?')).toBe(false)
  expect(isNotRewrite('i want fix', 'I need more details about what you would like me to change.')).toBe(true)
})

test('plainDashes keeps ranges and list lines', () => {
  expect(plainDashes('Set it to 10\u201320 ms \u2014 then test.')).toBe('Set it to 10-20 ms, then test.')
  expect(plainDashes('Do:\n\u2013 one\n\u2013 two')).toBe('Do:\n- one\n- two')
})

test('keys in the conversation are hidden before it is sent', () => {
  const key = `ghp_${'a1B2c3D4e5'.repeat(3)}`
  expect(hideSecrets(`use ${key} and ${key} now`)).toBe('use [hidden] and [hidden] now')
  const context = readContext([row('user', `my token is ${key}`), row('assistant', `Saved ${key}. Next?`)])
  expect(context.earlier).toEqual(['my token is [hidden]'])
  expect(context.reply).toBe('Saved [hidden]. Next?')
})

test('isOff: a reply is dropped once the typed letters rule it out, not before', () => {
  expect(isOff('everything is', 'th')).toBe(true)
  expect(isOff('the', 'th')).toBe(false)
  expect(isOff('the', 'the pr')).toBe(false)
  expect(isOff('the pr is', '')).toBe(false)
})

test('parse drops the model talking about a draft it cannot read', () => {
  expect(parse('I need to respond to their message that starts with "zxqv"', 'zxqv plonk ')).toBe(undefined)
  expect(parse('I need to analyze this message. The user has typed', 'so ')).toBe(undefined)
  expect(parse('need to respond to the customer', 'i ')).toBe('need to respond to the customer')
})

test('a suggestion ends where a thought does', () => {
  const long = 'check the deploy and then look at the tests because some of them fail on ci.. after that merge it and tell me'
  expect(whole(long)).toBe('check the deploy and then look at the tests because some of them fail on ci..')
  expect(enough('check it. then merge')).toBe(undefined)
  expect(whole('check it. then merge')).toBe('check it. then merge')
  // Cut by the token limit: back to the last break, the dots kept, a comma not.
  expect(whole('check the deploy and the tests.. just fucking go', true)).toBe('check the deploy and the tests..')
  expect(whole('check the whole deploy, it has to', true)).toBe('check the whole deploy')
  expect(whole('check the whole deploy and then we', true)).toBe('check the whole deploy')
  expect(whole('one two three', true)).toBe('one two three')
  expect(whole('check it out. then merge it.', true)).toBe('check it out. then merge it.')
  expect(parsePartial(`${long} `, 'can you ')?.isFinal).toBe(true)
})

test('words typed already are not said again', () => {
  expect(parse('we dont need any of that', 'no we dont need ')).toBe('any of that')
  expect(parse('we dont need any of that', 'no we dont ne')).toBe('ed any of that')
  expect(parse('fast fast', 'do it fast ')).toBe('fast fast')
  // The draft said back, word by word as it arrives: never drawn.
  const draft = 'can you make sure that '
  for (const part of ['can you ', 'can you make sure ', 'can you make sure that ', "can you make sure that it's "]) expect(parsePartial(part, draft)).toBe(undefined)
  expect(parsePartial("can you make sure that it's all working properly ", draft)?.rest).toBe("it's all working properly")
  expect(parse('can you make sure that', draft)).toBe(undefined)
})

test('what ⌃G wrote is not learned as their way of typing, now or next session', async ($, on) => {
  const store = new Map<string, unknown>()
  const w = await begin($, on, { store, replies: ['Check the login bug now.', 'NONE', 'NONE'] })
  w.setBox('chek login bug')
  await improveKey($, w)
  expect(w.box()).toBe('Check the login bug now.')
  await send($, w.box())
  await w.clock.settle()
  expect(store.get('rewrites')).toEqual([printOf('Check the login bug now.')])
  const lines = ['Check the login bug now.', 'chek the other bug'].map(display => JSON.stringify({ display })).join('\n')
  expect(readHistory(lines, [printOf('Check the login bug now.')]).prompts).toEqual(['chek the other bug'])
  w.setBox('')
  expect(ghostOf(await edit($, type('Check the login', ' ')))).toBe(undefined)
})

test('refilled: one call comes back every refill, up to the whole budget', () => {
  expect(refilled({ left: 0, at: 1000 }, 4000, 1500)).toEqual({ left: 2, at: 4000 })
  expect(refilled({ left: 29, at: 0 }, 60_000, 1500).left).toBe(30)
  expect(refilled({ left: 5, at: 9000 }, 8000, 1500).left).toBe(5)
})

test('a burst of words spends the budget and no more, then a call goes as one comes back', async ($, on) => {
  const w = await begin($, on)
  let text = 'so'
  // 60 words in 7.8 s. Unrationed: 60 calls. The budget is 30, and 5 come back meanwhile.
  for (let i = 0; i < 60; i++) {
    await edit($, type(text, ' '))
    await w.clock.advance(130)
    text += ` w${i}`
  }
  expect(w.calls.length).toBeGreaterThanOrEqual(30)
  expect(w.calls.length).toBeLessThanOrEqual(36)
  const spent = w.calls.length
  await w.clock.advance(3000)
  await w.clock.settle()
  expect(w.calls.length).toBeLessThanOrEqual(spent + 2)
})

test('a typed space leaves the last calls for a pause in the typing', async ($, on) => {
  const w = await begin($, on)
  let text = 'so'
  // Typed with no pause: each space asks at once, until 8 calls are left.
  for (let i = 0; i < 30; i++) {
    await edit($, type(text, ' '))
    await w.clock.settle()
    text += ` w${i}`
  }
  expect(w.calls.length).toBe(22)
  // The typing pauses: now one of the reserve goes.
  await w.clock.advance(150)
  await w.clock.settle()
  expect(w.calls.length).toBe(23)
})

test('calls that time out hold the next ones back, longer each time, one at a time, and say so once', async ($, on) => {
  const w = await begin($, on, { replies: ['timeout', 'timeout', 'timeout'] })
  await edit($, type('run the', ' '))
  await w.clock.advance(1000)
  await edit($, type('run the ', 'x'))
  await edit($, type('run the x', ' '))
  await w.clock.settle()
  expect(w.calls.length).toBe(2)
  // 3 s on the first gives up: nothing goes for 20 s. The second, sent with
  // it, gives up a second later and counts as the same silence.
  await w.clock.advance(3500)
  await edit($, type('run the x ', 'y'))
  await edit($, type('run the x y', ' '))
  await w.clock.advance(10_000)
  expect(w.calls.length).toBe(2)
  expect(w.toasts.length).toBe(0)
  // The 20 s over, one call goes to see. While it is out, typing sends no other.
  await w.clock.advance(10_000)
  expect(w.calls.length).toBe(3)
  await edit($, type('run the x y ', 'z'))
  await edit($, type('run the x y z', ' '))
  await w.clock.advance(1000)
  expect(w.calls.length).toBe(3)
  // It gives up too: 40 s now, and a word about it, once.
  await w.clock.advance(3000)
  expect(w.toasts.filter(toast => toast.includes('not answering')).length).toBe(1)
  await w.clock.advance(30_000)
  expect(w.calls.length).toBe(3)
  // 40 s on the next one is answered: suggestions are back with the next key.
  await w.clock.advance(15_000)
  expect(w.calls.length).toBe(4)
  await w.key(type('run the x y z ', 'a'))
  await w.key(type('run the x y z a', ' '))
  expect(w.calls.length).toBeGreaterThan(4)
  expect(w.toasts.filter(toast => toast.includes('not answering')).length).toBe(1)
})

test('⌃G leaves a draft that is only a paste, and asks nothing', async ($, on) => {
  const w = await begin($, on, { replies: ['Read the pasted text.'] })
  w.setBox('[Pasted text #2 +6 lines]')
  await improveKey($, w)
  expect(w.calls.length).toBe(0)
  expect(w.box()).toBe('[Pasted text #2 +6 lines]')
  expect(w.toasts.some(t => t.includes('cannot see inside a paste'))).toBe(true)
  expect(isOnlyAttachments('[Image #2] [Pasted text #1 +6 lines]')).toBe(true)
  expect(isOnlyAttachments('[Image #2] fix this')).toBe(false)
})

test('⌃G reads more of the conversation than the calls while typing', async ($, on) => {
  const long = 'x'.repeat(5000)
  const w = await begin($, on, { replies: ['Fix it.'], rows: [row('user', 'a'.repeat(900)), row('assistant', long)] })
  w.setBox('fix it now')
  await improveKey($, w)
  expect(w.calls[0]?.prompt).toContain(long)
  expect(w.calls[0]?.prompt).toContain('a'.repeat(900))
  expect(w.calls[0]?.effort).toBe('low')
})

test('⌃G says in plain words when the API gave no answer, and keeps the draft', async ($, on) => {
  const w = await begin($, on, { replies: ['timeout'] })
  w.setBox('fix login bug')
  await improveKey($, w)
  await w.clock.advance(30_000)
  await w.clock.settle()
  expect(w.box()).toBe('fix login bug')
  expect(w.toasts.some(t => t.includes('no answer in 30 s') && t.includes('⌃G tries again'))).toBe(true)
})
