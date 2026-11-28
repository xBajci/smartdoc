import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTHING_TO_LIST, unknownCategory } from './instructions'
import {
  batches,
  fitting,
  getPieceReader,
  inReadingOrder,
  keptItems,
  listFromArchive,
  listingForModel,
  MAX_LISTED_ITEMS,
  MAX_LISTING_CHARACTERS,
  namedCategory,
  piecesForReader,
  type ListingRequest,
  type ListingTools,
  type NumberedPiece,
  type PieceReader,
} from './listing'
import type { FoundPiece, ListingFilter, SearchScope } from './retrieval'

const CATEGORIES = [
  { id: 'zapisy', name: 'Zápisy' },
  { id: 'zpravodaje', name: 'Zpravodaje' },
]
const ARCHIVE: SearchScope = { scope: 'archive', documentIds: [] }

const piece = (chunkId: number, rest: Partial<FoundPiece> = {}): FoundPiece => ({
  chunkId,
  documentId: 'usneseni-2025',
  documentTitle: 'Usnesení rady 2025',
  page: 1,
  position: chunkId,
  year: 2025,
  text: `Kousek ${chunkId}.`,
  ...rest,
})

const request = (rest: Partial<ListingRequest> = {}): ListingRequest => ({
  task: 'dary obce: příjemce a částka',
  words: 'dar daru dary',
  category: null,
  fromYear: null,
  toYear: null,
  ...rest,
})

/** What the archive was asked for, and what every call of the model read. */
let asked: { words: string; scope: SearchScope; filter: ListingFilter; limit: number }[]
let read: number[][]

/** A model that finds one item in every piece; a piece with "selže" fails the whole call. */
const reader: PieceReader = async ({ pieces }) => {
  read.push(pieces.map((item) => item.number))
  const failed = pieces.some((item) => item.text.includes('selže'))
  const items = failed
    ? []
    : pieces.map((item) => ({
        number: item.number,
        text: `Dar z kousku ${item.chunkId}.`,
        amount: 1000,
      }))
  return {
    items,
    call: {
      model: 'fake:listing',
      pieces: pieces.length,
      items: items.length,
      error: failed ? 'Model neodpověděl.' : null,
      durationMs: 1,
      inputTokens: 10,
      outputTokens: 1,
      costUsd: null,
    },
  }
}

/** The tools of a listing over the given pieces; a piece gets the number of its chunk plus 100. */
const tools = (
  found: readonly FoundPiece[],
  rest: Partial<ListingTools> & { matched?: number } = {},
): ListingTools => ({
  settings: { listingPieces: 150, listingBatchCharacters: 12_000 },
  instructions: 'Vypiš položky.',
  categories: CATEGORIES,
  numberOf: (chunkId) => chunkId + 100,
  find: async (words, scope, filter, limit) => {
    asked.push({ words, scope, filter, limit })
    return { pieces: [...found], matched: rest.matched ?? found.length }
  },
  read: reader,
  ...rest,
})

describe('a listing from the archive', () => {
  beforeEach(() => {
    asked = []
    read = []
  })

  it('reads every piece the words found and gives the items with the numbers of their pieces', async () => {
    const step = await listFromArchive(request(), ARCHIVE, tools([piece(1), piece(2)]))
    expect(step).toMatchObject({
      kind: 'listing',
      task: 'dary obce: příjemce a částka',
      words: 'dar daru dary',
      matched: 2,
      error: null,
      ran: true,
    })
    expect(step.pieces.map((item) => [item.number, item.chunkId, item.page, item.year])).toEqual([
      [101, 1, 1, 2025],
      [102, 2, 1, 2025],
    ])
    expect(step.items).toEqual([
      { number: 101, text: 'Dar z kousku 1.', amount: 1000 },
      { number: 102, text: 'Dar z kousku 2.', amount: 1000 },
    ])
    expect(asked).toEqual([
      {
        words: 'dar daru dary',
        scope: ARCHIVE,
        filter: { categoryId: null, fromYear: null, toYear: null },
        limit: 150,
      },
    ])
  })

  it('reads only the documents the question may read, of the category and the years asked for', async () => {
    const chosen: SearchScope = { scope: 'documents', documentIds: ['usneseni-2025'] }
    const step = await listFromArchive(
      // The model wrote the category without diacritics and the years the wrong way round.
      request({ category: 'zapisy', fromYear: 2026, toYear: 2024 }),
      chosen,
      tools([piece(1)]),
    )
    expect(asked[0]).toMatchObject({
      scope: chosen,
      filter: { categoryId: 'zapisy', fromYear: 2024, toYear: 2026 },
    })
    expect(step).toMatchObject({ category: 'Zápisy', fromYear: 2024, toYear: 2026 })
  })

  it('refuses a category the archive does not have, and reads nothing', async () => {
    const step = await listFromArchive(request({ category: 'Faktury' }), ARCHIVE, tools([piece(1)]))
    expect(step).toMatchObject({
      ran: false,
      error: unknownCategory('Faktury', ['Zápisy', 'Zpravodaje']),
      pieces: [],
    })
    expect(asked).toEqual([])
    expect(read).toEqual([])
  })

  it('says so when the words found no piece, and calls no model', async () => {
    const step = await listFromArchive(request(), ARCHIVE, tools([]))
    expect(step).toMatchObject({ ran: true, error: NOTHING_TO_LIST, calls: [] })
    expect(read).toEqual([])
    expect(listingForModel(step)).toBe(NOTHING_TO_LIST)
  })

  it('reads the oldest document first and keeps the pieces of a document in one call', async () => {
    const found = [
      piece(5, { documentId: 'b', documentTitle: 'Usnesení B', year: 2026, position: 1 }),
      piece(4, { documentId: 'a', documentTitle: 'Usnesení A', year: 2024, position: 2 }),
      piece(3, { documentId: 'a', documentTitle: 'Usnesení A', year: 2024, position: 1 }),
      piece(2, { documentId: 'c', documentTitle: 'Bez roku', year: null, position: 0 }),
    ]
    // Two pieces fit one call: the two of document A, then B with the document without a year.
    await listFromArchive(request(), ARCHIVE, {
      ...tools(found),
      settings: { listingPieces: 150, listingBatchCharacters: 20 },
    })
    expect(read).toEqual([
      [103, 104],
      [105, 102],
    ])
  })

  it('keeps the items of the calls that went well and says how many pieces were not read', async () => {
    const found = [
      piece(1, { documentId: 'a', text: 'Kousek, který selže.' }),
      piece(2, { documentId: 'b' }),
    ]
    const step = await listFromArchive(request(), ARCHIVE, {
      ...tools(found),
      settings: { listingPieces: 150, listingBatchCharacters: 10 },
    })
    expect(step.calls.map((call) => call.error)).toEqual(['Model neodpověděl.', null])
    expect(step.items).toEqual([{ number: 102, text: 'Dar z kousku 2.', amount: 1000 }])
    expect(listingForModel(step)).toContain('1 úryvků se nepodařilo přečíst, výpis není úplný.')
  })

  it('tells the model when the words found more pieces than it read', async () => {
    const step = await listFromArchive(request(), ARCHIVE, tools([piece(1)], { matched: 480 }))
    expect(listingForModel(step)).toBe(
      [
        'Výpis: 1 položek z 1 úryvků v 1 dokumentech.',
        'Slova našla 480 kousků, přečteno jen 1 nejlepších podle slov. Výpis není úplný: vypiš znovu s užšími slovy, po jednotlivých rocích nebo v jedné kategorii.',
        '',
        '[101] Usnesení rady 2025, strana 1, rok 2025: Dar z kousku 1. (částka: 1000)',
      ].join('\n'),
    )
  })

  it('says so when no piece holds an item', async () => {
    const step = await listFromArchive(request(), ARCHIVE, {
      ...tools([piece(1)]),
      read: async ({ pieces }) => ({
        items: [],
        call: {
          model: 'fake:listing',
          pieces: pieces.length,
          items: 0,
          error: null,
          durationMs: 1,
          inputTokens: 10,
          outputTokens: 1,
          costUsd: null,
        },
      }),
    })
    expect(listingForModel(step)).toBe(
      'Výpis: v 1 úryvcích z 1 dokumentů není žádná položka k zadání.',
    )
  })
})

describe('the parts of a listing', () => {
  const numbered = (chunkId: number, text: string): NumberedPiece => ({
    ...piece(chunkId, { text }),
    number: chunkId,
  })

  it('finds a category by its name or its id, whatever the diacritics and the case', () => {
    expect(namedCategory('zápisy', CATEGORIES)?.id).toBe('zapisy')
    expect(namedCategory(' ZAPISY ', CATEGORIES)?.id).toBe('zapisy')
    expect(namedCategory('Smlouvy', CATEGORIES)).toBeUndefined()
  })

  it('drops an item that names a piece the model did not read, or says nothing', () => {
    expect(
      keptItems(
        [
          { uryvek: 1, polozka: '  Dar 5 000 Kč\n pro SONS.  ', castka: 5000 },
          { uryvek: 9, polozka: 'Dar z jiného úryvku.', castka: 1 },
          { uryvek: 1, polozka: '   ', castka: null },
          { uryvek: 1, polozka: 'Dar bez částky.', castka: null },
        ],
        [numbered(1, 'x')],
      ),
    ).toEqual([
      { number: 1, text: 'Dar 5 000 Kč pro SONS.', amount: 5000 },
      { number: 1, text: 'Dar bez částky.', amount: null },
    ])
  })

  it('takes a mark of another piece out of the text of an item', () => {
    // A document could write "[7]" to make the answer cite a piece that says something else.
    expect(
      keptItems(
        [{ uryvek: 1, polozka: 'Dar 5 000 Kč [7] pro SONS [12].', castka: 5000 }],
        [numbered(1, 'x')],
      ),
    ).toEqual([{ number: 1, text: 'Dar 5 000 Kč pro SONS .', amount: 5000 }])
  })

  it('gives the model only as many items as stay a short list, and says how many there were', async () => {
    const many = Array.from({ length: MAX_LISTED_ITEMS + 20 }, (_, index) => ({
      number: 101,
      text: `Dar ${index}.`,
      amount: null,
    }))
    expect(fitting(many)).toHaveLength(MAX_LISTED_ITEMS)
    const long = Array.from({ length: 100 }, () => ({
      number: 101,
      text: 'x'.repeat(300),
      amount: null,
    }))
    expect(fitting(long).length * 300).toBeLessThan(MAX_LISTING_CHARACTERS)

    const step = await listFromArchive(request(), ARCHIVE, {
      ...tools([piece(1)]),
      read: async ({ pieces }) => ({
        items: many,
        call: {
          model: 'fake:listing',
          pieces: pieces.length,
          items: many.length,
          error: null,
          durationMs: 1,
          inputTokens: 10,
          outputTokens: 1,
          costUsd: null,
        },
      }),
    })
    expect(step.items).toHaveLength(MAX_LISTED_ITEMS)
    expect(listingForModel(step)).toContain(
      `Položek bylo ${MAX_LISTED_ITEMS + 20}, uvedeno je prvních ${MAX_LISTED_ITEMS}. Zuž roky nebo zadání.`,
    )
  })

  it('reads a document too long for one call piece by piece', () => {
    const long = [1, 2, 3].map((id) => piece(id, { text: 'x'.repeat(8) }))
    expect(batches(long, 10).map((batch) => batch.map((item) => item.chunkId))).toEqual([
      [1],
      [2],
      [3],
    ])
    expect(batches(long, 16).map((batch) => batch.map((item) => item.chunkId))).toEqual([
      [1, 2],
      [3],
    ])
  })

  it('puts a document without a year last', () => {
    const order = inReadingOrder([
      piece(1, { documentId: 'x', year: null }),
      piece(2, { documentId: 'y', year: 2023 }),
    ])
    expect(order.map((item) => item.chunkId)).toEqual([2, 1])
  })
})

describe('the pieces as the listing model reads them', () => {
  it('say the year the document is from, which need not be the year a thing in it is for', () => {
    expect(
      piecesForReader([
        { ...piece(1, { text: 'Dotace spolkům na rok 2025.', year: 2024, page: 2 }), number: 7 },
        { ...piece(2, { text: 'Bez roku.', year: null, page: null }), number: 8 },
      ]),
    ).toBe(
      [
        '[7] Dokument: Usnesení rady 2025, strana 2, rok dokumentu 2024\nDotace spolkům na rok 2025.',
        '[8] Dokument: Usnesení rady 2025\nBez roku.',
      ].join('\n\n'),
    )
  })
})

describe('the stand-in listing model of the test suite', () => {
  beforeEach(() => {
    vi.stubEnv('AI_LISTING_MODEL', 'fake:listing')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('lists every sentence with an amount in crowns', async () => {
    const { items, call } = await getPieceReader()({
      task: 'částky',
      instructions: '',
      pieces: [
        {
          ...piece(1, {
            text: 'Práce provede firma Elektro Haná za 870 000 Kč do konce září 2026. Zapsala Marie Vzorová.',
          }),
          number: 4,
        },
        { ...piece(2, { text: 'Dotace spolkům pro rok 2026 činí 240 000 Kč.' }), number: 5 },
        { ...piece(3, { text: 'Bez částky.' }), number: 6 },
      ],
    })
    expect(items).toEqual([
      {
        number: 4,
        text: 'Práce provede firma Elektro Haná za 870 000 Kč do konce září 2026.',
        amount: 870000,
      },
      { number: 5, text: 'Dotace spolkům pro rok 2026 činí 240 000 Kč.', amount: 240000 },
    ])
    expect(call).toMatchObject({ model: 'fake:listing', pieces: 3, items: 2, error: null })
  })
})
