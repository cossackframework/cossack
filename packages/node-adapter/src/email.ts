import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailAddress {
    name?: string;
    address: string;
}

export interface EmailMessageInput {
    to: string | EmailAddress | (string | EmailAddress)[];
    from?: string | EmailAddress;
    subject: string;
    html?: string;
    text?: string;
    cc?: string | EmailAddress | (string | EmailAddress)[];
    bcc?: string | EmailAddress | (string | EmailAddress)[];
    replyTo?: string | EmailAddress;
}

export interface EmailSendResult {
    messageId: string;
}

export interface NodeEmailOptions {
    host: string;
    port: number;
    /** Default: true for port 465. */
    secure?: boolean;
    auth: {
        user: string;
        pass: string;
    };
    /** Used when a message has no `from`. */
    from?: string;
}

export interface NodeEmailSender {
    send(message: EmailMessageInput): Promise<EmailSendResult>;
}

/** Sends by SMTP, with the same `send()` call as `env.EMAIL` on Cloudflare. */
export function createNodeEmailSender(options: NodeEmailOptions): NodeEmailSender {
    const transport: Transporter = nodemailer.createTransport({
        host: options.host,
        port: options.port,
        secure: options.secure ?? options.port === 465,
        auth: {
            user: options.auth.user,
            pass: options.auth.pass,
        },
    });

    const defaultFrom = options.from;

    return {
        async send(message: EmailMessageInput): Promise<EmailSendResult> {
            const from = message.from ?? defaultFrom;
            if (!from) {
                throw new Error(
                    'Missing "from" email address. Provide message.from or configure options.from.',
                );
            }
            const info = await transport.sendMail({
                from,
                to: message.to,
                subject: message.subject,
                html: message.html,
                text: message.text,
                cc: message.cc,
                bcc: message.bcc,
                replyTo: message.replyTo,
            });
            return { messageId: info.messageId };
        },
    };
}
