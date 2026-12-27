import { type BlockDeclaration } from '@cossackframework/cms';
import { blockTreeProblem, moveRows, placeBlocks, type MenuRow } from '@cossackframework/cms/internal';
import type { EditorBlock } from './editor';

export function blockRows(blocks: readonly EditorBlock[]): MenuRow[] {
    return placeBlocks(blocks).map(place => ({ id: place.block._id, kind: 'link', label: '', depth: place.depth }) as MenuRow);
}

export function nestRows(rows: readonly MenuRow[], blocks: readonly EditorBlock[]): EditorBlock[] {
    const index = new Map(placeBlocks(blocks).map(place => [place.block._id, place.block]));
    const top: EditorBlock[] = [];
    const stack: { block: EditorBlock; depth: number }[] = [];
    for (const row of rows) {
        const block: EditorBlock = { ...index.get(row.id)!, children: [] };
        while (stack.length && stack.at(-1)!.depth >= row.depth) stack.pop();
        const parent = stack.at(-1);
        if (parent) parent.block.children!.push(block); else top.push(block);
        stack.push({ block, depth: row.depth });
    }
    const tidy = (list: EditorBlock[]): EditorBlock[] => list.map(block => {
        const children = tidy(block.children ?? []);
        return children.length || index.get(block._id)?.children ? { ...block, children } : (({ children: _, ...rest }) => rest)(block);
    });
    return tidy(top);
}

export function reorderBlocks(blocks: readonly EditorBlock[], from: number, to: number, depth: number, types: ReadonlyMap<string, BlockDeclaration>): EditorBlock[] {
    const rows = blockRows(blocks);
    const moved = moveRows(rows, from, to, depth);
    if (moved.every((row, position) => row.id === rows[position]?.id && row.depth === rows[position]?.depth)) return [...blocks];
    const next = nestRows(moved, blocks);
    return blockTreeProblem(next, types) ? [...blocks] : next;
}

