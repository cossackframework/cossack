import {
  Cossack,
  Page,
  storeRules,
  flash,
  State,
  Store,
  type NestedErrors,
} from '@cossackframework/core';
import { component, html } from '@cossackframework/renderer';
import { Button, Input } from '@cossackframework/ui';

interface AddressForm {
  street: string;
  city: string;
  state: string;
}

interface ComplexFormShape {
  name: string;
  address: AddressForm;
}

@Page({ transport: 'http' })
export default class ComplexForm extends Cossack {
  @State({ flash: true })
  success: string | undefined;

  @State({ flash: true })
  errors: NestedErrors<ComplexFormShape> | undefined;

  @State({ old: true })
  name: string = '';

  @Store({ old: true })
  address: AddressForm = { street: '', city: '', state: '' };

  async post() {
    const { data, valid } = await this.c.getFormData<ComplexFormShape>({
      flash: { input: ['name', 'address.street', 'address.city', 'address.state'] },
      rules: storeRules<ComplexFormShape>({
        name: { required: true, message: 'Name is required' },
        address: {
          street: { required: true, message: 'Street is required' },
          city: { required: true, message: 'City is required' },
          state: { required: true, minLength: 2, message: 'State is required (min 2 chars)' },
        },
      }),
    });

    if (!valid) {
      return this.back();
    }

    console.log('Validated form data:', data.name, data.address.street);
    flash('success', 'Form submitted successfully!');
    return this.c.redirect('/forms/complex');
  }

  render() {
    return html`
      <div>
        <h1>Complex Form</h1>
        ${this.success ? html`<p style="color: green;">${this.success}</p>` : ''}
        ${this.errors ? html`<p style="color: red;">Please fix the errors below.</p>` : ''}

        <form method="post" novalidate>
          <div>
            <label for="name">Name:</label>
            ${component(Input, { name: 'name', value: this.name })}
            ${this.hasError('name') ? html`<span class="text-red-500 text-sm">${this.getError('name')}</span>` : ''}
          </div>

          <fieldset>
            <legend>Address</legend>
            <div>
              <label for="street">Street:</label>
              ${component(Input, { name: 'address[street]', value: this.address.street })}
              ${this.hasError('address.street') ? html`<span class="text-red-500 text-sm">${this.getError('address.street')}</span>` : ''}
            </div>

            <div>
              <label for="city">City:</label>
              ${component(Input, { name: 'address[city]', value: this.address.city })}
              ${this.hasError('address.city') ? html`<span class="text-red-500 text-sm">${this.getError('address.city')}</span>` : ''}
            </div>

            <div>
              <label for="state">State:</label>
              ${component(Input, { name: 'address[state]', value: this.address.state })}
              ${this.hasError('address.state') ? html`<span class="text-red-500 text-sm">${this.getError('address.state')}</span>` : ''}
            </div>
          </fieldset>

          ${component(Button, { type: 'submit', variant: 'default'}, 'Submit')}
        </form>
      </div>
    `;
  }
}
