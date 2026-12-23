import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const requireFromCli = createRequire(import.meta.url);
const BLOCKS = new Set(['AuthForm', 'CommandPalette', 'DashboardStat', 'SettingsPanel']);

function uiPackageDirectory() {
  for (const resolver of [createRequire(path.join(process.cwd(), 'package.json')), requireFromCli]) {
    try {
      return path.resolve(path.dirname(resolver.resolve('@cossackframework/ui/theme/base.css')), '../..');
    } catch {
    }
  }
  return undefined;
}

function rewriteImports(source, helpers) {
  const helper = (_import, name) => { helpers.add(name); return `from "./internal/${name}"`; };
  return source
    .replace(/from ["'](?:\.\.\/)+native-attributes(?:\.js)?["']/g, 'from "@cossackframework/ui"')
    .replace(/from ["'](?:\.\.\/)+icons\/Icon(?:\.js)?["']/g, 'from "@cossackframework/ui"')
    .replace(/from ["'](?:\.\.\/\.\.\/components\/|\.\/)[A-Z]\w*(?:\.js)?["']/g, 'from "@cossackframework/ui"')
    .replace(/from ["'](?:\.\.\/)+internal\/([\w-]+)(?:\.js)?["']/g, helper);
}

function rewriteHelperImports(source, helpers) {
  return rewriteImports(source, helpers)
    .replace(/from ["']\.\/([a-z][\w-]*)(?:\.js)?["']/g, (_import, name) => { helpers.add(name); return `from "./${name}"`; });
}

function ejectFromPackage(className) {
  const directory = uiPackageDirectory();
  if (!directory) {
    return {
      source: `// Run \`pnpm install\` then re-run \`cossack add ui ${className.toLowerCase()}\`
// to eject the full source from @cossackframework/ui.
export {};\n`,
      helpers: [],
    };
  }
  const file = BLOCKS.has(className)
    ? path.join(directory, 'src/blocks', className, 'index.ts')
    : path.join(directory, 'src/components', `${className === 'Toaster' ? 'Toast' : className}.ts`);
  const needed = new Set();
  const source = rewriteImports(fs.readFileSync(file, 'utf8'), needed);
  const helpers = [];
  // The Set iterator also visits names that are added during the loop.
  for (const name of needed) {
    const content = fs.readFileSync(path.join(directory, 'src/internal', `${name}.ts`), 'utf8');
    helpers.push({ path: `internal/${name}.ts`, content: rewriteHelperImports(content, needed) });
  }
  return { source, helpers };
}

const fromPackage = (className) => ({
  className,
  template: () => ejectFromPackage(className).source,
  helpers: () => ejectFromPackage(className).helpers,
});

export const UI_COMPONENTS = {
  'settings-panel': fromPackage('SettingsPanel'),
  'dashboard-stat': fromPackage('DashboardStat'),
  'command-palette': fromPackage('CommandPalette'),
  'auth-form': fromPackage('AuthForm'),
  button: fromPackage('Button'),
  input: fromPackage('Input'),
  card: fromPackage('Card'),
  badge: fromPackage('Badge'),
  label: fromPackage('Label'),
  alert: fromPackage('Alert'),
  modal: fromPackage('Modal'),
  accordion: fromPackage('Accordion'),
  textarea: fromPackage('Textarea'),
  checkbox: fromPackage('Checkbox'),
  switch: fromPackage('Switch'),
  spinner: fromPackage('Spinner'),
  avatar: fromPackage('Avatar'),
  'avatar-group': fromPackage('AvatarGroup'),
  separator: fromPackage('Separator'),
  skeleton: fromPackage('Skeleton'),
  progress: fromPackage('Progress'),
  tabs: fromPackage('Tabs'),
  tooltip: fromPackage('Tooltip'),
  popover: fromPackage('Popover'),
  'radio-group': fromPackage('RadioGroup'),
  slider: fromPackage('Slider'),
  table: fromPackage('Table'),
  toaster: fromPackage('Toaster'),
  'dropdown-menu': fromPackage('DropdownMenu'),
  sheet: fromPackage('Sheet'),
  collapsible: fromPackage('Collapsible'),
  toggle: fromPackage('Toggle'),
  'toggle-group': fromPackage('ToggleGroup'),
  breadcrumb: fromPackage('Breadcrumb'),
  pagination: fromPackage('Pagination'),
  'aspect-ratio': fromPackage('AspectRatio'),
  field: fromPackage('Field'),
  form: fromPackage('Form'),
  empty: fromPackage('Empty'),
  kbd: fromPackage('Kbd'),
  'button-group': fromPackage('ButtonGroup'),
  'alert-dialog': fromPackage('AlertDialog'),
  'hover-card': fromPackage('HoverCard'),
  'scroll-area': fromPackage('ScrollArea'),
  resizable: fromPackage('Resizable'),
  carousel: fromPackage('Carousel'),
  'navigation-menu': fromPackage('NavigationMenu'),
  menubar: fromPackage('Menubar'),
  command: fromPackage('Command'),
  combobox: fromPackage('Combobox'),
  calendar: fromPackage('Calendar'),
  'date-picker': fromPackage('DatePicker'),
  'context-menu': fromPackage('ContextMenu'),
  'input-otp': fromPackage('InputOTP'),
  typography: fromPackage('Typography'),
  drawer: fromPackage('Drawer'),
  sidebar: fromPackage('Sidebar'),
  'native-select': fromPackage('NativeSelect'),
  'input-group': fromPackage('InputGroup'),
  item: fromPackage('Item'),
  bubble: fromPackage('Bubble'),
  message: fromPackage('Message'),
  'message-scroller': fromPackage('MessageScroller'),
  marker: fromPackage('Marker'),
  attachment: fromPackage('Attachment'),
  'password-input': fromPackage('PasswordInput'),
  'multi-select': fromPackage('MultiSelect'),
};
