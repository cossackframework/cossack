import type { PaymentEvent } from '../hooks';
import type { HostKernel } from './kernel';
import { CmsError } from '../errors';

export interface CheckoutInput {
    /** In the currency's minor unit, such as cents. Leave it out with `priceId`. */
    readonly amount?: number;
    readonly currency?: string;
    readonly description?: string;
    readonly priceId?: string;
    readonly mode?: 'payment' | 'subscription';
    readonly successUrl: string;
    readonly cancelUrl: string;
    readonly customerEmail?: string;
    readonly reference?: string;
    readonly metadata?: { readonly [key: string]: string };
}

export interface Checkout {
    readonly id: string;
    readonly url: string;
}

export interface PaymentsProvider {
    readonly name: string;
    checkout(input: CheckoutInput): Promise<Checkout>;
    /** Returns null for an event type that the CMS does not relay. */
    webhook(request: Request): Promise<PaymentEvent | null>;
}

const CURRENCY = /^[A-Za-z]{3}$/;
const URL_OK = /^https?:\/\/[^\s]{1,2000}$/;

export function checkCheckout(input: CheckoutInput): CheckoutInput {
    if (!input || typeof input !== 'object') throw new Error('A checkout needs its fields.');
    if (!URL_OK.test(input.successUrl ?? '') || !URL_OK.test(input.cancelUrl ?? '')) throw new Error('successUrl and cancelUrl must be absolute http(s) URLs.');
    const mode = input.mode ?? (input.priceId ? 'subscription' : 'payment');
    if (mode !== 'payment' && mode !== 'subscription') throw new Error('mode is payment or subscription.');
    if (!input.priceId) {
        if (!Number.isSafeInteger(input.amount) || (input.amount as number) <= 0) throw new Error('amount is a positive whole number of the currency\'s minor unit.');
        if (!CURRENCY.test(input.currency ?? '')) throw new Error('currency is a three-letter code.');
        if (typeof input.description !== 'string' || !input.description.trim() || input.description.length > 200) throw new Error('description is 1 to 200 characters.');
    }
    if (input.customerEmail !== undefined && (typeof input.customerEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail))) throw new Error('customerEmail must be an email address.');
    if (input.reference !== undefined && (typeof input.reference !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(input.reference))) throw new Error('reference is 1-200 printable characters.');
    const metadata = input.metadata ?? {};
    if (Object.keys(metadata).length > 20 || Object.entries(metadata).some(([key, value]) => !/^[A-Za-z0-9_.-]{1,40}$/.test(key) || typeof value !== 'string' || value.length > 500)) throw new Error('metadata is up to 20 short string entries.');
    return { ...input, mode, metadata };
}

export class CmsPayments {
    readonly #kernel: HostKernel;
    readonly provider: PaymentsProvider | null;

    constructor(kernel: HostKernel, provider: PaymentsProvider | null) {
        this.#kernel = kernel;
        this.provider = provider;
    }

    /** Returns null for an event that the CMS does not relay. */
    async receive(request: Request): Promise<PaymentEvent | null> {
        if (!this.provider) throw new CmsError('CMS_UNAVAILABLE', 'The application has no payments provider.');
        const event = await this.provider.webhook(request);
        if (!event) return null;
        if (await this.#kernel.host.outbox.enqueue('payment.event', event, { ignoreDuplicate: true })) this.#kernel.host.outbox.written();
        return event;
    }
}

export function paymentCompleted(event: PaymentEvent): boolean {
    return event.completes;
}
