import { generateText, Output } from 'ai'
import { z } from 'zod'
import type {
  ChatListedItem,
  ChatListedPiece,
  ChatListingCall,
  ChatTraceStep,
} from '../../chat/types'
import { FAKE_USAGE, reasonOf, spent, unspent } from '../ai/calls'
import { languageModel, modelName, modelSetting } from '../ai/models'
import { NOTHING_TO_LIST, unknownCategory } from './instructions'
import { chatTelemetry } from './mlflow'
import { findAllByWords, type FoundPiece, type SearchScope } from './retrieval'
import type { ChatSettings } from './settings'

/**
 * A listing answers a question that asks for all of something: every gift,
 * every contract with one company. A search gives the chat model only the few
 * best passages, so here every piece that holds the words is read by a small
 * model, which lists the items that belong to the task. The chat model gets
 * the short list, never the pieces.
 */
export type ListingStep = Extract<ChatTraceStep, { kind: 'listing' }>

/** What the chat model asks of a listing. */
export interface ListingRequest {
  /** What to list from the pieces, in words for the listing model. */
  task: string
  /** The words the pieces are found by; a piece with any of them is read. */
  words: string
  /** Name of a category to hold the listing to, as the model wrote it. */
  category: string | null
  fromYear: number | null
  toYear: number | null
}

/** A piece with the number an answer cites it by. */
export interface NumberedPiece extends FoundPiece {
  number: number
}

/** What one call of the listing model found in the pieces it read. */
export interface ReadPieces {
  items: ChatListedItem[]
  call: ChatListingCall
}

/**
 * Reads some pieces and lists what belongs to the task. It never fails: when
 * the model gives nothing usable, the call says why and has no items.
 */
export type PieceReader = (input: {
  task: string
  pieces: readonly NumberedPiece[]
  /** The skills of the place `chat-listing`, put together. */
  instructions: string
}) => Promise<ReadPieces>

export interface ListingTools {
  settings: Pick<ChatSettings, 'listingPieces' | 'listingBatchCharacters'>
  /** The skills of the place `chat-listing`, put together. */
  instructions: string
  /** The categories of the archive; the model names one by its name. */
  categories: readonly { id: string; name: string }[]
  /** Gives a piece the number the model cites it by; shared with the searches of the question. */
  numberOf: (chunkId: number) => number
  /** The archive in Postgres and the model of `.env`, unless a test gives its own. */
  find?: typeof findAllByWords
  read?: PieceReader
}

/** Calls of the listing model that run at once; the pieces of a big listing make many. */
const CALLS_AT_ONCE = 8
/** The most of one item the chat model is told, and the most items of one listing. */
const MAX_ITEM_CHARACTERS = 300
export const MAX_LISTED_ITEMS = 150
/**
 * The most output one call of the listing model may write. A call cut short
 * here gives no items and says so, like any call that failed.
 */
const MAX_READER_OUTPUT_TOKENS = 6000
/**
 * The most characters of items one listing gives the chat model. The model
 * gets them again with every later step and every later question, so a
 * listing must stay a short list.
 */
export const MAX_LISTING_CHARACTERS = 30_000
/** The most of the name of a document that a line of the listing shows. */
const MAX_TITLE_CHARACTERS = 120
/** The longest task and the longest words a listing takes; the task goes into every call. */
export const MAX_TASK_CHARACTERS = 500
export const MAX_WORDS_CHARACTERS = 400

/** The pieces as the listing model reads them. */
export function piecesForReader(pieces: readonly NumberedPiece[]): string {
  return pieces
    .map((piece) => {
      const place = piece.page === null ? '' : `, strana ${piece.page}`
      // The year a document is from is not always the year a thing in it is for.
      const from = piece.year === null ? '' : `, rok dokumentu ${piece.year}`
      return `[${piece.number}] Dokument: ${piece.documentTitle}${place}${from}\n${piece.text}`
    })
    .join('\n\n')
}

/** What the listing model is sent: the task, then the pieces. */
const readerMessage = (task: string, pieces: readonly NumberedPiece[]) =>
  `Co vypsat: ${task}\n\nÚryvky:\n\n${piecesForReader(pieces)}`

/** The items a model gave, held to the pieces it read: a number of another piece is dropped. */
export function keptItems(
  given: readonly { uryvek: number; polozka: string; castka: number | null }[],
  pieces: readonly NumberedPiece[],
): ChatListedItem[] {
  const numbers = new Set(pieces.map((piece) => piece.number))
  return given.flatMap((item): ChatListedItem[] => {
    const text = item.polozka
      // A mark like [12] in the text of an item would read as a citation of another piece.
      .replaceAll(/\[\d+\]/g, '')
      .replaceAll(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_ITEM_CHARACTERS)
    if (text === '' || !numbers.has(item.uryvek)) return []
    const amount = item.castka !== null && Number.isFinite(item.castka) ? item.castka : null
    return [{ number: item.uryvek, text, amount }]
  })
}

const aiReader: PieceReader = async ({ task, pieces, instructions }) => {
  const model = modelName('listing')
  const started = Date.now()
  try {
    const { output, usage } = await generateText({
      model: languageModel('listing'),
      telemetry: chatTelemetry(),
      // The rules are the same for every call of every listing, so they stay in the cache.
      providerOptions: {
        openai: { promptCacheKey: 'hm-archiv-listing' },
        anthropic: { cacheControl: { type: 'ephemeral' } },
      },
      instructions,
      messages: [{ role: 'user', content: readerMessage(task, pieces) }],
      maxOutputTokens: MAX_READER_OUTPUT_TOKENS,
      output: Output.object({
        schema: z.object({
          polozky: z
            .array(
              z.object({
                uryvek: z.number().int().describe('Číslo úryvku, ve kterém položka stojí.'),
                polozka: z.string().describe('Položka jednou krátkou větou.'),
                castka: z
                  .number()
                  .nullable()
                  .describe('Částka položky v korunách jako číslo; null, když žádnou nemá.'),
              }),
            )
            .describe('Položky k zadání; prázdné, když úryvky žádnou nemají.'),
        }),
      }),
    })
    const items = keptItems(output.polozky, pieces)
    return {
      items,
      call: {
        model,
        pieces: pieces.length,
        items: items.length,
        error: null,
        durationMs: Date.now() - started,
        ...spent(model, usage),
      },
    }
  } catch (caught) {
    return {
      items: [],
      call: {
        model,
        pieces: pieces.length,
        items: 0,
        error: reasonOf(caught),
        durationMs: Date.now() - started,
        ...unspent(model),
      },
    }
  }
}

/** A sentence with an amount in crowns, as documents write it: "870 000 Kč". */
const FAKE_SENTENCE = /[^.!?]*?(\d{1,3}(?: \d{3})+|\d+) Kč[^.!?]*[.!?]?/g

/**
 * A stand-in for the test suite (`AI_LISTING_MODEL=fake:listing`): every
 * sentence of a piece that names an amount in crowns is an item.
 */
const fakeReader: PieceReader = ({ pieces }) => {
  const model = modelName('listing')
  const items = pieces.flatMap((piece) =>
    [...piece.text.matchAll(FAKE_SENTENCE)].map((match): ChatListedItem => ({
      number: piece.number,
      text: match[0].trim(),
      amount: Number((match[1] ?? '').replaceAll(' ', '')),
    })),
  )
  return Promise.resolve({
    items,
    call: {
      model,
      pieces: pieces.length,
      items: items.length,
      error: null,
      durationMs: 1,
      ...spent(model, FAKE_USAGE),
    },
  })
}

export function getPieceReader(): PieceReader {
  return modelSetting('listing').provider === 'fake' ? fakeReader : aiReader
}

/** A name without diacritics and letter case, so "zapisy" finds "Zápisy". */
const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase().trim()

/** The category a model named, by its name or its id; `undefined` when the archive has none such. */
export function namedCategory<Category extends { id: string; name: string }>(
  name: string,
  categories: readonly Category[],
): Category | undefined {
  const wanted = plain(name)
  return categories.find(
    (category) => plain(category.name) === wanted || plain(category.id) === wanted,
  )
}

/** A year a model gave, when it is one; a document has no year before the first century or after 2999. */
const year = (value: number | null) =>
  value !== null && Number.isInteger(value) && value >= 1 && value <= 2999 ? value : null

/**
 * The order the pieces are read and listed in: the oldest document first, a
 * document without a year last, and the pieces of a document as they follow in it.
 */
export function inReadingOrder<Piece extends FoundPiece>(pieces: readonly Piece[]): Piece[] {
  return [...pieces].sort(
    (a, b) =>
      (a.year ?? Infinity) - (b.year ?? Infinity) ||
      a.documentTitle.localeCompare(b.documentTitle, 'cs') ||
      a.documentId.localeCompare(b.documentId) ||
      a.position - b.position,
  )
}

/**
 * Cuts the pieces into what one call reads: pieces up to `characters` in all.
 * The pieces of a document stay in one call when they fit, so the model sees an
 * item that runs over two pieces whole.
 */
export function batches<Piece extends FoundPiece>(
  pieces: readonly Piece[],
  characters: number,
): Piece[][] {
  const documents: Piece[][] = []
  for (const piece of pieces) {
    const last = documents.at(-1)
    if (last !== undefined && last[0]?.documentId === piece.documentId) last.push(piece)
    else documents.push([piece])
  }
  const size = (group: readonly Piece[]) => group.reduce((sum, piece) => sum + piece.text.length, 0)
  const made: Piece[][] = []
  let open: Piece[] = []
  const close = () => {
    if (open.length > 0) made.push(open)
    open = []
  }
  for (const document of documents) {
    if (size(open) + size(document) <= characters) {
      open.push(...document)
      continue
    }
    close()
    // A document too long for one call is read piece by piece.
    for (const piece of document) {
      if (open.length > 0 && size(open) + piece.text.length > characters) close()
      open.push(piece)
    }
  }
  close()
  return made
}

/** Runs the jobs a few at once and gives their results in the order of the jobs. */
async function someAtOnce<Result>(jobs: readonly (() => Promise<Result>)[]): Promise<Result[]> {
  const results: Result[] = []
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const index = next
      next += 1
      const job = jobs[index]
      if (job !== undefined) results[index] = await job()
    }
  }
  await Promise.all(Array.from({ length: Math.min(CALLS_AT_ONCE, jobs.length) }, worker))
  return results
}

/**
 * Makes one listing: finds every piece with the words among the documents the
 * question may read, has a small model read them a few at a time, and gives
 * the items it found. Only a refused listing has `ran: false`; a listing that
 * found nothing ran.
 */
export async function listFromArchive(
  request: ListingRequest,
  scope: SearchScope,
  tools: ListingTools,
): Promise<ListingStep> {
  const started = Date.now()
  const { settings, categories, numberOf } = tools
  const [first, second] = [year(request.fromYear), year(request.toYear)]
  // Years given the wrong way round still mean the range between them.
  const swapped = first !== null && second !== null && first > second
  const [fromYear, toYear] = swapped ? [second, first] : [first, second]
  const step = (rest: Partial<ListingStep>): ListingStep => ({
    kind: 'listing',
    task: request.task,
    words: request.words,
    category: request.category,
    fromYear,
    toYear,
    matched: 0,
    pieces: [],
    items: [],
    calls: [],
    error: null,
    ran: true,
    durationMs: Date.now() - started,
    ...rest,
  })

  const category =
    request.category === null || request.category.trim() === ''
      ? null
      : namedCategory(request.category, categories)
  if (category === undefined) {
    return step({
      ran: false,
      error: unknownCategory(
        request.category ?? '',
        categories.map((item) => item.name),
      ),
    })
  }

  const { pieces: found, matched } = await (tools.find ?? findAllByWords)(
    request.words,
    scope,
    { categoryId: category?.id ?? null, fromYear, toYear },
    settings.listingPieces,
  )
  if (found.length === 0) {
    return step({ category: category?.name ?? null, error: NOTHING_TO_LIST })
  }

  const numbered = inReadingOrder(found).map((piece): NumberedPiece => ({
    ...piece,
    number: numberOf(piece.chunkId),
  }))
  const read = tools.read ?? getPieceReader()
  const done = await someAtOnce(
    batches(numbered, settings.listingBatchCharacters).map(
      (pieces) => () => read({ task: request.task, pieces, instructions: tools.instructions }),
    ),
  )
  return step({
    category: category?.name ?? null,
    matched,
    pieces: numbered.map(
      ({ number, chunkId, documentId, documentTitle, page, year }): ChatListedPiece => ({
        number,
        chunkId,
        documentId,
        documentTitle,
        page,
        year,
      }),
    ),
    items: fitting(done.flatMap((batch) => batch.items)),
    calls: done.map((batch) => batch.call),
  })
}

/** The items that fit what a listing may give the model: the first ones, in the order they were read. */
export function fitting(items: readonly ChatListedItem[]): ChatListedItem[] {
  const kept: ChatListedItem[] = []
  let characters = 0
  for (const item of items.slice(0, MAX_LISTED_ITEMS)) {
    // The line of an item is its text and the name of its document.
    characters += item.text.length + MAX_TITLE_CHARACTERS
    if (characters > MAX_LISTING_CHARACTERS) break
    kept.push(item)
  }
  return kept
}

const amount = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2, useGrouping: false })

/** What the chat model is told a listing found: how much was read, what is missing, and the items. */
export function listingForModel(step: ListingStep): string {
  if (step.error !== null) return step.error
  const documents = new Set(step.pieces.map((piece) => piece.documentId)).size
  const pieceOf = new Map(step.pieces.map((piece) => [piece.number, piece]))
  const unread = step.calls.reduce((sum, call) => sum + (call.error === null ? 0 : call.pieces), 0)
  const listed = step.calls.reduce((sum, call) => sum + call.items, 0)
  const head = [
    step.items.length === 0
      ? `Výpis: v ${step.pieces.length} úryvcích z ${documents} dokumentů není žádná položka k zadání.`
      : `Výpis: ${step.items.length} položek z ${step.pieces.length} úryvků v ${documents} dokumentech.`,
    ...(step.matched > step.pieces.length
      ? [
          `Slova našla ${step.matched} kousků, přečteno jen ${step.pieces.length} nejlepších podle slov. Výpis není úplný: vypiš znovu s užšími slovy, po jednotlivých rocích nebo v jedné kategorii.`,
        ]
      : []),
    ...(unread > 0 ? [`${unread} úryvků se nepodařilo přečíst, výpis není úplný.`] : []),
    ...(listed > step.items.length
      ? [`Položek bylo ${listed}, uvedeno je prvních ${step.items.length}. Zuž roky nebo zadání.`]
      : []),
  ]
  const lines = step.items.map((item) => {
    const piece = pieceOf.get(item.number)
    const title =
      piece === undefined ? '' : ` ${piece.documentTitle.slice(0, MAX_TITLE_CHARACTERS)}`
    const page =
      piece === undefined || piece.page === null || piece.page === undefined
        ? ''
        : `, strana ${piece.page}`
    const from = piece?.year === null || piece?.year === undefined ? '' : `, rok ${piece.year}`
    const sum = item.amount === null ? '' : ` (částka: ${amount.format(item.amount)})`
    return `[${item.number}]${title}${page}${from}: ${item.text}${sum}`
  })
  return [head.join('\n'), ...(lines.length === 0 ? [] : [lines.join('\n')])].join('\n\n')
}
