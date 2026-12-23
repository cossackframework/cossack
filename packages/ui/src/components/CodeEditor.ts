import { html, type TemplateResult } from "@cossackframework/renderer";
import { Client, ClientState, Component, Cossack } from "@cossackframework/core";
import type { CodeEditorHandle } from "../internal/code-editor.client";

export type CodeEditorProps = {
    /** ID of the editor element. */
    id: string;
    value: string;
    /** `json`, `html`, `sql` or another name CodeMirror knows. Empty for plain text. */
    language?: string;
    /** Accessible name. */
    label?: string;
    placeholder?: string;
    readOnly?: boolean;
    /** Shows a read-only diff against this text. */
    original?: string;
    /** A JSON Schema for checks, completion and hover help. JSON only. */
    schema?: object;
    /** Classes of the frame. Default: a bordered box. */
    class?: string;
    onChange?(value: string): void;
    /** Runs on Ctrl+Enter or Cmd+Enter. */
    onSubmit?(value: string): void;
};

/** A CodeMirror 6 editor. The browser loads it on first use, and until then a plain box shows the text. */
@Component()
export class CodeEditor extends Cossack {
    declare props: CodeEditorProps;
    @ClientState() private ready = false;
    @ClientState() private failed = false;
    private handle?: CodeEditorHandle;
    private surface?: HTMLElement;
    private language = "";

    @Client()
    updated(changed: Map<string | number | symbol, unknown>) {
        super.updated(changed);
        if (!this.handle || !this.ready) return;
        this.handle.setValue(this.props.value ?? "");
        const language = this.props.language ?? "";
        if (language !== this.language) { this.language = language; void this.handle.setLanguage(language); }
        this.handle.configure(this.mountOptions());
    }

    @Client()
    private mountOptions() {
        return { readOnly: this.props.readOnly === true || this.props.original !== undefined, original: this.props.original ?? null, schema: this.props.schema ?? null };
    }

    @Client()
    private async connect(element: Element | undefined) {
        if (!element || this.surface === element) return;
        this.surface = element as HTMLElement;
        try {
            const { mountCodeEditor } = await import("../internal/code-editor.client");
            this.handle?.destroy();
            this.surface.replaceChildren();
            this.language = this.props.language ?? "";
            this.handle = mountCodeEditor(this.surface, {
                ...this.mountOptions(), value: this.props.value ?? "", language: this.language,
                placeholder: this.props.placeholder ?? "", label: this.props.label ?? "Code",
                onChange: value => this.props.onChange?.(value),
                onSubmit: value => {
                    if (!this.props.onSubmit) return false;
                    this.props.onSubmit(value);
                    return true;
                },
            });
            this.ready = true;
        } catch (error) {
            console.error("[ui] the code editor could not load", error);
            this.failed = true;
        }
    }

    onCleanup() {
        this.handle?.destroy();
        this.handle = undefined;
    }

    render(): TemplateResult {
        const frame = this.props.class ?? "min-h-[8rem] rounded-md border border-input bg-background shadow-xs focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]";
        return html`<div class=${`cs-code-editor ${frame} overflow-hidden text-sm`} data-language=${this.props.language ?? ""}>
            ${this.failed ? html`<p role="alert" class="px-3 py-2 text-xs text-destructive">The code editor could not load. Reload the page to try again.</p>` : null}
            <div id=${this.props.id} class="cs-code-editor__surface" ref=${(element: Element) => this.connect(element)}>
                ${this.ready ? null : html`<pre class="m-0 whitespace-pre-wrap break-words px-3 py-2 font-mono text-[0.8125rem] leading-6 text-foreground">${this.props.value ?? ""}</pre>`}
            </div>
        </div>`;
    }
}
