import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { Cossack, Store, State } from '../src/internal';
import { callState } from '../src/shared/call-state';
import { beginOptimisticCall } from '../src/shared/optimistic-state';
import { createStateApplier, snapshotTransportState } from '../src/shared/rpc-state';
import { assertNoLockedState, holdSealedState } from '../src/shared/locked-state';

class Order extends Cossack {
    @State({ locked: true }) orderId = 1;
    @State() note = '';
    render() { return null as never; }
}

describe('locked state in the browser', () => {
    it('sends the values of the server and not the current ones', () => {
        const order = new Order();
        const values = { orderId: 1, tags: ['a'] };
        holdSealedState(order, { values, seal: 'signed' });
        values.tags.push('b');
        order.orderId = 2;
        expect(callState(order, { orderId: 2, note: 'x' })).toEqual({ note: 'x', _cossack_sealed: { values: { orderId: 1, tags: ['a'] }, seal: 'signed' } });
    });

    it('sends no locked value before the server signed one', () => {
        expect(callState(new Order(), { orderId: 2, note: 'x' })).toEqual({ note: 'x' });
    });

    it('keeps the new values and signature of a reply', () => {
        class Draft extends Cossack { @State({ locked: true }) at: Date | undefined = undefined; @State({ locked: true }) id: number | null = null; render() { return null as never; } }
        const draft = new Draft();
        holdSealedState(draft, { values: {}, seal: 'signed' });
        const apply = createStateApplier(draft, snapshotTransportState(callState(draft, {})), beginOptimisticCall(draft, 'save', undefined, []));
        apply({ _cossack_sealed: { values: { at: new Date(5), id: null }, seal: 'next' } });
        expect([draft.at, draft.id]).toEqual([new Date(5), null]);
        expect(callState(draft, {})).toEqual({ _cossack_sealed: { values: { at: new Date(5), id: null }, seal: 'next' } });
    });

    it('refuses a field that is locked and not sent', () => {
        expect(() => { class Wrong extends Cossack { @State({ locked: true, send: false }) id = 1; render() { return null as never; } } return Wrong; }).toThrow(/locked/);
        expect(() => { class Wrong extends Cossack { @Store({ locked: true, send: false }) data = {}; render() { return null as never; } } return Wrong; }).toThrow(/locked/);
    });

    it('refuses locked state in a service', () => {
        class Cart { @State({ locked: true }) total = 0; }
        expect(() => assertNoLockedState(new Cart())).toThrow('Cart.total');
    });
});
