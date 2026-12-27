import { component, html } from '@cossackframework/renderer';
import { Client, ClientState, ClientVisibleError, Cossack, Page, RpcError, Server, type HeadContext, type HeadValue, type UploadStream } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Alert, Card, Progress, Typography } from '@cossackframework/ui';

const MAX_BYTES = 100 * 1024 * 1024;

@Page({ transport: 'http' })
export default class UploadDemo extends Cossack {
    @ClientState() result = '';
    @ClientState() error = '';
    /** The name is the method name plus `Progress`, so the browser fills it in. */
    @ClientState() uploadProgress = 0;

    head(_context: HeadContext): HeadValue {
        return { title: 'Streamed uploads', description: 'Send a large file to a server method as a stream.' };
    }

    @Server({ upload: { maxBytes: MAX_BYTES }, input: input.args(input.upload()) })
    async upload(file: UploadStream) {
        // A real page pipes the stream to storage:
        // storage.put(context, key, file.stream(), { size: file.size })
        const reader = file.stream().getReader();
        let bytes = 0;
        let chunks = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (chunks++ === 0 && value[0] === 0x4d && value[1] === 0x5a) throw new ClientVisibleError('Programs are not accepted.');
            bytes += value.byteLength;
        }
        return { name: file.name, bytes, chunks };
    }

    @Client()
    async send(event: Event) {
        const field = event.target as HTMLInputElement;
        const file = field.files?.[0];
        if (!file) return;
        this.result = '';
        this.error = '';
        this.uploadProgress = 0;
        try {
            const { name, bytes, chunks } = await this.upload(file);
            this.result = `${name}: ${bytes} bytes in ${chunks} chunks`;
        } catch (error) {
            this.error = error instanceof RpcError ? error.message : 'The upload failed.';
        }
        field.value = '';
    }

    render() {
        return html`
            <div class="space-y-6">
                ${component(Typography, { variant: 'h1' }, 'Streamed uploads')}
                ${component(Typography, { variant: 'lead' }, 'The server method reads the file from the request as it arrives, up to 100 MB.')}
                ${component(Card, { padding: 'default', class: 'max-w-xl' }, html`
                    <div class="space-y-4">
                        <label class="block text-sm font-medium" for="upload-file">File</label>
                        <input id="upload-file" type="file" class="block w-full text-sm" ?disabled=${!!this.loading.upload} @change=${this.send} />
                        ${component(Progress, { label: 'Upload progress', value: Math.round(this.uploadProgress) })}
                        ${this.result ? html`<p class="text-sm" data-testid="upload-result">${this.result}</p>` : null}
                        ${this.error ? component(Alert, { variant: 'destructive', 'data-testid': 'upload-error' }, this.error) : null}
                    </div>
                `)}
            </div>
        `;
    }
}
