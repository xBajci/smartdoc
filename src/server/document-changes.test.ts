import { describe, expect, it } from 'vitest'
import type { DocumentChanges } from '../archive/types'
import { cs } from '../copy/cs'
import type { Summary } from './ai/reader'
import {
  atUpload,
  byAdministrator,
  byProcessing,
  categoryChoice,
  dayOfAdding,
  titleAfter,
  type Current,
  type Found,
} from './document-changes'

/** A document as an upload leaves it: named after its file, in the fallback category, with no date, not read yet. */
const uploaded: Current = {
  title: 'zapis-2021',
  titleSource: 'filename',
  categoryId: 'nezarazene',
  categorySource: 'default',
  issuedYear: null,
  issuedOn: null,
  issuedYearSource: null,
  addedAt: new Date('2026-12-04T12:22:00Z'),
  hasText: null,
}

const summary = (found: Partial<Summary> = {}): Summary => ({
  title: 'Zápis ze zasedání',
  shortDescription: ' Zápis z jednání zastupitelstva. ',
  issuedYear: null,
  issuedOn: null,
  ...found,
})

const found = (of: Partial<Summary> = {}, text = 'Text zápisu.'): Found => ({
  text,
  pageCount: 2,
  summary: summary(of),
})

const minutes = { id: 'zapisy', name: 'Zápisy' }

describe('what an upload writes', () => {
  it("makes a chosen category the administrator's and a guessed year not", () => {
    expect(atUpload(true, 2021)).toEqual({ categorySource: 'manual', issuedYearSource: 'auto' })
    expect(atUpload(false, null)).toEqual({ categorySource: 'default', issuedYearSource: null })
  })
})

describe('what an edit of the administrator writes', () => {
  const edit = (changes: Partial<DocumentChanges>): DocumentChanges => ({
    title: uploaded.title,
    categoryId: uploaded.categoryId,
    customDescription: '',
    issuedYear: uploaded.issuedYear,
    issuedOn: uploaded.issuedOn,
    ...changes,
  })

  it('leaves the source of every value the administrator did not change', () => {
    expect(byAdministrator(uploaded, edit({ customDescription: ' Poznámka ' }))).toMatchObject({
      titleSource: 'filename',
      categorySource: 'default',
      issuedYearSource: null,
      customDescription: 'Poznámka',
    })
  })

  it("makes a changed name, category and date the administrator's", () => {
    expect(
      byAdministrator(uploaded, edit({ title: 'Zápis', categoryId: 'zapisy', issuedYear: 2021 })),
    ).toMatchObject({
      title: 'Zápis',
      titleSource: 'manual',
      categoryId: 'zapisy',
      categorySource: 'manual',
      issuedYear: 2021,
      issuedYearSource: 'manual',
    })
  })

  it('takes the year from a whole date', () => {
    expect(
      byAdministrator(uploaded, edit({ issuedYear: 1999, issuedOn: '2021-05-17' })),
    ).toMatchObject({ issuedYear: 2021, issuedOn: '2021-05-17', issuedYearSource: 'manual' })
  })

  it('keeps the name when the administrator empties it', () => {
    expect(byAdministrator(uploaded, edit({ title: '  ' }))).toMatchObject({
      title: 'zapis-2021',
      titleSource: 'filename',
    })
  })

  it('gives a date the administrator removed back to processing', () => {
    const dated: Current = { ...uploaded, issuedYear: 2021, issuedYearSource: 'manual' }
    expect(byAdministrator(dated, edit({ issuedYear: null }))).toMatchObject({
      issuedYear: null,
      issuedYearSource: null,
    })
  })
})

describe('what a processing run writes', () => {
  it('names, dates and files a document nobody has touched', () => {
    const { values, kept } = byProcessing(
      uploaded,
      found({ issuedOn: '2021-05-17' }),
      minutes,
      2026,
    )
    expect(values).toEqual({
      status: 'ready',
      extractedText: 'Text zápisu.',
      shortDescription: 'Zápis z jednání zastupitelstva.',
      hasText: true,
      pageCount: 2,
      title: 'Zápis ze zasedání',
      titleSource: 'auto',
      issuedYear: 2021,
      issuedOn: '2021-05-17',
      issuedYearSource: 'auto',
      categoryId: 'zapisy',
      categorySource: 'auto',
    })
    expect(kept).toEqual([])
  })

  it('replaces what an earlier run wrote', () => {
    const processed: Current = {
      ...uploaded,
      title: 'Starý název',
      titleSource: 'auto',
      issuedYear: 2019,
      issuedYearSource: 'auto',
      categorySource: 'auto',
    }
    expect(
      byProcessing(processed, found({ issuedYear: 2021 }), minutes, 2026).values,
    ).toMatchObject({
      title: 'Zápis ze zasedání',
      issuedYear: 2021,
      issuedOn: null,
      categoryId: 'zapisy',
    })
  })

  it('never replaces a name, a date or a category the administrator typed', () => {
    const edited: Current = {
      ...uploaded,
      title: 'Název od správce',
      titleSource: 'manual',
      categoryId: 'smlouvy',
      categorySource: 'manual',
      issuedYear: 2020,
      issuedOn: null,
      issuedYearSource: 'manual',
    }
    const { values, kept } = byProcessing(edited, found({ issuedOn: '2021-05-17' }), minutes, 2026)
    expect(values).toEqual({
      status: 'ready',
      extractedText: 'Text zápisu.',
      shortDescription: 'Zápis z jednání zastupitelstva.',
      hasText: true,
      pageCount: 2,
    })
    expect(kept).toEqual([cs.trace.titleKept, cs.trace.yearKept])
    expect(titleAfter(edited, summary())).toBe('Název od správce')
    expect(categoryChoice(edited, 'Text zápisu.')).toBe('kept')
  })

  it('keeps the name when the content gives none', () => {
    const { values, kept } = byProcessing(uploaded, found({ title: '  ' }), undefined, 2026)
    expect(values).not.toHaveProperty('title')
    expect(values).not.toHaveProperty('categoryId')
    expect(kept).toEqual([cs.trace.titleEmpty])
    expect(titleAfter(uploaded, summary({ title: '' }))).toBe('zapis-2021')
  })

  it('dates a new document by the day it was added when the content gives no date', () => {
    const { values, kept, dateNote } = byProcessing(uploaded, found(), minutes, 2026)
    expect(values).toMatchObject({
      issuedYear: 2026,
      issuedOn: '2026-12-04',
      issuedYearSource: 'auto',
    })
    expect(kept).toEqual([])
    expect(dateNote).toContain('4. 12. 2026')
    // A date from the content needs no such note.
    expect(byProcessing(uploaded, found({ issuedYear: 2021 }), minutes, 2026).dateNote).toBeNull()
  })

  it('takes the day of adding from the calendar in Czechia', () => {
    // 22:48 in Prague is still the third; an hour later in winter is the next day.
    expect(dayOfAdding(new Date('2026-12-03T21:48:00Z'))).toEqual({
      issuedYear: 2026,
      issuedOn: '2026-12-03',
    })
    expect(dayOfAdding(new Date('2026-12-31T23:30:00Z'))).toEqual({
      issuedYear: 2027,
      issuedOn: '2027-01-01',
    })
  })

  it('leaves an older document without a date as it is when it is read again', () => {
    const read: Current = { ...uploaded, hasText: true }
    const { values, kept, dateNote } = byProcessing(read, found(), minutes, 2026)
    expect(values).not.toHaveProperty('issuedYear')
    expect(values).not.toHaveProperty('issuedOn')
    expect(kept).toEqual([cs.trace.yearUnknown])
    expect(dateNote).toBeNull()
  })

  it('does not replace a year from the file name by the day of adding', () => {
    const guessed: Current = { ...uploaded, issuedYear: 2021, issuedYearSource: 'auto' }
    const { values, kept } = byProcessing(guessed, found(), minutes, 2026)
    expect(values).not.toHaveProperty('issuedYear')
    expect(values).not.toHaveProperty('issuedOn')
    expect(kept).toEqual([cs.trace.yearUnknown])
  })

  it('drops a date outside the years a document may carry', () => {
    // Read before, so the day of adding does not stand in for the dropped date.
    const read: Current = { ...uploaded, hasText: true }
    expect(
      byProcessing(read, found({ issuedOn: '2031-01-01' }), undefined, 2026).values,
    ).not.toHaveProperty('issuedOn')
    expect(
      byProcessing(uploaded, found({ issuedYear: 2027 }), undefined, 2026).values,
    ).toMatchObject({ issuedYear: 2027, issuedOn: null })
    expect(
      byProcessing(read, found({ issuedYear: 999 }), undefined, 2026).values,
    ).not.toHaveProperty('issuedYear')
    // A new document with such a date counts as one without a date.
    expect(
      byProcessing(uploaded, found({ issuedOn: '2031-01-01' }), undefined, 2026).values,
    ).toMatchObject({ issuedYear: 2026, issuedOn: '2026-12-04' })
  })

  it('writes a document without text as one, and asks for no category', () => {
    const empty: Found = { text: '', pageCount: 1, summary: null }
    expect(byProcessing(uploaded, empty, undefined, 2026).values).toEqual({
      status: 'ready',
      extractedText: '',
      shortDescription: '',
      hasText: false,
      pageCount: 1,
      issuedYear: 2026,
      issuedOn: '2026-12-04',
      issuedYearSource: 'auto',
    })
    expect(categoryChoice(uploaded, '')).toBe('no-text')
    expect(categoryChoice(uploaded, 'Text.')).toBe('ask')
  })

  it('names every stored value by its column, the category with its name', () => {
    const { saved } = byProcessing(uploaded, found(), minutes, 2026)
    expect(saved.map(({ target }) => target)).toEqual([
      'documents.status',
      'documents.auto_description',
      'documents.short_description',
      'documents.has_text',
      'documents.page_count',
      'documents.title',
      'documents.title_source',
      'documents.issued_year',
      'documents.issued_on',
      'documents.issued_year_source',
      'documents.category_id',
      'documents.category_source',
    ])
    expect(saved.find(({ target }) => target === 'documents.category_id')?.value).toBe(
      'zapisy (Zápisy)',
    )
  })
})
