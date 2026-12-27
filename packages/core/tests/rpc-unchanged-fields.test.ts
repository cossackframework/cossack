import 'reflect-metadata';
import { expect, it } from 'vitest';
import { beginOptimisticCall, finishOptimisticCall, optimisticRequestState } from '../src/shared/optimistic-state';
import { createStateApplier, snapshotTransportState } from '../src/shared/rpc-state';

const start = (target: any, edit?: () => void) => {
    const call = beginOptimisticCall(target, 'save', edit, ['votes', 'when']);
    const sent = snapshotTransportState(optimisticRequestState(target, { votes: target.votes, when: target.when }));
    return { call, apply: createStateApplier(target, sent, call) };
};

it('returns an optimistic value to the server value when the reply leaves the field out', () => {
    const target: any = { votes: 1, when: new Date(1) };
    const { call, apply } = start(target, () => { target.votes = 2; target.when = new Date(2); });
    expect(target.votes).toBe(2);
    apply({});
    expect(target).toMatchObject({ votes: 1, when: new Date(1) });
    finishOptimisticCall(call, true);
    expect(target).toMatchObject({ votes: 1, when: new Date(1) });
});

it('keeps the same object for a field that the reply leaves out', () => {
    const rows = [{ id: 1 }];
    const target: any = { votes: rows, when: null };
    const { call, apply } = start(target);
    apply({ when: new Date(3) });
    finishOptimisticCall(call, true);
    expect(target.votes).toBe(rows);
    expect(target.when).toEqual(new Date(3));
});

it('clears a field that the server cleared', () => {
    const target: any = { votes: 1, when: 'x' };
    const { call, apply } = start(target);
    apply({ when: undefined });
    finishOptimisticCall(call, true);
    expect(target).toEqual({ votes: 1, when: undefined });
});
