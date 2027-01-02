import { commandSpecs } from './command-specs.js';

const COMMANDS = { g: 'generate', d: 'delete', migrate: 'migration', seed: 'seeder', ssg: 'build', v: 'version', h: '--help', help: '--help', '-V': '--version' };
const TYPES = { p: 'page', c: 'component', l: 'layout', m: 'middleware', s: 'service' };
const ACTIONS = { generate: TYPES, delete: TYPES, migration: { latest: 'up' }, lang: { init: 'publish' } };
const OPTIONS = { '-f': ['--force'], '-y': ['--yes'], '-m': ['--mode'], '--ni': ['--no-index'], '--dialect': ['--database'],
  '--local': ['--target', 'local'], '--remote': ['--target', 'remote'] };

function replacedOption(token, spec) {
  const at = token.indexOf('=');
  const name = at < 0 ? token : token.slice(0, at);
  const current = Object.hasOwn(OPTIONS, name) ? OPTIONS[name] : undefined;
  if (!current || !Object.hasOwn(spec.definitions([], true), current[0].slice(2))) return undefined;
  if (at < 0) return current;
  const value = token.slice(at + 1);
  if (current.length === 1) return [`${current[0]}=${value}`];
  if (value !== 'false') return current;
  return name === '--remote' ? ['--target', 'local'] : [];
}

/**
 * Finds removed names in the arguments of `cossack`. `tokens` has an array for each argument: the
 * same argument, or what to write now. `notes` has one sentence for each change, without values.
 */
export function currentNames(argv) {
  const tokens = argv.map(argument => [argument]);
  const notes = [];
  const change = (index, next, before, after) => {
    tokens[index] = next;
    notes.push(`"${before}" is now "${after}".`);
  };
  if (!argv.length) return { tokens, notes };
  let [head, ...tail] = argv[0].split(':');
  const renamed = Object.hasOwn(COMMANDS, head) ? COMMANDS[head] : undefined;
  const command = renamed ?? head;
  const spec = Object.hasOwn(commandSpecs, command) ? commandSpecs[command] : undefined;
  if (tail.length && !spec) return { tokens, notes };
  if (tail.length || renamed) {
    change(0, [command, ...tail], `cossack ${argv[0]}`, ['cossack', command, ...tail].join(' '));
  }
  if (!spec) return { tokens, notes };

  const action = tail[0] ?? argv[1];
  const at = tail.length ? 0 : 1;
  const replaceAction = next => {
    if (at) change(1, [next], `cossack ${command} ${action}`, `cossack ${command} ${next}`);
    else change(0, [command, next, ...tail.slice(1)], `cossack ${command} ${action}`, `cossack ${command} ${next}`);
  };
  if (action === 'help') replaceAction('--help');
  else if (Object.hasOwn(ACTIONS[command] ?? {}, action ?? '')) replaceAction(ACTIONS[command][action]);

  for (let index = 1; index < argv.length && argv[index] !== '--'; index++) {
    const next = replacedOption(argv[index], spec);
    if (next) change(index, next, argv[index].split('=')[0], next.length ? next.join(' ').split('=')[0] : 'not needed');
  }
  return { tokens, notes };
}

/** The name of the command in a JSON result. */
export function resultCommand(name) {
  if (name === undefined || name === '--help' || name === '-h') return 'cossack';
  return name === '--version' ? 'version' : name;
}

const ARGUMENT = String.raw`[^\S\n]+(?:[^\s"'\x60;&|()<>]*=(?:"[^"\n]*"|'[^'\n]*')|"[^"\n]*"|'[^'\n]*'|[^\s"'\x60;&|()<>]+)`;
const INVOCATION = new RegExp(String.raw`((?:^|[\s;&|("'\x60/:])cossack(?:@[\w.^~-]+)?(?:\.js)?)((?:${ARGUMENT})+)`, 'gm');

/** Writes the current names into every `cossack` command of a shell script. */
export function currentScript(text) {
  return text.replace(INVOCATION, (_all, program, rest) => {
    const parts = rest.match(new RegExp(ARGUMENT, 'g'));
    const { tokens } = currentNames(parts.map(part => part.trimStart()));
    return program + parts.map((part, index) => {
      const space = part.slice(0, part.length - part.trimStart().length);
      return tokens[index].map((token, position) => (position ? ' ' : space) + token).join('');
    }).join('');
  });
}
