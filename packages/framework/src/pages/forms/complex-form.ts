import { ActionValidationError, Cossack, createForm, Page, Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { component, html } from '@cossackframework/renderer';
import { Alert, Button, Field, Form, Input } from '@cossackframework/ui';

const contact = input.object({
  name: input.string({ required: true, message: 'Name is required' }),
  address: input.object({
    street: input.string({ required: true, message: 'Street is required' }),
    city: input.string({ required: true, message: 'City is required' }),
    state: input.string({ required: true, minLength: 2, message: 'State is required (min 2 chars)' }),
  }),
});

/** This form also works without JavaScript, because the page has post(). */
@Page({ transport: 'http' })
export default class ComplexForm extends Cossack {
  form = createForm(this, contact, { values: { name: '', address: { street: '', city: '', state: '' } }, action: this.save });

  post() {
    return this.form.post();
  }

  @Server({ input: contact })
  async save({ address }: InputOf<typeof contact>) {
    if (address.city.toLowerCase() === 'atlantis') throw new ActionValidationError({ 'address.city': 'We do not deliver to this city' });
  }

  render() {
    const { form } = this;
    return html`
      <div class="max-w-150 mx-auto p-8 space-y-4">
        <h1>Complex Form</h1>
        ${form.submitted ? component(Alert, { variant: 'success' }, 'Form submitted successfully!') : null}
        ${form.error ? component(Alert, { variant: 'destructive' }, form.error) : null}
        ${component(Form, { ...form.attributes, class: 'space-y-4' }, html`
          ${component(Field, { label: 'Name', field: form.field('name'), control: attributes => component(Input, attributes) })}
          <fieldset class="space-y-4">
            <legend>Address</legend>
            ${component(Field, { label: 'Street', field: form.field('address.street'), control: attributes => component(Input, attributes) })}
            ${component(Field, { label: 'City', field: form.field('address.city'), control: attributes => component(Input, attributes) })}
            ${component(Field, { label: 'State', field: form.field('address.state'), control: attributes => component(Input, attributes) })}
          </fieldset>
          ${component(Button, { type: 'submit' }, 'Submit')}
        `)}
      </div>
    `;
  }
}
