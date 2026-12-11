import type { FsEntry, On, PromptEditInput, PromptEditResult, SessionMessage } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'
import { clean, COMMAND, covers, isAsking, hasSecret, hideSecrets, plainDashes, split, keepsAttachments, IMPROVE, IMPROVE_SYSTEM, isAskable, isNotRewrite, messagePart, judge, NEXT_TASK, ON_DEMAND_PROMPT, parse, cutPhrase, isPhraseDone, readContext, readHistory, readLearned, weekOf, SUGGEST, SYSTEM, TAKE, userPrompt } from './register'
import { emptyMemory, learn, pick, remember } from './memory'

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

type World = { onStore?: (store: Map<string, unknown>, versions: Map<string, number>) => void; gate?: Promise<void>; env?: Record<string, string>; outputTokens?: number; refusePaint?: boolean; refuseFill?: () => boolean; history?: string[]; replies?: string[]; rows?: SessionMessage[]; store?: Map<string, unknown>; fork?: string; isForkEmpty?: boolean; rateLimits?: { kind: string; percentUsed: number }[] }

const row = (role: 'user' | 'assistant', text: string): SessionMessage => ({ role, text, toolUses: [] })

// Said often enough that the ranker trusts it.
const OFTEN = Array.from({ length: 12 }, (_, i) => ['please run the tests now', 'run the tests now', 'can you run the tests now'][i % 3] ?? '')

async function begin($: Engine, on: On, world: World = {}) {
  const clock = mock.clock(on)
  const calls: { model: string; prompt: string; system?: string; maxTokens?: number; timeoutMs?: number }[] = []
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
    calls.push({ model: e.model, prompt: e.prompt, maxTokens: e.maxTokens, timeoutMs: e.timeoutMs, ...(e.system !== undefined && { system: e.system }) })
    const reply = world.replies?.[calls.length - 1] ?? 'NONE'
    await world.gate
    if (reply === 'refused')
      return { value: { isAnswered: false, reason: 'api-error', status: 404, error: 'model_not_found', usage } }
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
    history: ['run the tests now'], replies: ['tests now'],
    rows: [row('user', 'fix the login bug'), row('assistant', 'Fixed it. What next?')],
  })
  // The key is answered at once; the model is asked once keys pause.
  const r = await edit($, type('run the', ' '))
  expect(r.text).toBe('run the ')
  expect(ghostOf(r)).toBe(undefined)
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.painted()).toBe('tests now')
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.model).toBe('claude-haiku-4-5')
  expect(w.calls[0]?.system).toBe(SYSTEM)
  expect(w.calls[0]?.prompt).toBe(
    '<examples_of_messages_they_typed>\n- run the tests now\n</examples_of_messages_they_typed>\n\n<earlier_messages_from_person>\n1. fix the login bug\n</earlier_messages_from_person>\n\n'
      + '<assistant_last_reply>\nFixed it. What next?\n</assistant_last_reply>\n\n'
      + '<message>run the <|cursor|></message>',
  )
})

test('typing what it suggested keeps the rest without asking again', async ($, on) => {
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests now?')], replies: ['tests now'] })
  await w.key(type('run the', ' '))
  const r = await edit($, type('run the ', 't'))
  expect(ghostOf(r)).toBe('ests now')
  expect(w.calls.length).toBe(1)
})

test('keys typed while the reply is on its way: it lands as the rest of what was typed', async ($, on) => {
  let open = () => {}
  const gate = new Promise<void>(done => { open = done })
  const w = await begin($, on, { gate, rows: [row('assistant', 'Fixed it. Want me to run the tests now?')], replies: ['tests now'] })
  await edit($, type('run the', ' '))
  await w.clock.advance(400)
  await edit($, type('run the ', 't'))
  await edit($, type('run the t', 'e'))
  expect(w.painted()).toBe(undefined)
  open()
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.prompt).toContain('<message>run the <|cursor|></message>')
  expect(w.painted()).toBe('sts now')
})

test('a reply that no longer fits is dropped and the box as it stands is asked', async ($, on) => {
  const w = await begin($, on, { replies: ['tests', 'docs page'], rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')] })
  await edit($, type('run the', ' '))
  await w.clock.advance(400)
  await edit($, type('run the ', 'd'))
  await w.clock.settle()
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.calls.length).toBe(2)
  expect(w.calls[1]?.prompt).toContain('<message>run the <|cursor|></message>\nThe next word starts with "d".')
  expect(w.painted()).toBe('ocs page')
})

test('typing fast: fewer calls than keys, and the last draft is always asked', async ($, on) => {
  const w = await begin($, on, { replies: ['NONE', 'NONE', 'NONE', 'NONE'] })
  await edit($, type('run the', ' '))
  await edit($, type('run the ', 'a'))
  await edit($, type('run the a', 'b'))
  await edit($, type('run the ab', 'c'))
  for (let i = 0; i < 4; i++) {
    await w.clock.advance(450)
    await w.clock.settle()
  }
  expect(w.calls.length).toBeLessThan(4)
  expect(w.calls.at(-1)?.prompt).toContain('The next word starts with "abc".')
})

async function tab($: Engine) {
  return $.command.run({ command: TAKE, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
}

test('Tab, through ahead-take, puts the whole suggestion in the box', async ($, on) => {
  const w = await begin($, on, { replies: ['tests now'], history: ['run the tests now'] })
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
  await w.clock.advance(450)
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
  await w.clock.advance(450)
  await w.key({ origin: { kind: 'composer' }, key: { key: 'backspace' }, text: 'run the', cursor: 7, start: 6, end: 7, inputText: '' })
  expect(w.calls.length).toBe(2)
})

test('falls back to Haiku 5.5 once the model is refused', async ($, on) => {
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')], replies: ['refused', 'tests', 'NONE'] })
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
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')], replies: ['tests'] })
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
  // Read while the person reads the reply: a slow moment must not cut it.
  expect(w.calls[0]?.timeoutMs).toBe(15_000)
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
  const w = await begin($, on, { history: OFTEN, replies: ['run the tests now please', 'tests now'], rows: [row('user', 'fix it'), row('assistant', 'Fixed. Want me to run the tests now?')] })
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
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')], replies: ['tests'] })
  await w.key(type('run the', ' '))
  await send($, 'run the tests')
  await w.clock.advance(2000)
  await w.clock.settle()
  const [path, text] = [...w.files.entries()][0] ?? ['', '']
  expect(path.startsWith('/home/me/.claude/prompt-ahead-debug/')).toBe(true)
  const events = text.trim().split('\n').map(line => JSON.parse(line).event)
  expect(events).toEqual(['start', 'context', 'ask', 'shown', 'sent'])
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
  expect(parse('kimi or claude', 'is it ki')).toBe('mi')
  expect(parse('Kimi', 'is it ki')).toBe('mi')
  // A reply for another word is dropped, never glued on.
  expect(parse('mi or claude', 'is it ki')).toBe(undefined)
  expect(parse('the design', 'can you check')).toBe(undefined)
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
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')], replies: ['tests', 'and push'] })
  await w.key(type('run the', ' '))
  await tab($)
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.box()).toBe('run the tests')
  expect(w.calls[1]?.prompt).toContain('<message>run the <|cursor|></message>\nThe next word starts with "tests".')
})

test('a draft that holds a key is never sent', async ($, on) => {
  const w = await begin($, on, { replies: ['tests'] })
  await w.key(type('use FAKE_TOKEN_FOR_TESTS_0123456789abc', ' '))
  expect(w.calls.length).toBe(0)
})

test('parse drops NONE with punctuation and never cuts to a lone space', () => {
  expect(parse('None.', 'can you ')).toBe(undefined)
  expect(parse(' ' + 'x'.repeat(200), 'a ')).toBe('x'.repeat(160))
})

test('a refused Tab leaves the suggestion takeable', async ($, on) => {
  let refuse = true
  const w = await begin($, on, { rows: [row('assistant', 'Fixed it. Want me to run the tests, or update the docs?')], replies: ['tests'], refuseFill: () => refuse })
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
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.calls.length).toBe(1)
  expect(w.calls[0]?.prompt).toContain('The next word starts with "thexy".')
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

test('⌃G strips em and en dashes, and sends no empty draft or key', async ($, on) => {
  const w = await begin($, on, { replies: ['Ship it \u2014 then check prices \u2013 all of them.'] })
  await improveKey($, w)
  expect(w.calls.length).toBe(0)
  w.setBox('use FAKE_TOKEN_FOR_TESTS_0123456789abc now')
  await improveKey($, w)
  expect(w.calls.length).toBe(0)
  w.setBox('ship it then check prices')
  await improveKey($, w)
  expect(w.box()).toBe('Ship it, then check prices, all of them.')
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

test('cutPhrase stops at the end of the phrase, not at a dot in a path', () => {
  expect(cutPhrase('wanted right??? can you check')).toEqual({ text: 'wanted right', isCut: true })
  expect(cutPhrase('open pr and merge it')).toEqual({ text: 'open pr', isCut: true })
  expect(cutPhrase('fix hooks/register.ts now')).toEqual({ text: 'fix hooks/register.ts now', isCut: false })
  expect(cutPhrase('see example.com, then ship')).toEqual({ text: 'see example.com', isCut: true })
  expect(cutPhrase('?? can you')).toEqual({ text: '?? can you', isCut: false })
  expect(parse('check the deploy, then push', 'can you ')).toBe('check the deploy')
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

test('after a reply that asks nothing, nothing is asked', async ($, on) => {
  const w = await begin($, on, { replies: ['run the tests'], rows: [row('user', 'fix the login bug'), row('assistant', 'Fixed the login bug in auth.ts.')] })
  await endTurn($, w)
  expect(w.calls.length).toBe(0)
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

// One Backspace at the end of `text`.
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

test('⌃G leaves the draft when the rewrite was cut off or lost a paste', async ($, on) => {
  expect(keepsAttachments('fix [Image #1] like [Pasted text #2 +20 lines]', 'Fix [Image #1] like [Pasted text #2 +20 lines].')).toBe(true)
  expect(keepsAttachments('fix [Image #1]', 'Fix the image.')).toBe(false)
  const w = await begin($, on, { replies: ['Fix the first half of'], outputTokens: 2000 })
  w.setBox('fix all of it')
  await improveKey($, w)
  expect(w.box()).toBe('fix all of it')
  expect(w.toasts.some(t => t.includes('too long'))).toBe(true)
})

test('readHistory remembers every typed prompt, copies too, and never a key', () => {
  const raw = ['push it', '/ahead', 'is it really everything??', 'here FAKE_TOKEN_FOR_TESTS_0123456789abcdef', 'Push it', 'two\nlines', 'withthe typo']
    .map(display => JSON.stringify({ display })).join('\n')
  const h = readHistory(raw)
  expect(h.memory.texts).toEqual(['push it', 'is it really everything??', 'Push it', 'two lines', 'withthe typo'])
  expect(h.style).toBe('<examples_of_messages_they_typed>\n- is it really everything??\n- Push it\n- withthe typo\n</examples_of_messages_they_typed>')
  expect(h.style).not.toContain('FAKE_TOKEN')
})

test('what they often say is drawn from memory with the key itself, and no model call', async ($, on) => {
  const w = await begin($, on, { history: OFTEN })
  expect(ghostOf(await edit($, type('run the', ' ')))).toBe('tests now')
  await w.clock.advance(500)
  await w.clock.settle()
  expect(w.calls.length).toBe(0)
  await tab($)
  expect(w.box()).toBe('run the tests now')
})

test('an unlikely reply is held back, and typing on into it asks no second time', async ($, on) => {
  const w = await begin($, on, { replies: ['zebra crossing'] })
  expect(await w.key(type('paint the', ' '))).toBe(undefined)
  await tab($)
  expect(w.box()).toBe('paint the ')
  expect(await w.key(type('paint the ', 'z'))).toBe('ebra crossing')
  expect(w.calls.length).toBe(1)
})

test('the memory grows with every message sent', async ($, on) => {
  const w = await begin($, on, { replies: ['NONE'] })
  for (const text of OFTEN) await send($, text)
  expect(ghostOf(await edit($, type('run the', ' ')))).toBe('tests now')
  expect(w.calls.length).toBe(0)
})

test('what is sent moves the bar, kept for the next session with the week', async ($, on) => {
  const store = new Map<string, unknown>([['learned', { shift: 0.5, judged: 7, weeks: {} }]])
  const w = await begin($, on, { store, history: OFTEN })
  await w.key(type('run the', ' '))
  await send($, 'run the linter instead')
  await w.clock.settle()
  const wrong = readLearned(store.get('learned'))
  expect(wrong.shift < 0.5).toBe(true)
  expect(wrong.judged).toBe(8)
  expect(Object.values(wrong.weeks)).toEqual([{ shown: 1, right: 0, tab: 0 }])
  w.setBox('')
  await w.key(type('run the', ' '))
  await tab($)
  await send($, 'run the tests now')
  await w.clock.settle()
  const right = readLearned(store.get('learned'))
  expect(right.shift > wrong.shift).toBe(true)
  expect(Object.values(right.weeks)).toEqual([{ shown: 2, right: 1, tab: 1 }])
  expect((await ahead($)).text).toContain('2 shown, 1 right (50%), 1 taken with Tab')
})

test('readLearned starts over on anything it did not write; weekOf gives the Monday', () => {
  for (const bad of [undefined, null, 3, {}, { shift: 'x', weeks: {} }, { shift: 1, weeks: null }]) expect(readLearned(bad)).toEqual({ shift: 0, judged: 0, weeks: {} })
  expect(weekOf(Date.UTC(2026, 11, 13, 12))).toBe('2026-12-07')
  expect(weekOf(Date.UTC(2026, 11, 14))).toBe('2026-12-14')
})

test('the bar never runs away', () => {
  let shift = 0
  for (let i = 0; i < 1000; i++) shift = learn(shift, 0.9, false)
  expect(shift).toBe(-2)
})

test('isPhraseDone: stop reading once the phrase or the line ended', () => {
  expect(isPhraseDone('check the dep', 'can you ')).toBe(false)
  expect(isPhraseDone('check the deploy, then', 'can you ')).toBe(true)
  expect(isPhraseDone('check it\nmore', 'can you ')).toBe(true)
  expect(isPhraseDone('NONE', 'can you ')).toBe(false)
})

test('past prompts are found under CLAUDE_CONFIG_DIR, a long history read in parts', async ($, on) => {
  const filler = Array.from({ length: 12_000 }, (_, i) => `filler message number ${i} that says nothing much at all, ž`)
  const w = await begin($, on, { env: { CLAUDE_CONFIG_DIR: '/home/me/.claude', HOME: '/elsewhere' }, history: [...filler, ...OFTEN] })
  expect(ghostOf(await edit($, type('run the', ' ')))).toBe('tests now')
  expect((await ahead($)).text).toContain('Memory: 12012 of your messages')
})

test('a phrase they nearly always finish the same way comes whole, not a word at a time', () => {
  const memory = emptyMemory()
  for (let i = 0; i < 8; i++) remember(memory, 'how does it look like')
  remember(memory, 'how does it look now')
  expect(pick(memory, 'how does it ', undefined, '').shown?.rest).toBe('look like')
})

test('pick shows nothing without a past, and ignores a reply worth no Tab', () => {
  expect(pick(emptyMemory(), 'how does it ', undefined, '').shown).toBe(undefined)
  expect(pick(emptyMemory(), 'ship i', 't', '').shown).toBe(undefined)
})

test('a prompt nobody typed is not learned from, and leaves the suggestion alone', async ($, on) => {
  const w = await begin($, on, { history: OFTEN, replies: ['NONE', 'NONE'] })
  await w.key(type('run the', ' '))
  for (let i = 0; i < 12; i++)
    await $.prompt.submit({ text: 'check the deploy status again', origin: { kind: 'scheduled-trigger' } } as unknown as Parameters<typeof $.prompt.submit>[0])
  await tab($)
  expect(w.box()).toBe('run the tests now')
  w.setBox('')
  expect(ghostOf(await edit($, type('check the', ' ')))).toBe(undefined)
})

test('an agent starting a turn leaves the empty-box suggestion', async ($, on) => {
  const w = await begin($, on, { rows: [row('assistant', 'Fixed. Want me to run the tests now?')], replies: ['run the tests now'] })
  await endTurn($, w)
  await $.turn.start({ turnId: 'a1', agentId: 'agent' } as unknown as Parameters<typeof $.turn.start>[0])
  await tab($)
  expect(w.box()).toBe('run the tests now')
})

test('typing on after a pause makes no chain of calls', async ($, on) => {
  let open = () => {}
  const gate = new Promise<void>(done => { open = done })
  const w = await begin($, on, { gate, replies: ['zebra', 'zebra', 'zebra', 'zebra', 'zebra'] })
  let text = 'please'
  await edit($, type(text, ' '))
  await w.clock.advance(450)
  expect(w.calls.length).toBe(1)
  text += ' '
  for (const key of 'look at the numbers one more time before we go') {
    await edit($, type(text, key))
    text += key
    await w.clock.advance(100)
    if (text.length === 20) open()
    await w.clock.settle()
  }
  expect(w.calls.length).toBe(1)
  await w.clock.advance(450)
  await w.clock.settle()
  expect(w.calls.length).toBe(2)
})

test('a message with a paste: its text is not remembered, its typed part is judged', async ($, on) => {
  const store = new Map<string, unknown>()
  const w = await begin($, on, { store, history: OFTEN })
  await w.key(type('run the', ' '))
  await tab($)
  await edit($, type('run the tests now', ' [Pasted text #1 +60 lines]'))
  await send($, `run the tests now ${'WARN i cannot connect to the server\n'.repeat(60)}`)
  await w.clock.settle()
  expect(Object.values(readLearned(store.get('learned')).weeks)).toEqual([{ shown: 1, right: 1, tab: 1 }])
  expect((await ahead($)).text).toContain('Memory: 12 of your messages')
})

test('two sessions learning at once lose nothing', async ($, on) => {
  let isFirst = true
  const onStore = (store: Map<string, unknown>, versions: Map<string, number>) => {
    if (!isFirst) return
    isFirst = false
    store.set('learned', { shift: 1, judged: 5, weeks: {} })
    versions.set('learned', 1)
  }
  const store = new Map<string, unknown>()
  const w = await begin($, on, { store, onStore, history: OFTEN })
  await w.key(type('run the', ' '))
  await send($, 'run the tests now')
  await w.clock.settle()
  expect(readLearned(store.get('learned')).judged).toBe(6)
})

test('a log another session cleared stays cleared', { options: { debug: true } }, async ($, on) => {
  const w = await begin($, on, { replies: ['NONE', 'NONE'] })
  await w.key(type('my private draft', ' '))
  await w.clock.advance(2000)
  await w.clock.settle()
  const path = [...w.files.keys()].find(name => name.includes('debug')) ?? ''
  expect(w.files.get(path)).toContain('my private draft')
  w.files.set(path, '')
  w.setBox('')
  await w.key(type('later on', ' '))
  await w.clock.advance(2000)
  await w.clock.settle()
  expect(w.files.get(path)).toContain('later on')
  expect(w.files.get(path)).not.toContain('my private draft')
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

test('a long unbroken run costs no time', () => {
  const run = 'a'.repeat(50_000)
  const at = Date.now()
  expect(hasSecret(`${run} now`)).toBe(false)
  expect(split(`${run} b`).fragment).toBe('b')
  expect(Date.now() - at < 500).toBe(true)
})
