import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { Button, Modal, Input, NativeSelect } from '@cossackframework/ui';
import { mediaKind } from '@cossackframework/cms';
import type { MediaPreview } from './field-controls';
import { notice } from './ui';

export interface MediaChooserState {
    open: boolean;
    field: string;
    multiple: boolean;
    search: string;
    kind: string;
    items: MediaPreview[];
    accept?: string;
    error?: string;
    canUpload?: boolean;
    uploadMultiple?: boolean;
    busy?: boolean;
}

export const MEDIA_KIND_CHOICES: readonly { value: string; label: string }[] = [
    { value: '', label: 'All files' }, { value: 'image', label: 'Images' }, { value: 'video', label: 'Video' }, { value: 'audio', label: 'Audio' },
    { value: 'document', label: 'Documents' }, { value: 'archive', label: 'Archives' },
];

export function chooserKind(field: { readonly kinds: readonly string[] } | null | undefined): string {
    return field?.kinds[0] ?? 'image';
}

export const MEDIA_ACCEPT = 'image/*,video/*,audio/*';

export const closedChooser = (): MediaChooserState => ({ open: false, field: '', multiple: false, search: '', kind: 'image', items: [] });

export interface MediaChooserHandlers {
    search(text: string): void;
    filter(kind: string): void;
    choose(file: MediaPreview): void;
    upload(event: Event): void;
    close(): void;
}

export function mediaChooser(state: MediaChooserState, handlers: MediaChooserHandlers): TemplateResult {
    return component(Modal, { open: state.open, size: 'max-w-3xl', 'aria-label': __('Choose media'), onOpenChange: (open: boolean) => { if (!open) handlers.close(); } }, html`
        <div class="space-y-4">
            <div class="flex items-center justify-between gap-3">
                <div role="heading" aria-level="2" class="text-lg font-semibold text-foreground">${__('Choose media')}</div>
                ${component(Button, { type: 'button', variant: 'ghost', size: 'sm', '@click': () => handlers.close() }, state.multiple ? __('Done') : __('Close'))}
            </div>
            <div class="flex flex-wrap items-center gap-2">
                ${component(Input, { type: 'search', class: 'max-w-xs', placeholder: __('Search media'), 'aria-label': __('Search media'), '.value': state.search,
                    '@change': (event: Event) => handlers.search((event.target as HTMLInputElement).value) })}
                ${component(NativeSelect, { inline: true, 'aria-label': __('Media type'), '@change': (event: Event) => handlers.filter((event.target as HTMLSelectElement).value) }, html`
                    ${MEDIA_KIND_CHOICES.map(choice => html`<option value=${choice.value} ?selected=${choice.value === state.kind}>${__(choice.label)}</option>`)}`)}
                ${state.canUpload === false ? null : html`<label class="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted">
                    ${state.busy ? __('Uploading…') : state.uploadMultiple === false ? __('Upload file') : __('Upload files')}<input type="file" ?multiple=${state.uploadMultiple !== false} accept=${state.accept ?? MEDIA_ACCEPT} class="sr-only" ?disabled=${!!state.busy} @change=${(event: Event) => handlers.upload(event)}>
                </label>`}
            </div>
            ${state.error ? notice(state.error, 'error') : null}
            <ul class="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
                ${state.items.map(file => html`<li>
                    <button type="button" class="w-full overflow-hidden rounded-md border border-border bg-muted p-0 text-left hover:ring-2 hover:ring-ring cursor-pointer" @click=${() => handlers.choose(file)}>
                        ${mediaKind(file.contentType) === 'image' ? html`<img src=${file.url} alt=${file.alt} class="aspect-square w-full object-cover" loading="lazy">`
                            : html`<span class="flex aspect-square items-center justify-center p-2 text-xs text-muted-foreground">${file.title}</span>`}
                        <span class="block truncate bg-card px-2 py-1 text-xs text-foreground">${file.title}</span>
                    </button>
                </li>`)}
            </ul>
            ${state.items.length ? null : html`<p class="text-sm text-muted-foreground">${__('No media found. Upload files to add them.')}</p>`}
        </div>`);
}

export async function uploadFile(file: File, signal?: AbortSignal): Promise<MediaPreview> {
    const failed = async (response: Response, fallback: string) => {
        const result = await response.json().catch(() => ({})) as { error?: string };
        return new Error(`${file.name}: ${result.error ?? fallback}`);
    };
    const began = await fetch('/api/cms/uploads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, type: file.type, size: file.size }), signal });
    if (!began.ok) throw await failed(began, __('the upload could not start.'));
    const target = await began.json() as { id: string; url: string; method: string; headers: Record<string, string>; direct: boolean };
    const sent = await fetch(target.url, { method: target.method, headers: target.headers, body: file, credentials: target.direct ? 'omit' : 'same-origin', signal });
    if (!sent.ok) throw target.direct ? new Error(`${file.name}: ${__('the storage service refused the upload.')}`) : await failed(sent, __('the upload failed.'));
    const completed = await fetch(`/api/cms/uploads/${target.id}/complete`, { method: 'POST', signal });
    if (!completed.ok) throw await failed(completed, __('the upload failed.'));
    return (await completed.json() as { file: MediaPreview }).file;
}

export async function uploadMedia(input: HTMLInputElement): Promise<{ files: MediaPreview[]; error: string }> {
    const files: MediaPreview[] = [];
    let error = '';
    for (const file of [...(input.files ?? [])]) {
        try { files.push(await uploadFile(file)); }
        catch (failure) { error = (failure as Error).message || __('The upload failed.'); }
    }
    input.value = '';
    return { files, error };
}

export function withFile(value: unknown, id: string, multiple: boolean): unknown {
    if (!multiple) return id;
    return [...new Set([...(Array.isArray(value) ? value as string[] : []), id])];
}
