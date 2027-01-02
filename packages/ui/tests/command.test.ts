import { expect, it } from 'vitest';
import { component } from '@cossackframework/core';
import { renderToString } from '@cossackframework/renderer';
import { Command } from '../src/components/Command';

it('renders a closed named dialog and linked search results for hydration', () => {
    const output = renderToString(component(Command, { id: 'commands', label: 'Navigate', open: true, 'data-test': 'palette', items: [{ id: '/home', label: 'Home' }, { id: 'disabled', label: 'Unavailable', disabled: true }] }));
    const dialog = output.match(/<dialog\b[^>]*>/)![0];
    expect(dialog).toContain('aria-label="Navigate"');
    expect(dialog).toContain('data-test="palette"');
    expect(dialog).not.toMatch(/\sopen(?:=|>|\s)/);
    expect(output).toContain('role="combobox"');
    expect(output).toContain('aria-controls="commands-list"');
    expect(output).toContain('aria-activedescendant="commands-option-%2Fhome"');
    expect(output).toContain('role="listbox"');
    expect(output).toContain('aria-disabled="true"');
});
it('does not create a dangling active result for empty or disabled results', () => {
    for (const items of [[], [{ id: 'one', label: 'One', disabled: true }]]) {
        expect(renderToString(component(Command, { id: 'commands', label: 'Navigate', items }))).not.toContain('aria-activedescendant=');
    }
});
it.each([{ id: 'two words' }, { label: '' }, { searchLabel: '' }, { items: [{ id: 'a', label: 'A' }, { id: 'a', label: 'Again' }] }])('rejects invalid command contracts: %j', props => {
    expect(() => renderToString(component(Command, { id: 'commands', label: 'Navigate', ...props }))).toThrow('Command');
});

it('uses grouped visual order for filtering and keeps application data unchanged', () => {
    const items = [{ id: 'one', label: 'One', group: 'A' }, { id: 'two', label: 'Two', group: 'B' }, { id: 'three', label: 'Three', group: 'A' }] as const;
    const command = new Command();
    command.props = { id: 'commands', label: 'Commands', items, grouped: true };
    expect(command.getFiltered().map(item => item.id)).toEqual(['one', 'three', 'two']);
    expect(items.map(item => item.id)).toEqual(['one', 'two', 'three']);
    (command as unknown as { searchText: string }).searchText = '  TWO  ';
    expect(command.getFiltered().map(item => item.id)).toEqual(['two']);
});
it('keeps rich option names and descriptions separate from decorative content', () => {
    const out = renderToString(component(Command, { id: 'commands', label: 'Commands', grouped: true, open: true,
        items: [{id:'one',label:'One',group:'Actions',description:'Alt+1'}], renderItem:()=> 'Decorative' }));
    expect(out).toContain('role="group" aria-label="Actions"');
    expect(out).toContain('role="option" aria-label="One" aria-description="Alt+1"');
    expect(out).toContain('Decorative');
});

it('treats blank group labels as ungrouped content rather than unnamed ARIA groups', () => {
    const out = renderToString(component(Command, { id: 'commands', label: 'Commands', grouped: true, open: true,
        items: [{id:'one',label:'One',group:'   '}] }));
    expect(out).not.toContain('role="group"');
    expect(out).toContain('role="option" aria-label="One"');
});

it('shows items the application matched while there is text, whatever their label', () => {
    const items = [{ id: 'screen', label: 'Settings' }, { id: 'entry', label: 'Hello world', group: 'Posts', matched: true }] as const;
    const command = new Command();
    command.props = { id: 'commands', label: 'Commands', items, grouped: true };
    expect(command.getFiltered().map(item => item.id)).toEqual(['screen']);
    (command as unknown as { searchText: string }).searchText = 'hel';
    expect(command.getFiltered().map(item => item.id)).toEqual(['entry']);
    (command as unknown as { searchText: string }).searchText = 'sett';
    expect(command.getFiltered().map(item => item.id)).toEqual(['screen', 'entry']);
    expect(() => renderToString(component(Command, { id: 'commands', label: 'Commands', items: [{ id: 'a', label: 'A', matched: 'yes' as unknown as boolean }] }))).toThrow('matched');
});

it('leaves the options out until the palette opens, and keeps them after it closes', () => {
    const items = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }];
    const closed = renderToString(component(Command, { id: 'commands', label: 'Commands', items }));
    expect(closed).toContain('role="listbox"');
    expect(closed).not.toContain('role="option"');
    expect(closed).not.toContain('aria-activedescendant=');
    expect(closed).not.toContain('No results found.');
    const command = new Command();
    const options = () => { const output = renderToString(command.render()); return output.split('role="option"').length - 1; };
    command.props = { id: 'commands', label: 'Commands', items, open: false };
    expect(options()).toBe(0);
    command.props = { ...command.props, open: true };
    expect(options()).toBe(2);
    command.props = { ...command.props, open: false };
    expect(options()).toBe(2);
});
