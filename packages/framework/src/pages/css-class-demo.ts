import { Cossack, Page } from '@cossackframework/core';
import { html, type TemplateResult } from '@cossackframework/renderer';

@Page()
export class CSSClassDemo extends Cossack {
   
    render(): TemplateResult {
        const backgroundClass = 'bg-red-500';
        const wide = true;

        return html`
            <h1>CSS Class Demo</h1>
            
            <div class="flex">
                <!-- This is working at SSR time, but not at CSR time -->
                <div class="h-25 w-25 ${backgroundClass}"></div>
                
                <!-- This is working at both SSR and CSR time -->
                <div class="bg-red-500 h-25 ${wide ? 'w-25' : 'w-10'}"></div>
            </div>
        `;
    }
}

export default CSSClassDemo;
