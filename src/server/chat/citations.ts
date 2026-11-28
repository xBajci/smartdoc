import type { ChatCitable, ChatSource, ChatTraceStep } from '../../chat/types'

/**
 * What an answer may cite of one step: the passages of a search, and of a
 * listing the pieces an item was found in. The model never saw the other
 * pieces a listing read, so a mark with one of their numbers points at nothing.
 */
export function citablesOf(step: ChatTraceStep): ChatCitable[] {
  if (step.kind === 'search') return step.passages
  if (step.kind !== 'listing') return []
  const listed = new Set(step.items.map((item) => item.number))
  return step.pieces.filter((piece) => listed.has(piece.number))
}

/** Every number a step gave out, cited or not; the numbers of a conversation go on after them. */
export function numbersOf(step: ChatTraceStep): number[] {
  if (step.kind === 'search') return step.passages.map((passage) => passage.number)
  if (step.kind === 'listing') return step.pieces.map((piece) => piece.number)
  return []
}

/**
 * Turns the model's marks into the visitor's: the model cites pieces by the
 * numbers the search gave them, the visitor sees sources numbered from one in
 * the order the answer uses them. Two pieces of the same page are one source.
 * A mark that points at no piece is removed.
 */
export function resolveCitations(
  text: string,
  passages: readonly ChatCitable[],
): { text: string; sources: ChatSource[] } {
  const byNumber = new Map(passages.map((passage) => [passage.number, passage]))
  const sources: ChatSource[] = []
  const numberOfPlace = new Map<string, number>()

  const renumbered = text.replace(/\[(\d+)\]/g, (_mark, digits: string) => {
    const passage = byNumber.get(Number(digits))
    if (passage === undefined) return ''
    const place = `${passage.documentId}#${passage.page ?? ''}`
    let number = numberOfPlace.get(place)
    if (number === undefined) {
      sources.push(
        passage.page === null
          ? { documentId: passage.documentId }
          : { documentId: passage.documentId, page: passage.page },
      )
      number = sources.length
      numberOfPlace.set(place, number)
    }
    return `[${number}]`
  })

  return {
    text: renumbered
      // The same source twice in a row says nothing more than once.
      .replace(/(\[\d+\])(\s*\1)+/g, '$1')
      .replace(/[ \t]+([.,;:!?])/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    sources,
  }
}
