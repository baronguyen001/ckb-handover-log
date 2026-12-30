import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableError } from '../src/errors.ts';

test('a node rejection is never reported as a cancelled wallet request', () => {
  for (const text of [
    'Client request error PoolRejectedRBF: RBF rejected: Tx fee is too low',
    'Client request error TransactionFailedToResolve: Resolve failed Unknown(OutPoint(0x00)), request rejected',
  ]) {
    assert.match(readableError(new Error(text)), /network did not accept/);
    assert.doesNotMatch(readableError(new Error(text)), /cancelled/);
  }
});

test('a contract refusal shows its code', () => {
  const text = 'Client request error TransactionScriptError: error code 17, request rejected';
  assert.match(readableError(new Error(text)), /contract refused this change \(code 17\)/);
});

test('a real cancel in the wallet is still recognised', () => {
  assert.match(readableError(new Error('User rejected the request')), /wallet request was cancelled/);
});
