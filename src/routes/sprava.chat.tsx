import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { formatUsd } from '~/archive/format'
import type {
  ChatAnswer,
  ChatFeedbackFilter,
  ChatHit,
  ChatConversationSummary,
  ChatTrace,
  ChatTraceStep,
  ChatTraceSummary,
} from '~/chat/types'
import { Icon } from '~/components/Icon'
import { cs, fill } from '~/copy/cs'
import {
  askArchiveFn,
  getChatConversationFn,
  getChatConversationsFn,
  getChatTraceFn,
} from '~/server/chat/functions'

/** The filters of the list as the address names them; the list of all conversations has no name. */
const FILTER_NAMES: Readonly<Record<string, ChatFeedbackFilter>> = {
  's-hodnocenim': 'rated',
  kladne: 'helpful',
  zaporne: 'unhelpful',
}
const FILTERS: readonly { filter: ChatFeedbackFilter; hodnoceni?: string }[] = [
  { filter: 'all' },
  ...Object.entries(FILTER_NAMES).map(([hodnoceni, filter]) => ({ filter, hodnoceni })),
]

export const Route = createFileRoute('/sprava/chat')({
  // `hodnoceni` lists only the conversations with that feedback, so a reload keeps the filter.
  validateSearch: (search: Record<string, unknown>): { hodnoceni?: string } =>
    typeof search.hodnoceni === 'string' && Object.hasOwn(FILTER_NAMES, search.hodnoceni)
      ? { hodnoceni: search.hodnoceni }
      : {},
  loaderDeps: ({ search: { hodnoceni } }) => ({
    filter: (hodnoceni === undefined ? undefined : FILTER_NAMES[hodnoceni]) ?? 'all',
  }),
  loader: ({ deps }) => getChatConversationsFn({ data: { filter: deps.filter } }),
  component: ChatDebugger,
})

const dateTime = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'medium' })
const count = new Intl.NumberFormat('cs-CZ')
const seconds = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 })
const score = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 4 })
const weight = new Intl.NumberFormat('cs-CZ', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const percent = (share: number) => Math.round(share * 100)

/** Mean of the scores that are known, or `null` when none is. */
function mean(scores: readonly (number | null)[]): number | null {
  const known = scores.filter((value) => value !== null)
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0) / known.length
}
const average = (scores: readonly (number | null)[]) => weight.format(mean(scores) ?? 0)

const took = (ms: number) => fill(cs.chatDebug.duration, { seconds: seconds.format(ms / 1000) })
const cost = (usd: number | null) => (usd === null ? cs.costs.unknownPrice : formatUsd(usd))

function Facts({ facts }: Readonly<{ facts: readonly (string | null)[] }>) {
  return (
    <ul className="call__facts">
      {facts
        .filter((fact) => fact !== null)
        .map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
    </ul>
  )
}

function Branch({
  title,
  scoreLabel,
  hits,
}: Readonly<{ title: string; scoreLabel: string; hits: readonly ChatHit[] }>) {
  return (
    <div className="trace-branch">
      <h4>{title}</h4>
      {hits.length === 0 ? (
        <p className="field-hint">{cs.chatDebug.nothing}</p>
      ) : (
        <table className="trace-table">
          <thead>
            <tr>
              <th scope="col">{cs.chatDebug.columnRank}</th>
              <th scope="col">{cs.chatDebug.columnDocument}</th>
              <th scope="col">{cs.chatDebug.columnPage}</th>
              <th scope="col">{scoreLabel}</th>
            </tr>
          </thead>
          <tbody>
            {hits.map((hit) => (
              <tr key={hit.chunkId}>
                <td>{hit.rank}</td>
                <td>{hit.documentTitle}</td>
                <td>{hit.page ?? '–'}</td>
                <td>{score.format(hit.score)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** The parameters of a calculation, one value per line, as the model gave them. */
function readable(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2)
  } catch {
    return json
  }
}

function Calculation({
  step,
}: Readonly<{ step: Extract<ChatTraceStep, { kind: 'calculation' }> }>) {
  return (
    <li className="call trace-step trace-step--calculation">
      <h3>{cs.chatDebug.calculationStep}</h3>
      <Facts
        facts={[
          took(step.durationMs),
          step.error === null
            ? cs.chatDebug.calculationCounted
            : cs.chatDebug.calculationNotCounted,
        ]}
      />
      <h4>{cs.chatDebug.calculationScript}</h4>
      <pre className="extracted-text">{step.script}</pre>
      <h4>{cs.chatDebug.calculationParameters}</h4>
      <pre className="extracted-text">{readable(step.parameters)}</pre>
      {step.error === null ? (
        <>
          <h4>{cs.chatDebug.calculationResult}</h4>
          <pre className="extracted-text">{step.result}</pre>
        </>
      ) : (
        <p className="extracted-text call__error">
          {step.ran ? cs.chatDebug.calculationFailed : cs.chatDebug.calculationRefused}:{' '}
          {step.error}
        </p>
      )}
    </li>
  )
}

/** A listing: what was asked, how much was read, and the items the chat model got. */
function Listing({ step }: Readonly<{ step: Extract<ChatTraceStep, { kind: 'listing' }> }>) {
  const pieceOf = new Map(step.pieces.map((piece) => [piece.number, piece]))
  const failed = step.calls.filter((call) => call.error !== null)
  const spentOn = step.calls.reduce(
    (sum, call) => ({
      inputTokens: sum.inputTokens + call.inputTokens,
      cachedInputTokens: sum.cachedInputTokens + (call.cachedInputTokens ?? 0),
      outputTokens: sum.outputTokens + call.outputTokens,
    }),
    { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
  )
  const priced = step.calls.flatMap((call) => (call.costUsd === null ? [] : [call.costUsd]))
  const year = (value: number | null) =>
    value === null ? cs.chatDebug.listingAnyYear : String(value)
  return (
    <li className="call trace-step trace-step--listing">
      <h3>{fill(cs.chatDebug.listingStep, { task: step.task })}</h3>
      <Facts
        facts={[
          step.calls[0]?.model ?? null,
          fill(cs.chatDebug.listingWords, { words: step.words }),
          step.category === null
            ? null
            : fill(cs.chatDebug.listingCategory, { category: step.category }),
          step.fromYear === null && step.toYear === null
            ? null
            : fill(cs.chatDebug.listingYears, {
                from: year(step.fromYear),
                to: year(step.toYear),
              }),
          took(step.durationMs),
          step.ran ? cs.chatDebug.listingCounted : cs.chatDebug.listingNotCounted,
        ]}
      />
      {step.calls.length === 0 ? null : (
        <Facts
          facts={[
            fill(cs.chatDebug.listingRead, {
              pieces: step.pieces.length,
              matched: step.matched,
              documents: new Set(step.pieces.map((piece) => piece.documentId)).size,
            }),
            fill(cs.chatDebug.listingCalls, { calls: step.calls.length, failed: failed.length }),
            tokens(spentOn),
            cost(priced.length === 0 ? null : priced.reduce((sum, usd) => sum + usd, 0)),
          ]}
        />
      )}
      {step.error === null ? null : (
        <p className="extracted-text call__error">
          {step.ran ? cs.chatDebug.listingNothing : cs.chatDebug.listingRefused}: {step.error}
        </p>
      )}
      {failed.map((call, index) => (
        <p key={index} className="extracted-text call__error">
          {fill(cs.chatDebug.listingCallFailed, { pieces: call.pieces })}: {call.error}
        </p>
      ))}
      {step.error !== null ? null : (
        <>
          <h4>{fill(cs.chatDebug.listingItems, { count: step.items.length })}</h4>
          {step.items.length === 0 ? (
            <p className="field-hint">{cs.chatDebug.listingNoItems}</p>
          ) : (
            <ol className="trace-passages">
              {step.items.map((item, index) => {
                const piece = pieceOf.get(item.number)
                return (
                  <li key={index}>
                    <strong>
                      {fill(cs.chatDebug.listingItem, {
                        number: item.number,
                        title: piece?.documentTitle ?? '',
                      })}
                    </strong>
                    {piece === undefined || piece.page === null ? null : (
                      <span> {fill(cs.chatDebug.passagePage, { page: piece.page })}</span>
                    )}
                    {item.amount === null ? null : (
                      <span>
                        {' '}
                        {fill(cs.chatDebug.listingAmount, { amount: count.format(item.amount) })}
                      </span>
                    )}
                    <p className="extracted-text">{item.text}</p>
                  </li>
                )
              })}
            </ol>
          )}
        </>
      )}
    </li>
  )
}

/** Tokens of a model call, with the part of the input that came from the cache. */
function tokens(step: { inputTokens: number; cachedInputTokens?: number; outputTokens: number }) {
  return (step.cachedInputTokens ?? 0) === 0
    ? fill(cs.chatDebug.tokens, {
        input: count.format(step.inputTokens),
        output: count.format(step.outputTokens),
      })
    : fill(cs.chatDebug.tokensCached, {
        input: count.format(step.inputTokens),
        cached: count.format(step.cachedInputTokens ?? 0),
        output: count.format(step.outputTokens),
      })
}

function Rewrite({ step }: Readonly<{ step: Extract<ChatTraceStep, { kind: 'rewrite' }> }>) {
  return (
    <li className="call trace-step trace-step--model">
      <h3>{cs.chatDebug.rewriteStep}</h3>
      <Facts facts={[step.model, tokens(step), took(step.durationMs), cost(step.costUsd)]} />
      {step.queries.length === 0 ? (
        <p className="field-hint">{cs.chatDebug.rewriteNoQueries}</p>
      ) : (
        step.queries.map((query) => (
          <p key={query} className="trace-step__asks">
            <Icon name="search" size={15} />
            {cs.chatDebug.rewriteQuery}: <strong>{query}</strong>
          </p>
        ))
      )}
      {step.error === null ? null : (
        <p className="extracted-text call__error">
          {cs.chatDebug.rewriteFailed}: {step.error}
        </p>
      )}
    </li>
  )
}

function Summary({ step }: Readonly<{ step: Extract<ChatTraceStep, { kind: 'summary' }> }>) {
  return (
    <li className="call trace-step trace-step--model">
      <h3>{cs.chatDebug.summaryStep}</h3>
      <Facts
        facts={[
          step.model,
          fill(cs.chatDebug.summaryQuestions, { count: step.questions }),
          tokens(step),
          took(step.durationMs),
          cost(step.costUsd),
        ]}
      />
      {step.error === null ? (
        <p className="extracted-text">{step.text}</p>
      ) : (
        <p className="extracted-text call__error">
          {cs.chatDebug.summaryFailed}: {step.error}
        </p>
      )}
    </li>
  )
}

function Step({ step }: Readonly<{ step: ChatTraceStep }>) {
  if (step.kind === 'summary') return <Summary step={step} />
  if (step.kind === 'rewrite') return <Rewrite step={step} />
  if (step.kind === 'model') {
    return (
      <li className="call trace-step trace-step--model">
        <h3>{fill(cs.chatDebug.modelStep, { step: step.step })}</h3>
        <Facts facts={[step.model, tokens(step), took(step.durationMs), cost(step.costUsd)]} />
        {step.searches.map((query) => (
          <p key={query} className="trace-step__asks">
            <Icon name="search" size={15} />
            {cs.chatDebug.asksSearch}: <strong>{query}</strong>
          </p>
        ))}
        {(step.refusedSearches ?? []).map((query) => (
          <p key={query} className="trace-step__asks">
            <Icon name="search" size={15} />
            {cs.chatDebug.asksSearchRefused}: <strong>{query}</strong>
          </p>
        ))}
        {(step.listings ?? 0) === 0 ? null : (
          <p className="trace-step__asks">
            <Icon name="list" size={15} />
            {fill(cs.chatDebug.asksListing, { count: step.listings ?? 0 })}
          </p>
        )}
        {(step.calculations ?? 0) === 0 ? null : (
          <p className="trace-step__asks">
            <Icon name="calculator" size={15} />
            {fill(cs.chatDebug.asksCalculation, { count: step.calculations ?? 0 })}
          </p>
        )}
        {step.text === '' ? null : (
          <>
            <h4>{cs.chatDebug.modelText}</h4>
            <p className="extracted-text">{step.text}</p>
          </>
        )}
      </li>
    )
  }

  if (step.kind === 'calculation') return <Calculation step={step} />
  if (step.kind === 'listing') return <Listing step={step} />

  const { weights, rerank, baseline } = step
  const reranked = rerank !== undefined && rerank.error === null
  const rank = (value: number | null) =>
    value === null ? cs.chatDebug.notFoundByBranch : String(value)
  return (
    <li className="call trace-step trace-step--search">
      <h3>{fill(cs.chatDebug.searchStep, { query: step.query })}</h3>
      <Facts
        facts={[
          took(step.durationMs),
          fill(cs.chatDebug.embeddingTokens, { tokens: count.format(step.embeddingTokens) }),
        ]}
      />
      {weights === undefined ? null : (
        <div className="trace-decision">
          <h4>
            {fill(cs.chatDebug.weights, {
              words: weight.format(weights.words),
              meaning: weight.format(weights.meaning),
            })}
          </h4>
          {weights.error === null ? (
            <Facts
              facts={[
                weights.model,
                fill(cs.chatDebug.weightsWhy, {
                  exact: percent(weights.exact),
                  both: percent(weights.both),
                  paraphrase: percent(weights.paraphrase),
                }),
                weights.durationMs === undefined ? null : took(weights.durationMs),
                weights.costUsd === undefined ? null : cost(weights.costUsd),
              ]}
            />
          ) : (
            <p className="extracted-text call__error">
              {cs.chatDebug.weightsFailed}: {weights.error}
            </p>
          )}
        </div>
      )}
      <div className="trace-branches">
        <Branch
          title={cs.chatDebug.wordsBranch}
          scoreLabel={cs.chatDebug.columnScore}
          hits={step.words}
        />
        <Branch
          title={cs.chatDebug.meaningBranch}
          scoreLabel={cs.chatDebug.columnDistance}
          hits={step.meaning}
        />
      </div>
      {rerank === undefined ? null : (
        <div className="trace-decision">
          <h4>{cs.chatDebug.rerank}</h4>
          {rerank.error === null ? (
            <>
              <Facts
                facts={[
                  rerank.model,
                  fill(cs.chatDebug.tokens, {
                    input: count.format(rerank.inputTokens),
                    output: count.format(rerank.outputTokens),
                  }),
                  took(rerank.durationMs),
                  cost(rerank.costUsd),
                ]}
              />
              <table className="trace-table">
                <thead>
                  <tr>
                    <th scope="col">{cs.chatDebug.columnRerank}</th>
                    <th scope="col">{cs.chatDebug.columnPlainRank}</th>
                    <th scope="col">{cs.chatDebug.columnFusedRank}</th>
                    <th scope="col">{cs.chatDebug.columnDocument}</th>
                    <th scope="col">{cs.chatDebug.columnPage}</th>
                    <th scope="col">{cs.chatDebug.columnKept}</th>
                    <th scope="col">{cs.chatDebug.columnBaselineKept}</th>
                  </tr>
                </thead>
                <tbody>
                  {rerank.candidates.map((candidate) => (
                    <tr key={candidate.chunkId}>
                      <td>{score.format(candidate.score)}</td>
                      <td>{candidate.plainRank ?? '–'}</td>
                      <td>{candidate.fusedRank}</td>
                      <td>{candidate.documentTitle}</td>
                      <td>{candidate.page ?? '–'}</td>
                      <td>{candidate.kept ? cs.chatDebug.kept : cs.chatDebug.dropped}</td>
                      <td>
                        {candidate.baselineKept === true ? cs.chatDebug.kept : cs.chatDebug.dropped}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="extracted-text call__error">
              {cs.chatDebug.rerankFailed}: {rerank.error}
            </p>
          )}
        </div>
      )}
      <h4>{reranked ? cs.chatDebug.fusedReranked : cs.chatDebug.fused}</h4>
      {step.passages.length === 0 ? (
        <p className="field-hint">{cs.chatDebug.nothing}</p>
      ) : (
        <ol className="trace-passages">
          {step.passages.map((passage) => (
            <li key={passage.chunkId}>
              <details>
                <summary>
                  <strong>
                    {fill(cs.chatDebug.passage, {
                      number: passage.number,
                      title: passage.documentTitle,
                    })}
                  </strong>
                  {passage.page === null ? null : (
                    <span>{fill(cs.chatDebug.passagePage, { page: passage.page })}</span>
                  )}
                  <span>
                    {fill(cs.chatDebug.passageRanks, {
                      words: rank(passage.wordRank),
                      meaning: rank(passage.meaningRank),
                      score: score.format(passage.fusedScore),
                    })}
                  </span>
                  {passage.rerankScore === undefined || passage.fusedRank === undefined ? null : (
                    <span>
                      {fill(cs.chatDebug.passageRerank, {
                        rank: passage.fusedRank,
                        score: score.format(passage.rerankScore),
                      })}
                    </span>
                  )}
                </summary>
                <p className="extracted-text">{passage.text}</p>
              </details>
            </li>
          ))}
        </ol>
      )}
      {baseline === undefined || baseline.length === 0 ? null : (
        <div className="trace-decision trace-compare">
          <h4>{cs.chatDebug.compare}</h4>
          {mean(baseline.map((item) => item.score)) === null ? null : (
            <p className="field-hint">
              {fill(cs.chatDebug.compareSame, {
                same: baseline.filter((item) => item.kept).length,
                total: baseline.length,
                with: average(step.passages.map((passage) => passage.rerankScore ?? null)),
                without: average(baseline.map((item) => item.score)),
              })}
            </p>
          )}
          <ol className="trace-passages">
            {baseline.map((item) => (
              <li key={item.chunkId}>
                <details>
                  <summary>
                    <strong>
                      {fill(cs.chatDebug.baselinePassage, {
                        rank: item.rank,
                        title: item.documentTitle,
                      })}
                    </strong>
                    {item.page === null ? null : (
                      <span>{fill(cs.chatDebug.passagePage, { page: item.page })}</span>
                    )}
                    {item.score === null ? null : (
                      <span>
                        {fill(cs.chatDebug.baselineScore, { score: score.format(item.score) })}
                      </span>
                    )}
                    <span>{item.kept ? cs.chatDebug.compareBoth : cs.chatDebug.compareOnly}</span>
                  </summary>
                  <p className="extracted-text">{item.text}</p>
                </details>
              </li>
            ))}
          </ol>
        </div>
      )}
    </li>
  )
}

function TraceDetail({ trace }: Readonly<{ trace: ChatTrace }>) {
  const { instructions, rewriteInstructions, ...numbers } = trace.setup
  return (
    <div className="trace">
      <Facts
        facts={[
          trace.model,
          trace.scope === 'archive' ? cs.chatDebug.scopeArchive : cs.chatDebug.scopeDocuments,
          took(trace.durationMs),
          cost(trace.costUsd),
        ]}
      />
      <div className="call">
        <h3>{cs.chatDebug.history}</h3>
        {trace.history.length === 0 ? (
          <p className="field-hint">{cs.chatDebug.noHistory}</p>
        ) : (
          <ol className="trace-history">
            {trace.history.map((turn, index) => (
              // Turns of a stored history never change order.
              <li key={index}>
                <h4>
                  {turn.role === 'visitor'
                    ? cs.chatDebug.historyVisitor
                    : cs.chatDebug.historyArchive}
                </h4>
                <p className="extracted-text">{turn.text}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      <ol className="conversation__calls">
        {trace.steps.map((step, index) => (
          // Steps of a stored trace never change order.
          <Step key={index} step={step} />
        ))}
      </ol>
      <div className={trace.error === null ? 'call' : 'call call--failed'}>
        <h3>{cs.chatDebug.answer}</h3>
        <p className="extracted-text">
          {trace.answer === '' ? cs.chatDebug.noAnswer : trace.answer}
        </p>
        {trace.error === null ? null : (
          <>
            <h4>{cs.chatDebug.error}</h4>
            <p className="extracted-text call__error">{trace.error}</p>
          </>
        )}
      </div>
      <details className="trace-setup">
        <summary>{cs.chatDebug.setup}</summary>
        <p className="field-hint">{cs.chatDebug.whereToChange}</p>
        <table className="trace-table">
          <tbody>
            {Object.entries(numbers).map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rewriteInstructions === undefined ? null : (
          <>
            <h4>{cs.chatDebug.rewriteInstructions}</h4>
            <p className="extracted-text">{rewriteInstructions}</p>
            <h4>{cs.chatDebug.answerInstructions}</h4>
          </>
        )}
        <p className="extracted-text">{instructions}</p>
      </details>
    </div>
  )
}

function Trace({ summary, open }: Readonly<{ summary: ChatTraceSummary; open: boolean }>) {
  /** `undefined` until opened, `null` when the trace could not be read. */
  const [trace, setTrace] = useState<ChatTrace | null | undefined>(undefined)

  function load() {
    if (trace !== undefined) return
    getChatTraceFn({ data: { id: summary.id } }).then(setTrace, () => setTrace(null))
  }

  return (
    <li className="conversation">
      <details
        open={open ? true : undefined}
        ref={(element) => {
          if (element?.open === true) load()
        }}
        onToggle={(event) => {
          if (event.currentTarget.open) load()
        }}
      >
        <summary aria-label={`${cs.chatDebug.show}: ${summary.question}`}>
          <strong className="conversation__title">{summary.question}</strong>
          <span>{dateTime.format(new Date(summary.at))}</span>
          <span>{fill(cs.chatDebug.searches, { count: summary.searches })}</span>
          <span>{took(summary.durationMs)}</span>
          {summary.helpful === null ? null : <FeedbackLabel helpful={summary.helpful} />}
          {summary.failed ? (
            <span className="status status--failed">
              <Icon name="alert" size={15} />
              {cs.chatDebug.failed}
            </span>
          ) : null}
          <span className="conversation__cost">{cost(summary.costUsd)}</span>
        </summary>
        {trace === undefined ? (
          <p className="field-hint">{cs.chatDebug.loading}</p>
        ) : trace === null ? (
          <p className="field-error">{cs.chatDebug.missing}</p>
        ) : (
          <TraceDetail trace={trace} />
        )}
      </details>
    </li>
  )
}

/**
 * What the visitor said of an answer, as a label. With a count it stands at a
 * conversation and says how many of its answers got that word.
 */
function FeedbackLabel({ helpful, count }: Readonly<{ helpful: boolean; count?: number }>) {
  const label = helpful ? cs.chatDebug.feedbackHelpful : cs.chatDebug.feedbackUnhelpful
  const counted = helpful ? cs.chatDebug.feedbackHelpfulCount : cs.chatDebug.feedbackUnhelpfulCount
  return (
    <span
      className={`status conversation__feedback conversation__feedback--${helpful ? 'helpful' : 'unhelpful'}`}
    >
      {count === undefined ? label : fill(counted, { count })}
    </span>
  )
}

/** One conversation in the list; a click opens it. */
function ConversationRow({
  conversation,
  onOpen,
}: Readonly<{ conversation: ChatConversationSummary; onOpen: (conversationId: string) => void }>) {
  return (
    <li className="conversation">
      <button
        type="button"
        className="conversation__open"
        aria-label={`${cs.chatDebug.openConversation}: ${conversation.firstQuestion}`}
        onClick={() => onOpen(conversation.conversationId)}
      >
        <strong className="conversation__title">{conversation.firstQuestion}</strong>
        <span>{dateTime.format(new Date(conversation.lastAt))}</span>
        <span>{fill(cs.chatDebug.questions, { count: conversation.questions })}</span>
        <span>{took(conversation.durationMs)}</span>
        {conversation.helpfulAnswers === 0 ? null : (
          <FeedbackLabel helpful count={conversation.helpfulAnswers} />
        )}
        {conversation.unhelpfulAnswers === 0 ? null : (
          <FeedbackLabel helpful={false} count={conversation.unhelpfulAnswers} />
        )}
        {conversation.failed ? (
          <span className="status status--failed">
            <Icon name="alert" size={15} />
            {cs.chatDebug.failed}
          </span>
        ) : null}
        <span className="conversation__cost">{cost(conversation.costUsd)}</span>
      </button>
    </li>
  )
}

/** The conversation id, ready to be put where a question can continue the conversation. */
function ConversationId({ id }: Readonly<{ id: string }>) {
  const [copied, setCopied] = useState(false)
  return (
    <p className="trace-conversation__id">
      <span>{cs.chatDebug.conversationId}:</span>
      <code>{id}</code>
      <button
        type="button"
        className="button button--small"
        onClick={() => {
          navigator.clipboard.writeText(id).then(
            () => setCopied(true),
            () => undefined,
          )
        }}
      >
        {copied ? cs.chatDebug.copied : cs.chatDebug.copyId}
      </button>
    </p>
  )
}

/** The conversation the administrator is looking at. */
interface OpenConversation {
  id: string
  /** `undefined` until read, `null` when the conversation could not be read. */
  traces: ChatTraceSummary[] | null | undefined
}

function ChatDebugger() {
  const conversations = Route.useLoaderData()
  const { filter } = Route.useLoaderDeps()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [conversation, setConversation] = useState<OpenConversation | null>(null)
  /** The trace of the question just tried; it is shown open. */
  const [opened, setOpened] = useState<string | null>(null)

  // A visitor gets no records; the layout above already shows the sign-in form.
  if (conversations === null) return null

  async function openConversation(id: string) {
    setConversation({ id, traces: undefined })
    // The administrator may have moved on while the conversation was being read.
    const keep = (traces: OpenConversation['traces']) =>
      setConversation((current) => (current?.id === id ? { id, traces } : current))
    try {
      keep(await getChatConversationFn({ data: { conversationId: id } }))
    } catch {
      keep(null)
    }
  }

  function closeConversation() {
    setConversation(null)
    setOpened(null)
  }

  async function tryQuestion(event: FormEvent) {
    event.preventDefault()
    const asked = question.trim()
    if (asked === '' || asking) return
    setAsking(true)
    setMessage(null)
    try {
      const updates = await askArchiveFn({
        data: {
          question: asked,
          conversationId: conversation?.id,
          scope: 'archive',
          documentIds: [],
        },
      })
      // The debugger shows the trace afterwards, so it waits for the answer only.
      let answer: ChatAnswer = { ok: false, problem: 'failed' }
      for await (const update of updates) if (update.kind === 'answer') answer = update.answer
      if (answer.ok) {
        setOpened(answer.traceId)
        await openConversation(answer.conversationId)
      } else {
        setMessage(
          answer.problem === 'failed'
            ? cs.chatDebug.tryFailed
            : fill(cs.chatDebug.tryRefused, { reason: cs.chat.problems[answer.problem] }),
        )
        // A failed question is in the open conversation too; a new conversation is not known by id.
        if (conversation !== null) await openConversation(conversation.id)
      }
      setQuestion('')
      await router.invalidate()
    } catch {
      setMessage(cs.admin.actionFailed)
    } finally {
      setAsking(false)
    }
  }

  return (
    <section className="admin-section" aria-labelledby="admin-chat-title">
      <div className="admin-section__head">
        <h1 id="admin-chat-title">{cs.admin.navChat}</h1>
      </div>
      <p className="admin-section__intro">{cs.chatDebug.intro}</p>

      <form className="trace-try" onSubmit={(event) => void tryQuestion(event)}>
        <label className="search-field">
          <Icon name="chat" />
          <span className="visually-hidden">{cs.chatDebug.tryLabel}</span>
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={cs.chatDebug.tryPlaceholder}
            maxLength={1000}
          />
        </label>
        <button
          type="submit"
          className="button button--primary"
          disabled={question.trim() === '' || asking}
        >
          {asking ? cs.chatDebug.trying : cs.chatDebug.tryAction}
        </button>
        {conversation === null ? null : (
          <button type="button" className="button" onClick={closeConversation} disabled={asking}>
            {cs.chatDebug.newConversation}
          </button>
        )}
      </form>
      {conversation === null ? null : <p className="field-hint">{cs.chatDebug.tryContinues}</p>}
      <p className="flash" role="status">
        {message}
      </p>

      {conversation !== null ? (
        <section className="trace-conversation" aria-labelledby="admin-conversation-title">
          <h2 id="admin-conversation-title">{cs.chatDebug.conversationTitle}</h2>
          <ConversationId id={conversation.id} />
          {conversation.traces === undefined ? (
            <p className="field-hint">{cs.chatDebug.loading}</p>
          ) : conversation.traces === null || conversation.traces.length === 0 ? (
            <p className="field-error">{cs.chatDebug.conversationMissing}</p>
          ) : (
            <ul className="conversations">
              {conversation.traces.map((summary) => (
                <Trace key={summary.id} summary={summary} open={summary.id === opened} />
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          <div
            className="conversation-filter"
            role="group"
            aria-label={cs.chatDebug.feedbackFilter}
          >
            <span aria-hidden="true">{cs.chatDebug.feedbackFilter}:</span>
            {FILTERS.map((choice) => (
              <button
                key={choice.filter}
                type="button"
                className="cat-pill"
                aria-pressed={choice.filter === filter}
                onClick={() => void navigate({ search: { hodnoceni: choice.hodnoceni } })}
              >
                {cs.chatDebug.feedbackFilters[choice.filter]}
              </button>
            ))}
          </div>
          {conversations.length === 0 ? (
            <p className="notice">
              {filter === 'all' ? cs.chatDebug.empty : cs.chatDebug.feedbackEmpty}
            </p>
          ) : (
            <ul className="conversations">
              {conversations.map((summary) => (
                <ConversationRow
                  key={summary.conversationId}
                  conversation={summary}
                  onOpen={(id) => void openConversation(id)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
