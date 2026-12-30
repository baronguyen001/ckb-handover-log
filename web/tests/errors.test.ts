import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableError } from '../src/errors.ts';
import { renterAddressProblem } from '../src/renter-address.ts';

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

test('a mainnet renter address is named as mainnet and says where to get the testnet one', () => {
  assert.match(renterAddressProblem('ckb1qrgqep8saj8agswr30pls73hra28ry8jlnlc3ejzh3dl2ju7xxpj') ?? '', /mainnet.*ckt1/);
});

test('an empty or foreign renter address is refused, a testnet one is not', () => {
  assert.match(renterAddressProblem('') ?? '', /starts with ckt1/);
  assert.match(renterAddressProblem('0x1234') ?? '', /not a CKB testnet address/);
  assert.equal(renterAddressProblem('ckt1qrfrwcdnvssswdwpn3s9v8fp87emat306ctjwsm3nmlkjg8qyza2'), undefined);
});
