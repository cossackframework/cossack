import { blockMedia, validateBlocks, type Block, type BlockDeclaration } from '../blocks';
import { CmsError } from '../errors';
import { blocksShapeProblem } from '../fields';
import { LIBRARY_KEYS } from './files';
import type { HostKernel } from './kernel';

export class CmsBlocks {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    async available(): Promise<(BlockDeclaration & { readonly plugin?: string })[]> {
        const available: (BlockDeclaration & { readonly plugin?: string })[] = [];
        for (const block of this.#kernel.definitions.blocks.values()) if (!block.plugin || await this.#kernel.activation.pluginActive(block.plugin)) available.push(block);
        return available;
    }

    /** Every registered type, including those of inactive plugins. */
    get types(): ReadonlyMap<string, BlockDeclaration> { return this.#kernel.definitions.blocks; }
}

export async function checkWidgets(kernel: HostKernel, value: unknown): Promise<Block[]> {
    const shape = blocksShapeProblem(value);
    if (shape) throw new CmsError('CMS_VALIDATION', `Widgets ${shape}`, { fields: { blocks: shape } });
    const { blocks, errors } = validateBlocks(value as Block[], kernel.definitions.blocks);
    const first = Object.entries(errors)[0];
    if (first) throw new CmsError('CMS_VALIDATION', `${first[0]}: ${first[1]}`, { fields: errors });
    const plugins = [...new Set(blocks.map(block => kernel.definitions.blocks.get(block.type)?.plugin).filter((plugin): plugin is string => !!plugin))];
    for (const plugin of plugins) if (!(await kernel.activation.pluginActive(plugin))) throw new CmsError('CMS_VALIDATION', `Blocks of ${plugin} are not available while the plugin is inactive.`);
    const files = [...new Set(blockMedia(blocks, kernel.definitions.blocks))];
    if (files.length > 100) throw new CmsError('CMS_VALIDATION', 'Widgets name too many files.');
    if (files.length) {
        const list = files.map((_, index) => `$m${index}`).join(', ');
        const found = await kernel.db.read([{ rql: `SELECT count(*) FROM cms_files WHERE status = 'ready' AND ${LIBRARY_KEYS} AND id IN (${list})`, params: Object.fromEntries(files.map((file, index) => [`$m${index}`, file])) }]);
        if (Number(found.results[0]!.rows[0]![0] as bigint) !== files.length) throw new CmsError('CMS_VALIDATION', 'Widgets name a missing file.');
    }
    return blocks;
}
