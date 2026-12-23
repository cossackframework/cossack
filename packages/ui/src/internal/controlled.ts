/** A parent updates `props.value` in a later render, so a fast second edit sees an old value.
This keeps the last sent value until the parent renders new props. */
export class ControlledValue<T> {
    private emitted?: { props: object; value: T };

    base(props: object, current: T): T {
        return this.emitted?.props === props ? this.emitted.value : current;
    }

    pending(props: object): boolean {
        return this.emitted?.props === props;
    }

    changed(props: object, current: T, value: T): boolean {
        return !Object.is(value, current) || !Object.is(value, this.base(props, current));
    }

    emit<V extends T>(props: object, value: V): V {
        this.emitted = { props, value };
        return value;
    }

    reset(): void {
        this.emitted = undefined;
    }
}
