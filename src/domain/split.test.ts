import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { splitPending } from './split';

const of = (pending: number, ownTotal: number, sharedTotal: number, sharedToReceive: number) => {
  const s = splitPending({ pending: cents(pending), ownTotal: cents(ownTotal), sharedTotal: cents(sharedTotal), sharedToReceive: cents(sharedToReceive) });
  return [s.own, s.shared];
};

describe('splitting what a statement still asks', () => {
  it('with nothing paid, each part is its own charges', () => {
    expect(of(1000, 300, 700, 700)).toEqual([300, 700]);
  });
  it('a payment lowers the own part once the shared money has arrived', () => {
    expect(of(200, 300, 700, 0)).toEqual([200, 0]);
  });
  it('shared money that arrived but was not sent to the card never inflates the own part beyond own charges', () => {
    expect(of(1000, 300, 700, 0)).toEqual([300, 700]);
  });
  it('shared spending paid by debit is not taken off the card', () => {
    expect(of(1000, 300, 700, 900)).toEqual([300, 700]);
  });
  it('a paid statement asks nothing', () => {
    expect(of(0, 300, 700, 0)).toEqual([0, 0]);
  });
});
