// What the person has typed before, and how sure a suggestion is.
//
// Every ending the model or the memory offers for a draft gets a chance of
// being exactly what is typed next, from how often the person went on that way
// after the same last one to five words. Only a likely one worth a Tab is
// shown. The weights were fitted on 827 drafts cut from one person's real
// messages, with none to all of the messages sent before each in memory, so
// they hold for someone new too. The README has the numbers.

// Where the phrase being typed ends: punctuation before a space or the end
// (not the dot in a path), or a joining word that starts a new thought.
export const PHRASE_END = /[?!.,;:]+(?=\s|$)|\s(?:and|but|so|or|also|like)\s/i

// Fewer letters than this are typed faster than they are read and taken.
export const MIN_USEFUL = 5
// The least chance of being right that is shown: while keys come, when a wrong
// one is only flicker, and once they pause. On 80 real messages replayed key by
// key, 0.4 was right 56% of the time; 0.16 25%, with four times the guesses.
export const WHILE_TYPING = 0.4
export const ON_PAUSE = 0.25
// A longer ending replaces a shorter one when it is at least this much as likely.
const GOES_ON = 0.6
// What a wrong suggestion costs the reader, in letters.
const WRONG_COST = 3
const MAX_RUN = 5
const MAX_WORDS = 6
const TAIL = 120
// Longer than anyone types: a paste.
const MAX_REMEMBERED = 4000
// How fast a person's own hit rate moves the bar, and how far it may.
const LEARN_RATE = 0.05
const MAX_SHIFT = 2

const WEIGHTS = [-3.936, -0.778, 0.625, 1.021, 0.329, 1.36, 0.533, -0.059, 1.435, 1.749, 0.193, 2.035, -0.494, 1.104, 0.498, 0.313, -2.259, -1.637, 2.101, 0.148, 0.943, 0.822, -0.954]

// Every message, oldest first, copies kept: how often counts.
export type Memory = { texts: string[]; lower: string[] }
export const emptyMemory = (): Memory => ({ texts: [], lower: [] })

export function remember(memory: Memory, text: string): void {
  const one = text.replace(/\s+/g, ' ').trim()
  if (one === '' || one.length > MAX_REMEMBERED) return
  const lower = one.toLowerCase()
  memory.lower.push(lower)
  // A few letters change length in lower case: the text then keeps that form.
  memory.texts.push(lower.length === one.length ? one : lower)
}

export type Pick = { rest: string; chance: number; isFromMemory: boolean }
type Ending = { at: number; from: number; text: string }

const cut = (text: string): string => {
  const at = PHRASE_END.exec(text)?.index ?? -1
  return at > 0 && text.slice(0, at).trim() !== '' ? text.slice(0, at) : text
}
const startsWith = (text: string, part: string) => text === part || text.startsWith(`${part} `)
const share = (endings: readonly Ending[], part: string) => endings.reduce((n, e) => n + (startsWith(e.text, part) ? 1 : 0), 0)
const firstWords = (text: string): string[] => {
  const words = text.split(' ').slice(0, MAX_WORDS)
  return words.map((_, i) => words.slice(0, i + 1).join(' '))
}

// How past messages went on after the draft's last 1, 2, ... MAX_RUN words.
function endingsOf(memory: Memory, base: string, fragment: string): Ending[][] {
  const words = base.split(' ').filter(Boolean)
  const levels: Ending[][] = []
  for (let run = 1; run <= Math.min(MAX_RUN, words.length); run++) {
    const key = `${words.slice(-run).join(' ')} `
    const last = levels[levels.length - 1]
    const search = last === undefined ? memory.lower.keys() : new Set(last.map(e => e.at)).values()
    const found: Ending[] = []
    for (const at of search) {
      const text = memory.lower[at] ?? ''
      for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
        const from = i + key.length
        if ((i === 0 || text[i - 1] === ' ') && text.startsWith(fragment, from) && text.length > from + fragment.length)
          found.push({ at, from, text: cut(text.slice(from, from + TAIL)) })
      }
    }
    if (found.length === 0) break
    levels.push(found)
  }
  return levels
}

function mostCommon(endings: readonly Ending[], n: number): string[] {
  const counts = new Map<string, number>()
  for (const e of endings) for (const part of firstWords(e.text)) counts.set(part, (counts.get(part) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, n).map(([part]) => part)
}

// The ending most worth showing after `draft`, and the best one whether shown
// or not (what the person then types says if its chance was right). `reply`:
// the model's ending, what follows the draft; undefined for none.
export function pick(memory: Memory, draft: string, reply: string | undefined, talk: string, shift = 0, bar = WHILE_TYPING): { shown?: Pick; best?: Pick } {
  const flat = draft.replace(/\s+/g, ' ').replace(/^ /, '')
  const at = flat.lastIndexOf(' ') + 1
  const base = flat.slice(0, at).toLowerCase()
  const fragment = flat.slice(at).toLowerCase()
  const levels = endingsOf(memory, base, fragment)
  const starts: Ending[] = []
  memory.lower.forEach((text, i) => {
    if (text.length > flat.length && text.startsWith(base + fragment)) starts.push({ at: i, from: base.length, text: cut(text.slice(base.length, base.length + TAIL)) })
  })
  const typed = flat.slice(at)
  const modelText = reply === undefined ? undefined : `${typed}${reply}`.replace(/\s+/g, ' ').trim()
  const model = modelText?.toLowerCase()
  const parts = new Set<string>(model === undefined ? [] : firstWords(model))
  for (const level of levels.slice(-2)) for (const part of mostCommon(level, 8)) parts.add(part)
  for (const part of mostCommon(starts, 5)) parts.add(part)

  const top = levels[levels.length - 1] ?? []
  const back = levels[levels.length - 2]
  const said = talk.toLowerCase()
  const lengthOfDraft = Math.log1p(flat.split(' ').filter(Boolean).length) / 3
  let best: Pick | undefined
  let shown: Pick | undefined
  let value = -Infinity
  const all: { part: string; pick: Pick }[] = []
  for (const part of parts) {
    const rest = part.slice(fragment.length)
    if (rest.trim().length < MIN_USEFUL || cut(part) !== part || /[.,?!;:]$/.test(part)) continue
    const shares: number[] = []
    for (let run = 0; run < 3; run++) {
      const level = levels[run]
      shares.push(level === undefined ? shares[run - 1] ?? 0 : share(level, part) / (level.length + 1))
    }
    const hits = share(top, part)
    const topShare = levels.length === 0 ? 0 : hits / (top.length + 1)
    const startHits = share(starts, part)
    const isModels = model !== undefined && startsWith(model, part) ? 1 : 0
    const words = part.split(' ')
    const long = words.filter(word => word.length > 3)
    const x = [
      1, shares[0] ?? 0, shares[1] ?? 0, shares[2] ?? 0, topShare,
      back === undefined ? topShare : share(back, part) / (back.length + 1),
      Math.log1p(hits), Math.log1p(top.length), levels.length / 5,
      startHits / (starts.length + 1), Math.log1p(startHits),
      isModels, isModels * topShare, isModels * (shares[0] ?? 0), model === part ? 1 : 0,
      words.length === 1 ? 1 : 0, words.length / 6, part.length / 30, fragment !== '' ? 1 : 0, lengthOfDraft,
      long.length === 0 ? 0 : long.filter(word => said.includes(word)).length / long.length, long.length === 0 ? 1 : 0,
      Math.min(1, Math.log1p(memory.texts.length) / 9),
    ]
    const chance = 1 / (1 + Math.exp(-x.reduce((sum, v, i) => sum + v * (WEIGHTS[i] ?? 0), shift)))
    // As they, or the model, wrote it: the lower case was only for matching.
    const seen = [...top, ...starts].findLast(e => startsWith(e.text, part))
    const written = isModels && modelText !== undefined && modelText.length === model?.length ? modelText
      : seen === undefined ? part : (memory.texts[seen.at] ?? '').slice(seen.from)
    const found: Pick = { rest: written.slice(fragment.length, part.length), chance, isFromMemory: !isModels }
    all.push({ part, pick: found })
    if (best === undefined || chance > best.chance) best = found
    const worth = chance * rest.length - (1 - chance) * WRONG_COST
    if (chance >= bar && worth > value) {
      value = worth
      shown = found
    }
  }
  // Nearly always goes on the same way: the whole of it, not one word a Tab.
  for (const next of all.sort((a, b) => a.part.length - b.part.length))
    if (shown !== undefined && next.part.startsWith(`${fragment}${shown.rest.toLowerCase()} `) && next.pick.chance >= GOES_ON * shown.chance) shown = next.pick
  return { ...(shown && { shown }), ...(best && { best }) }
}

// One outcome moves the person's own bar: up after a right one, down after a
// wrong one, further the less it was expected.
export const learn = (shift: number, chance: number, isRight: boolean): number =>
  Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, shift + LEARN_RATE * ((isRight ? 1 : 0) - chance)))
