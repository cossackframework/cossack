import * as helpers from 'cf/config';

/** Runs the text of a `cloudflare.config.ts` and returns its Worker. */
export function readWorker(text, mode = 'production') {
  const names = Object.keys(helpers);
  const body = text.replace(/^import .*$/gm, '').replace('export default', 'return').replaceAll(' as keyof typeof modes', '');
  const config = new Function(...names, 'entrypoint', body)(...names.map(name => helpers[name]), 'entrypoint');
  return (typeof config === 'function' ? config({ mode }) : config).worker;
}
