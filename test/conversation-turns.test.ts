import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continueAfterText, firstTextError, scenarioContinues, turnOutcome } from '../src/conversation-turns.js';

test('the database error of a turn prevails over the text', () => {
  assert.equal(turnOutcome({ response: true, aggregate: true, database: true }), 'ok');
  assert.equal(turnOutcome({ response: false, aggregate: true, database: true }), 'response');
  assert.equal(turnOutcome({ response: false, aggregate: false, database: true }), 'aggregate');
  for (const response of [true, false]) assert.equal(turnOutcome({ response, aggregate: false, database: false }), 'database');
});

test('going on after a text error is off by default and never covers other errors', () => {
  for (const value of [undefined, '', '0', 'true']) assert.equal(continueAfterText(value), false);
  assert.equal(continueAfterText('1'), true);
  for (const continues of [true, false]) {
    assert.equal(scenarioContinues('ok', continues), true);
    assert.equal(scenarioContinues('response', continues), continues);
    assert.equal(scenarioContinues('database', continues), false);
    assert.equal(scenarioContinues('aggregate', continues), false);
  }
});

test('a scenario that went on after a text error stays failed', () => {
  assert.equal(firstTextError(['ok', 'ok']), null);
  assert.equal(firstTextError(['ok', 'response', 'response', 'ok']), 2);
});
