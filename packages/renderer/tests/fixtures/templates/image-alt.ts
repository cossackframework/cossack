import { html } from '@cossackframework/renderer';

export const view = (url: string, name: string, props: Record<string, unknown>) => html`
  <img src=${url}>
  <img src=${url} alt=${name}>
  <img src=${url} alt="">
  <img src=${url} ...=${props}>`;
