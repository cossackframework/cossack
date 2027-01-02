import { html, component, PreventDefaultResult, preventDefault } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";
import type { GlobalAttributes, ButtonAttributes, AriaAttributes, ControlEvent } from "../native-attributes";
import { Icon } from "../icons/Icon";
import { CloseCircleIcon as closeCircleIcon } from "@cossackframework/solar-icons/close-circle";

export type AttachmentType = "file" | "image" | "audio" | "video" | "archive" | "code";
export type AttachmentStatusVariant = "neutral" | "success" | "error";
export type AttachmentRemoveProps = Omit<ButtonAttributes,
    'type' | 'role' | 'aria-label' | 'aria-labelledby' | 'popovertarget' | 'popovertargetaction' |
    'formaction' | 'formenctype' | 'formmethod' | 'formnovalidate' | '?formnovalidate' | 'formtarget'>;
export type AttachmentThumbnailProps = Omit<GlobalAttributes<HTMLImageElement>,
    keyof AriaAttributes | 'role' | 'tabindex' | 'autofocus' | '?autofocus' | 'contenteditable'> & {
    loading?: 'eager' | 'lazy';
    decoding?: 'sync' | 'async' | 'auto';
    referrerpolicy?: ReferrerPolicy;
};
export type AttachmentProps = GlobalAttributes<HTMLDivElement> & {
    /** File name. Also used in the default `removeLabel`. */
    name: string;
    /** Formatted size, such as "2 MB". */
    size?: string;
    /** Icon type. Default: from the file extension. */
    type?: AttachmentType;
    thumbnail?: string;
    thumbnailProps?: AttachmentThumbnailProps;
    /** Status text. It does not change the color. */
    status?: string;
    statusVariant?: AttachmentStatusVariant;
    /** Default: `Remove ${name}`. */
    removeLabel?: string;
    removeProps?: AttachmentRemoveProps;
    /** Called on a click. The caller removes the file and moves the focus. */
    onRemove?: (event: ControlEvent<HTMLButtonElement, PointerEvent>) => unknown;
};

const TYPE_ICONS: Record<string, AttachmentType> = {
    pdf: "file", doc: "file", docx: "file", txt: "file",
    jpg: "image", jpeg: "image", png: "image", gif: "image", webp: "image", svg: "image",
    mp3: "audio", wav: "audio", ogg: "audio",
    mp4: "video", mov: "video", avi: "video", webm: "video",
    zip: "archive", rar: "archive", gz: "archive", "7z": "archive",
    js: "code", ts: "code", json: "code", html: "code", css: "code", py: "code",
};
function detectType(name: string): AttachmentType {
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    return Object.hasOwn(TYPE_ICONS, extension) ? TYPE_ICONS[extension] : 'file';
}

@Component()
export class Attachment extends Cossack<AttachmentProps> {
    render() {
        const { name, size, type, thumbnail, thumbnailProps, status, statusVariant = 'neutral',
            removeLabel = `Remove ${name}`, removeProps, onRemove, ...rest } = this.props;
        if (typeof name !== 'string' || !name.trim()) throw new Error('Attachment requires a nonempty filename.');
        if (typeof removeLabel !== 'string' || !removeLabel.trim()) throw new Error('Attachment removeLabel must be nonempty.');
        for (const [key, value] of Object.entries({ size, status, thumbnail })) {
            if (value !== undefined && typeof value !== 'string') throw new Error(`Attachment ${key} must be a string.`);
        }
        if (type !== undefined && !['file', 'image', 'audio', 'video', 'archive', 'code'].includes(type)) throw new Error('Attachment type is unsupported.');
        if (!['neutral', 'success', 'error'].includes(statusVariant)) throw new Error('Attachment statusVariant must be neutral, success or error.');
        if (onRemove !== undefined && typeof onRemove !== 'function') throw new Error('Attachment onRemove must be a function.');
        if (this.children != null && this.children !== false && this.children !== '') throw new Error('Attachment does not accept component children.');
        const resolvedType = type ?? detectType(name);
        const supplied = removeProps?.['@click'];
        const click: EventListener = event => {
            const nativeEvent = event as ControlEvent<HTMLButtonElement, PointerEvent>;
            if (nativeEvent.currentTarget.matches(':disabled')) return;
            if (typeof supplied === 'function') supplied(nativeEvent);
            else if (supplied instanceof PreventDefaultResult) supplied.handler.call(event.currentTarget, event);
            if (!event.defaultPrevented && !nativeEvent.currentTarget.matches(':disabled')) onRemove?.(nativeEvent);
        };
        const buttonProps = { ...removeProps, '@click': supplied instanceof PreventDefaultResult
            ? preventDefault(click, { novalidate: supplied.novalidate }) : click };

        return html`
            <div class="cs-attachment" ...=${rest}>
                ${thumbnail
                    ? html`<img class="cs-attachment__thumb" ...=${thumbnailProps} src=${thumbnail} alt="" aria-hidden="true" />`
                    : html`<div aria-hidden="true" data-file-type=${resolvedType} class="cs-attachment__icon">
                          ${this.renderTypeIcon(resolvedType)}
                      </div>`}
                <div class="cs-attachment__info">
                    <div class="cs-attachment__name" title=${name}>${name}</div>
                    <div class="cs-attachment__details">
                        ${size ? html`<span>${size}</span>` : null}
                        ${status ? html`<span class=${`cs-attachment__status cs-attachment__status--${statusVariant}`}>${status}</span>` : null}
                    </div>
                </div>
                ${onRemove
                    ? html`<button
                          class="cs-attachment__remove"
                          ...=${buttonProps} type="button" aria-label=${removeLabel}
                      ><span aria-hidden="true">${component(Icon, { entry: closeCircleIcon, size: 14 })}</span></button>`
                    : null}
            </div>
        `;
    }

    private renderTypeIcon(t: string) {
        switch (t) {
            case "image":
                return html`<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2" stroke="currentColor" stroke-width="1.5"/><path d="M21 15l-5-5L5 21" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
            case "audio":
                return html`<svg viewBox="0 0 24 24" fill="none"><path d="M9 18V5l12-2v13" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" stroke="currentColor" stroke-width="1.5"/><circle cx="18" cy="16" r="3" stroke="currentColor" stroke-width="1.5"/></svg>`;
            case "video":
                return html`<svg viewBox="0 0 24 24" fill="none"><rect x="2" y="4" width="20" height="16" rx="2" stroke="currentColor" stroke-width="1.5"/><path d="M10 9l5 3-5 3V9z" fill="currentColor"/></svg>`;
            case "archive":
                return html`<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="5" rx="1" stroke="currentColor" stroke-width="1.5"/><path d="M5 8v11a1 1 0 001 1h12a1 1 0 001-1V8" stroke="currentColor" stroke-width="1.5"/><path d="M10 12h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
            case "code":
                return html`<svg viewBox="0 0 24 24" fill="none"><path d="M8 9l-3 3 3 3M16 9l3 3-3 3M14 5l-4 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
            default:
                return html`<svg viewBox="0 0 24 24" fill="none"><path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9l-6-6z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M14 3v6h6" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
        }
    }
}
