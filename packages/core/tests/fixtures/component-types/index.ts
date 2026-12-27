import { Cossack, CossackService } from '@cossackframework/core';
import { component, html } from '@cossackframework/renderer';

interface CardProps { heading: string; onSaved?: (id: number) => void }

class Card extends Cossack<CardProps> {
    render() {
        const heading: string = this.props.heading;
        this.props.onSaved?.(1);
        // @ts-expect-error The prop is not in the props type.
        void this.props.title;
        // @ts-expect-error `heading` is a string.
        const count: number = this.props.heading;
        void count;
        return html`${heading}`;
    }
}

component(Card, { heading: 'Hello' });
// @ts-expect-error `heading` is required.
component(Card, {});
// @ts-expect-error `heading` is a string.
component(Card, { heading: 1 });
// @ts-expect-error The prop does not exist.
component(Card, { heading: 'Hello', titel: 'Hello' });

abstract class Base<Props extends CardProps> extends Cossack<Props> {
    protected label() { return this.props.heading; }
}
class Wide extends Base<CardProps & { wide: boolean }> {
    render() { const wide: boolean = this.props.wide; return html`${this.label()}${wide}`; }
}
component(Wide, { heading: 'Hello', wide: true });
// @ts-expect-error `wide` is required.
component(Wide, { heading: 'Hello' });

class Declared extends Cossack { declare props: CardProps }
component(Declared, { heading: 'Hello' });
// @ts-expect-error `heading` is required.
component(Declared, {});

class Untyped extends Cossack {
    render() { const anything: number = this.props.anything; return html`${anything}`; }
}
component(Untyped, { anything: 1 });

class AnyEnv extends Cossack { check() { const database: number = this.env.DB; return database; } }
class AnyEnvService extends CossackService { check() { const database: number = this.env.DB; return database; } }
const components: Cossack[] = [new Card(), new Wide(), new AnyEnv()];
void components; void AnyEnvService;
