import { html } from "@cossackframework/renderer";
import { Cossack, Component } from "@cossackframework/core";

import type { GlobalAttributes, TableCellAttributes, TableHeadAttributes } from "../native-attributes";

export type TableProps = GlobalAttributes<HTMLTableElement> & {
    /** Gives every second row a background. */
    striped?: boolean;
    /** Attributes of the scroll wrapper. Other attributes go to the table. */
    wrapperProps?: GlobalAttributes<HTMLDivElement>;
};

@Component()
export class Table extends Cossack<TableProps> {
    render() {
        const { striped = false, wrapperProps, ...rest } = this.props;
        if (typeof striped !== "boolean") throw new Error("Table striped must be a boolean.");

        return html`
            <div class=${`cs-table${striped ? " cs-table--striped" : ""}`} ...=${wrapperProps}>
                <table class="cs-table__element" ...=${rest}>
                    ${this.children}
                </table>
            </div>
        `;
    }
}

@Component()
export class TableHeader extends Cossack<GlobalAttributes<HTMLTableSectionElement>> {
    render() {
        return html`<thead class="cs-table__header" ...=${this.props}>${this.children}</thead>`;
    }
}

@Component()
export class TableBody extends Cossack<GlobalAttributes<HTMLTableSectionElement>> {
    render() {
        return html`<tbody class="cs-table__body" ...=${this.props}>${this.children}</tbody>`;
    }
}

@Component()
export class TableRow extends Cossack<GlobalAttributes<HTMLTableRowElement>> {
    render() {
        return html`<tr class="cs-table__row" ...=${this.props}>${this.children}</tr>`;
    }
}

@Component()
export class TableHead extends Cossack<TableHeadAttributes> {
    render() {
        return html`<th class="cs-table__head" ...=${this.props}>${this.children}</th>`;
    }
}

@Component()
export class TableCell extends Cossack<TableCellAttributes> {
    render() {
        return html`<td class="cs-table__cell" ...=${this.props}>${this.children}</td>`;
    }
}
