import { BLOCK_LIMITS, flattenBlocks, validateBlocks, type Block, type BlockDeclaration } from '../blocks';
import { blocksShapeProblem } from '../block-shape';
import { ENTRY_VIEW_REFUSED_BLOCKS } from '../hooks';

const MAX_BYTES = 128_000;

/** Checks the blocks that a plugin drew. A script in the page could act as the visitor, so HTML is refused. */
export function checkDrawnBlocks(value: unknown, types: ReadonlyMap<string, BlockDeclaration>): Block[] {
    if (!Array.isArray(value)) throw new Error('it must return a list of blocks.');
    let count = 0;
    const withIds = (list: readonly unknown[], depth: number): unknown[] => {
        if (depth > BLOCK_LIMITS.depth) throw new Error(`it returns blocks that nest deeper than ${BLOCK_LIMITS.depth} levels.`);
        return list.map(entry => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('it must return a list of blocks.');
            const { type, data = {}, layout, style, children } = entry as Record<string, unknown>;
            return { _id: `d${++count}`, type, data, ...(layout ? { layout } : {}), ...(style ? { style } : {}), ...(Array.isArray(children) ? { children: withIds(children, depth + 1) } : {}) };
        });
    };
    const blocks = withIds(value, 1) as Block[];
    if (JSON.stringify(blocks).length > MAX_BYTES) throw new Error(`it returns more than ${MAX_BYTES / 1_000} KB.`);
    const shape = blocksShapeProblem(blocks);
    if (shape) throw new Error(`its blocks ${shape}`);
    const { blocks: valid, errors } = validateBlocks(blocks, types);
    const refused = flattenBlocks(blocks).find(block => ENTRY_VIEW_REFUSED_BLOCKS.has(block.type) || block.type === 'core/pattern' || types.get(block.type)?.server);
    if (refused) throw new Error(`it returns ${refused.type}, which server code cannot draw.`);
    const [problem] = Object.entries(errors);
    if (problem) throw new Error(`block ${problem[0]} (${flattenBlocks(blocks).find(block => block._id === problem[0].split('.')[0])?.type}) ${problem[1]}`);
    return valid;
}
