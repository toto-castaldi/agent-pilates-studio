// Test-harness usage accounting: costs and tokens exactly as OpenRouter reports
// them for each completion, never estimated. No text, name or identifier of the
// conversation is kept.

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
const amount = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

export interface CompletionUsage {
  cost: number | null;
  inputTokens: number | null;
  cachedTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  provider: string | null;
}

const MAX_BUFFER = 4_000_000;

/** Observe one completion response, streamed (SSE) or plain JSON, chunk by chunk. */
export class CompletionUsageReader {
  private readonly decoder = new TextDecoder();
  private buffer = '';
  private overflow = false;
  private readonly usage: CompletionUsage = { cost: null, inputTokens: null, cachedTokens: null, outputTokens: null, reasoningTokens: null, provider: null };

  constructor(private readonly streamed: boolean) {}

  push(chunk: Uint8Array): void {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    if (this.streamed) {
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) this.line(line);
    }
    if (this.buffer.length > MAX_BUFFER) { this.buffer = ''; this.overflow = true; }
  }

  end(): CompletionUsage {
    this.buffer += this.decoder.decode();
    if (this.streamed) this.line(this.buffer);
    else if (!this.overflow) this.read(this.buffer);
    this.buffer = '';
    return { ...this.usage };
  }

  private line(line: string): void {
    if (line.startsWith('data:')) this.read(line.slice(5));
  }

  private read(text: string): void {
    let body: Record<string, unknown>;
    try { body = object(JSON.parse(text)); } catch { return; }
    if (typeof body.provider === 'string' && /^[A-Za-z0-9 ._/-]{1,60}$/.test(body.provider)) this.usage.provider = body.provider;
    if (!body.usage) return;
    const usage = object(body.usage);
    this.usage.cost = amount(usage.cost);
    this.usage.inputTokens = amount(usage.prompt_tokens);
    this.usage.outputTokens = amount(usage.completion_tokens);
    this.usage.cachedTokens = amount(object(usage.prompt_tokens_details).cached_tokens);
    this.usage.reasoningTokens = amount(object(usage.completion_tokens_details).reasoning_tokens);
  }
}

/** The reasoning level (for Claude models Hermes uses `verbosity`) sent with a main (tool-enabled) request; null for auxiliary requests. */
export function sentReasoning(request: unknown): string | null {
  const body = object(request);
  if (!Array.isArray(body.tools) || !body.tools.length) return null;
  const reasoning = object(body.reasoning);
  if (reasoning.enabled === false) return 'none';
  const effort = reasoning.effort ?? body.reasoning_effort ?? body.verbosity;
  return typeof effort === 'string' && /^[a-z]{1,12}$/.test(effort) ? effort : 'unset';
}

export interface UsageTotals {
  requests: number;
  unreported: number;
  reportedCost: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  providers: string[];
  efforts: string[];
}

export const emptyTotals = (): UsageTotals => ({ requests: 0, unreported: 0, reportedCost: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, providers: [], efforts: [] });

/** Add one completion; a missing cost is counted as unreported and never replaced. */
export function addCompletion(totals: UsageTotals, usage: CompletionUsage | null): void {
  totals.requests++;
  if (usage?.cost == null) totals.unreported++;
  if (!usage) return;
  totals.reportedCost += usage.cost ?? 0;
  totals.inputTokens += usage.inputTokens ?? 0;
  totals.cachedTokens += usage.cachedTokens ?? 0;
  totals.outputTokens += usage.outputTokens ?? 0;
  totals.reasoningTokens += usage.reasoningTokens ?? 0;
  if (usage.provider && !totals.providers.includes(usage.provider)) totals.providers.push(usage.provider);
}

/** A cost can be presented as complete only when every request reported it. */
export const completeCost = (totals: UsageTotals): number | null => totals.requests > 0 && totals.unreported === 0 ? totals.reportedCost : null;

/** Budget in USD: undefined means no limit; anything but a positive number is refused. */
export function parseBudget(value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^\d{1,4}(?:\.\d{1,4})?$/.test(value) || Number(value) <= 0) throw new Error('Invalid budget');
  return Number(value);
}

/** Reported spending already recorded in the results file (one JSON object per line). */
export function recordedSpending(content: string): number {
  let total = 0;
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    const cost = amount(object(object(JSON.parse(line)).usage).reportedCost);
    if (cost === null) throw new Error('Invalid results file');
    total += cost;
  }
  return total;
}

export const budgetReached = (budget: number | null, recorded: number, current: number): boolean => budget !== null && recorded + current >= budget;
