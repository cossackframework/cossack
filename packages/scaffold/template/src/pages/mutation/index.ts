import { Cossack, createForm, Page, Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { html } from '@cossackframework/renderer';

const submission = input.object({
  email: input.string({ required: true, email: true, maxLength: 254, message: 'Enter a valid email address.' }),
  message: input.string({ required: true, minLength: 3, maxLength: 500, message: 'Enter a message of 3 to 500 characters.' }),
});

@Page({ transport: 'http' })
export default class MutationPage extends Cossack {
  form = createForm(this, submission, {
    id: 'mutation', values: { email: '', message: '' }, action: this.submitMessage,
    onSuccess: (_result, form) => form.clear(),
  });

  @Server({ input: submission })
  async submitMessage({ email }: InputOf<typeof submission>): Promise<string> {
    // This example saves nothing. Check permissions and write to your database here.
    return `Submission received for ${email.toLowerCase()}.`;
  }

  render() {
    const { form } = this;
    const email = form.field('email');
    const message = form.field('message');
    return html`
      <main>
        <h1>Validated mutation</h1>
        <p>This public example validates a submission and returns an acknowledgment. It does not save or send your data.</p>
        <form ...=${form.attributes}>
          <fieldset ?disabled=${form.pending}>
            <label ...=${email.label}>Email</label>
            <input ...=${email.input} type="email" autocomplete="email" />
            ${email.error ? html`<p ...=${email.message}>${email.error}</p>` : ''}
            <label ...=${message.label}>Message</label>
            <textarea ...=${message.input}></textarea>
            ${message.error ? html`<p ...=${message.message}>${message.error}</p>` : ''}
            <button type="submit">${form.pending ? 'Submitting…' : 'Submit'}</button>
          </fieldset>
        </form>
        ${form.error ? html`<p ...=${form.message}>${form.error}</p>` : ''}
        ${form.submitted ? html`<p role="status">${form.result}</p>` : ''}
      </main>
    `;
  }
}
