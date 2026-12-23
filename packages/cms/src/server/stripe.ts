import { CmsError } from '../errors';
import type { PaymentEvent } from '../hooks';
import { checkCheckout, type Checkout, type CheckoutInput, type PaymentsProvider } from './payments';
import { sha256Hex, timingSafeEqual } from './tokens';

export const STRIPE_API = 'https://api.stripe.com';
const CHECKOUT_MARK = 'cms_checkout';
export const STRIPE_TOLERANCE_MS = 5 * 60_000;
export const STRIPE_LOOKUP_MS = 5_000;

export interface StripePaymentsOptions {
    readonly secretKey: string;
    readonly webhookSecret?: string;
    readonly api?: string;
    readonly fetch?: typeof globalThis.fetch;
    readonly now?: () => number;
    readonly lookupMs?: number;
}

const TYPES: { readonly [stripe: string]: PaymentEvent['type'] } = {
    // Bank transfers are pending until an async event gives the result.
    'checkout.session.completed': 'checkout.completed', 'checkout.session.async_payment_succeeded': 'checkout.completed', 'checkout.session.async_payment_failed': 'payment.failed',
    'payment_intent.succeeded': 'payment.succeeded', 'payment_intent.payment_failed': 'payment.failed',
    'invoice.paid': 'payment.succeeded', 'invoice.payment_failed': 'payment.failed',
    'customer.subscription.created': 'subscription.updated', 'customer.subscription.updated': 'subscription.updated', 'customer.subscription.deleted': 'subscription.cancelled',
    'charge.refunded': 'refund',
};

export function stripePayments(options: StripePaymentsOptions): PaymentsProvider {
    const api = (options.api ?? STRIPE_API).replace(/\/$/, '');
    const fetcher = options.fetch ?? globalThis.fetch;
    const now = options.now ?? Date.now;
    /** A 429, a 5xx or no answer fails the webhook, so Stripe sends it again. */
    const lookup = async <T>(path: string): Promise<T | undefined> => {
        let response: Response;
        try {
            response = await fetcher(`${api}${path}`, { headers: { authorization: `Bearer ${options.secretKey}` }, signal: AbortSignal.timeout(options.lookupMs ?? STRIPE_LOOKUP_MS) });
        } catch (error) {
            throw new CmsError('CMS_UNAVAILABLE', `Stripe did not answer a lookup: ${(error as Error).message}`);
        }
        if (response.status === 404) return undefined;
        if (response.status === 429 || response.status >= 500) throw new CmsError('CMS_UNAVAILABLE', `Stripe answered a lookup with ${response.status}.`);
        if (!response.ok) {
            console.warn(`[cms] Stripe refused a lookup with ${response.status}; the event goes out without the order it belongs to. Check the key's read access.`);
            return undefined;
        }
        try { return await response.json() as T; } catch { throw new CmsError('CMS_UNAVAILABLE', 'Stripe answered a lookup with something other than JSON.'); }
    };
    const invoiceMetadata = async (id: string): Promise<Record<string, unknown> | undefined> => {
        if (!/^in_[A-Za-z0-9]{1,200}$/.test(id)) return undefined;
        const data = await lookup<{ parent?: { subscription_details?: { metadata?: Record<string, unknown> } }; subscription_details?: { metadata?: Record<string, unknown> } }>(`/v1/invoices/${id}`);
        return data?.parent?.subscription_details?.metadata ?? data?.subscription_details?.metadata;
    };
    /** Charges do not name their invoice since Stripe's 2025-03-31 API version. */
    const chargeInvoice = async (charge: Record<string, unknown>): Promise<string | undefined> => {
        if (typeof charge.invoice === 'string') return charge.invoice;
        const intent = charge.payment_intent;
        if (typeof intent !== 'string' || !/^pi_[A-Za-z0-9]{1,200}$/.test(intent)) return undefined;
        const payments = await lookup<{ data?: { invoice?: unknown }[] }>(`/v1/invoice_payments?payment[type]=payment_intent&payment[payment_intent]=${intent}&limit=1`);
        const invoice = payments?.data?.[0]?.invoice;
        return typeof invoice === 'string' ? invoice : (invoice as { id?: unknown } | undefined)?.id as string | undefined;
    };
    return {
        name: 'stripe',
        async checkout(raw: CheckoutInput): Promise<Checkout> {
            const input = checkCheckout(raw);
            const form = new URLSearchParams();
            form.set('mode', input.mode!);
            form.set('success_url', input.successUrl);
            form.set('cancel_url', input.cancelUrl);
            if (input.customerEmail) form.set('customer_email', input.customerEmail);
            if (input.reference) form.set('client_reference_id', input.reference);
            // Stripe does not copy session metadata to the payment or subscription.
            const carried = { ...(input.metadata ?? {}), ...(input.reference ? { reference: input.reference } : {}), [CHECKOUT_MARK]: '1' };
            for (const [key, value] of Object.entries(carried)) form.set(input.mode === 'subscription' ? `subscription_data[metadata][${key}]` : `payment_intent_data[metadata][${key}]`, value);
            if (input.priceId) { form.set('line_items[0][price]', input.priceId); form.set('line_items[0][quantity]', '1'); }
            else {
                form.set('line_items[0][price_data][currency]', input.currency!.toLowerCase());
                form.set('line_items[0][price_data][unit_amount]', String(input.amount));
                form.set('line_items[0][price_data][product_data][name]', input.description!.trim());
                form.set('line_items[0][quantity]', '1');
            }
            for (const [key, value] of Object.entries(input.metadata ?? {})) form.set(`metadata[${key}]`, value);
            const response = await fetcher(`${api}/v1/checkout/sessions`, { method: 'POST', headers: { authorization: `Bearer ${options.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
            const data = await response.json().catch(() => ({})) as { id?: string; url?: string; error?: { message?: string } };
            if (!response.ok || !data.id || !data.url) throw new CmsError('CMS_UNAVAILABLE', `Stripe refused the checkout: ${data.error?.message ?? response.status}`);
            return { id: data.id, url: data.url };
        },
        async webhook(request: Request): Promise<PaymentEvent | null> {
            if (!options.webhookSecret) throw new CmsError('CMS_FORBIDDEN', 'No Stripe webhook secret is configured.');
            const body = await request.text();
            const header = request.headers.get('stripe-signature') ?? '';
            const parts = Object.fromEntries(header.split(',').map(part => part.split('=', 2) as [string, string]));
            const timestamp = Number(parts.t);
            const signatures = header.split(',').filter(part => part.startsWith('v1=')).map(part => part.slice(3));
            if (!Number.isFinite(timestamp) || !signatures.length) throw new CmsError('CMS_FORBIDDEN', 'The webhook signature is missing.');
            if (Math.abs(now() - timestamp * 1000) > STRIPE_TOLERANCE_MS) throw new CmsError('CMS_FORBIDDEN', 'The webhook is too old.');
            const expected = await hmacHex(options.webhookSecret, `${timestamp}.${body}`);
            if (!signatures.some(signature => signature.length === expected.length && timingSafeEqual(signature, expected))) throw new CmsError('CMS_FORBIDDEN', 'The webhook signature does not match.');
            const event = JSON.parse(body) as { id: string; type: string; created: number; data: { object: Record<string, unknown>; previous_attributes?: Record<string, unknown> } };
            const object = event.data?.object ?? {};
            const mapped = TYPES[event.type];
            if (!mapped) return null;
            const type: PaymentEvent['type'] = event.type === 'checkout.session.completed' && object.payment_status === 'unpaid' ? 'checkout.pending' : mapped;
            const invoice = event.type.startsWith('invoice.');
            // Stripe's 2025 API versions moved `subscription_details` under `parent`.
            const subscription = (object.parent as { subscription_details?: { metadata?: unknown } } | undefined)?.subscription_details ?? (object.subscription_details as { metadata?: unknown } | undefined);
            let given = (invoice ? subscription?.metadata : object.metadata) as Record<string, unknown> | undefined;
            if (event.type === 'charge.refunded' && !Object.keys(given ?? {}).length) {
                const paid = await chargeInvoice(object);
                if (paid) given = await invoiceMetadata(paid);
            }
            given = given && typeof given === 'object' ? given : {};
            const metadata = Object.fromEntries(Object.entries(given).filter(([key, value]) => typeof value === 'string' && key !== CHECKOUT_MARK)) as Record<string, string>;
            const marked = given[CHECKOUT_MARK] === '1';
            const fromCheckout = event.type.startsWith('checkout.') || marked;
            const completes = (type === 'checkout.completed')
                || (event.type === 'invoice.paid' && !(object.billing_reason === 'subscription_create' && marked));
            // `amount_refunded` is the total refunded so far.
            const refundedBefore = Number(event.data.previous_attributes?.amount_refunded) || 0;
            const amount = event.type === 'charge.refunded' ? (typeof object.amount_refunded === 'number' ? object.amount_refunded - refundedBefore : null)
                : invoice ? (typeof object.amount_paid === 'number' && event.type === 'invoice.paid' ? object.amount_paid : typeof object.amount_due === 'number' ? object.amount_due : null)
                : typeof object.amount_total === 'number' ? object.amount_total : typeof object.amount === 'number' ? object.amount : typeof object.amount_received === 'number' ? object.amount_received : null;
            return {
                eventId: `payment:stripe:${event.id}`, topic: 'payment.event', at: now(), provider: 'stripe', type, providerType: event.type,
                checkoutId: typeof object.id === 'string' && event.type.startsWith('checkout.') ? object.id : null, fromCheckout, completes,
                reference: typeof object.client_reference_id === 'string' ? object.client_reference_id : metadata.reference ?? null,
                customerEmail: typeof object.customer_email === 'string' ? object.customer_email : (object.customer_details as { email?: string } | undefined)?.email ?? null,
                amount, currency: typeof object.currency === 'string' ? object.currency.toUpperCase() : null, metadata, object,
            };
        },
    };
}

async function hmacHex(secret: string, text: string): Promise<string> {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
    return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export { sha256Hex as stripeHash };
