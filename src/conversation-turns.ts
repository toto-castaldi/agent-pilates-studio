// Test-harness outcome of each conversation turn: labels only, no texts.

export type TurnOutcome = 'ok' | 'response' | 'aggregate' | 'database';

export interface TurnChecks { response: boolean; aggregate: boolean; database: boolean }

/** The most serious failure of a turn: the database prevails over the text. */
export const turnOutcome = (checks: TurnChecks): TurnOutcome => !checks.database ? 'database'
  : !checks.aggregate ? 'aggregate' : !checks.response ? 'response' : 'ok';

/** Off by default: only the exact value 1 enables it. */
export const continueAfterText = (value: string | undefined): boolean => value === '1';

/** A scenario goes on after a correct turn or, with the option, after an error of the text alone. */
export const scenarioContinues = (outcome: TurnOutcome, continues: boolean): boolean => outcome === 'ok' || (continues && outcome === 'response');

/** First turn (from 1) with an error of the text alone, null if none: it keeps a completed scenario failed. */
export function firstTextError(outcomes: readonly string[]): number | null {
  const index = outcomes.indexOf('response');
  return index < 0 ? null : index + 1;
}
