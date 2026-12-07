import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCompletion, budgetReached, completeCost, CompletionUsageReader, emptyTotals, parseBudget, recordedSpending, sentReasoning } from '../src/conversation-usage.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const usage = { prompt_tokens: 100, completion_tokens: 20, cost: 0.0012, prompt_tokens_details: { cached_tokens: 64 }, completion_tokens_details: { reasoning_tokens: 8 } };

test('streamed usage is read across arbitrary chunk boundaries', () => {
  const stream = bytes(`: OPENROUTER PROCESSING\n\ndata: {"provider":"Synthetic","choices":[{"delta":{"content":"perché"}}]}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
  for (const size of [1, 7, stream.length]) {
    const reader = new CompletionUsageReader(true);
    for (let at = 0; at < stream.length; at += size) reader.push(stream.slice(at, at + size));
    assert.deepEqual(reader.end(), { cost: 0.0012, inputTokens: 100, cachedTokens: 64, outputTokens: 20, reasoningTokens: 8, provider: 'Synthetic' });
  }
});

test('plain JSON usage is read and missing or malformed costs stay empty', () => {
  const read = (text: string, streamed = false) => { const reader = new CompletionUsageReader(streamed); reader.push(bytes(text)); return reader.end(); };
  assert.equal(read(JSON.stringify({ usage })).cost, 0.0012);
  assert.equal(read(JSON.stringify({ usage: { ...usage, cost: 0 } })).cost, 0);
  for (const cost of [undefined, null, '1', -1]) assert.equal(read(JSON.stringify({ usage: { ...usage, cost } })).cost, null);
  assert.equal(read('{"usage":').cost, null);
  assert.equal(read('data: {"choices":[]}\n\n', true).cost, null);
});

test('a request without a reported cost makes the total incomplete, not estimated', () => {
  const totals = emptyTotals();
  assert.equal(completeCost(totals), null);
  const one = { cost: 0.5, inputTokens: 10, cachedTokens: null, outputTokens: 2, reasoningTokens: null, provider: 'A' };
  addCompletion(totals, one);
  addCompletion(totals, { ...one, cost: 0.25 });
  assert.equal(completeCost(totals), 0.75);
  assert.deepEqual(totals.providers, ['A']);
  addCompletion(totals, null);
  addCompletion(totals, { ...one, cost: null });
  assert.equal(completeCost(totals), null);
  assert.deepEqual([totals.requests, totals.unreported, totals.reportedCost, totals.inputTokens], [4, 2, 0.75, 30]);
});

test('the reasoning level is read only from main requests', () => {
  const tools = [{}];
  assert.equal(sentReasoning({ tools, reasoning: { enabled: true, effort: 'low' } }), 'low');
  assert.equal(sentReasoning({ tools, verbosity: 'medium' }), 'medium');
  assert.equal(sentReasoning({ tools, reasoning: { enabled: false } }), 'none');
  assert.equal(sentReasoning({ tools, reasoning: { effort: 'private text' } }), 'unset');
  assert.equal(sentReasoning({ tools }), 'unset');
  assert.equal(sentReasoning({ reasoning: { effort: 'low' } }), null);
  assert.equal(sentReasoning(null), null);
});

test('the budget counts the recorded and current spending', () => {
  assert.equal(parseBudget(undefined), null);
  assert.equal(parseBudget('45.5'), 45.5);
  for (const value of ['', '0', '-1', 'abc', '1e3', 'Infinity']) assert.throws(() => parseBudget(value));
  const results = '{"usage":{"reportedCost":1.5}}\n{"usage":{"reportedCost":0.25}}\n';
  assert.equal(recordedSpending(results), 1.75);
  assert.equal(recordedSpending(''), 0);
  assert.throws(() => recordedSpending('{"usage":{}}\n'));
  assert.throws(() => recordedSpending('broken'));
  assert.equal(budgetReached(2, 1.75, 0.2), false);
  assert.equal(budgetReached(2, 1.75, 0.25), true);
  assert.equal(budgetReached(null, 1e6, 1), false);
});
