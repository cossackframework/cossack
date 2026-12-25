import { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Step, type StepResult } from '@tiptap/pm/transform';
import type { RichTextDoc } from '@cossackframework/cms';
import { richTextSchema } from '../rich-text-schema';

export type { ProseMirrorNode };

export function openDocument(json: RichTextDoc | null): ProseMirrorNode {
    return json && json.content.length ? ProseMirrorNode.fromJSON(richTextSchema(), json) : richTextSchema().topNodeType.createAndFill()!;
}

export function applyStep(doc: ProseMirrorNode, json: unknown): StepResult {
    return Step.fromJSON(richTextSchema(), json).apply(doc);
}
