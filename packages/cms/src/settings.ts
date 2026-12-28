import { CACHE_HOLDS, type CacheHold } from './cache';
import { field, type FieldDeclaration, type FieldMediaKind } from './fields';
import { DEFAULT_ICON_STYLE, ICON_STYLE_LABELS, ICON_STYLES, type IconStyleName } from './icons';
import { SEO_TEMPLATE_DEFAULTS } from './seo';
import { hasPermission, PERMISSIONS, type Principal } from './permissions';

export type SettingSource = 'roles' | 'pages' | 'categories' | 'timezones' | 'media';
export type SettingControl = 'color' | 'file' | 'icon-style' | 'palette' | 'checklist';

export interface SettingDeclaration extends FieldDeclaration {
    readonly source?: SettingSource;
    readonly control?: SettingControl;
    readonly fileKinds?: readonly FieldMediaKind[];
    readonly choices?: { readonly [value: string]: string };
    readonly section?: string;
}

export interface SettingsSection {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
}

export interface SettingsGroup {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
    readonly fields: { readonly [name: string]: SettingDeclaration };
    /** The default is `cms:settings`. */
    readonly permission?: string;
    readonly parent?: string;
    readonly icon?: string;
    readonly json?: boolean;
    readonly plugin?: string;
    readonly sections?: readonly SettingsSection[];
}

const ROLE_LIST = '(?:[A-Za-z0-9_-]{1,80}(?:,[A-Za-z0-9_-]{1,80}){0,19})?';

export function settingRoles(value: unknown): string[] {
    return typeof value === 'string' ? [...new Set(value.split(',').map(role => role.trim()).filter(Boolean))] : [];
}

export function twoFactorRequired(principal: Principal, settings: { readonly required: unknown; readonly roles: unknown }): boolean {
    if (settings.required !== true || principal.kind !== 'user' || !hasPermission(principal, PERMISSIONS.dashboard)) return false;
    const roles = settingRoles(settings.roles);
    return !roles.length || principal.roles.some(role => roles.includes(role));
}

export const DATE_FORMATS = Object.freeze({ long: 'October 16, 2026', medium: 'Oct 16, 2026', iso: '2026-10-16', us: '10/16/2026', eu: '16/10/2026' });
export const TIME_FORMATS = Object.freeze({ '12h': '3:45 pm', '24h': '15:45' });

export const general: SettingsGroup = {
    id: 'general',
    json: true,
    icon: 'settings',
    label: 'General',
    fields: {
        siteTitle: field.string({ required: true, max: 120, default: 'My Site', label: 'Site title' }),
        tagline: field.string({ max: 200, default: 'Just another Cossack site', label: 'Tagline', description: 'In a few words, explain what this site is about.' }),
        adminEmail: field.string({ max: 254, default: '', pattern: '(?:[^\\s@]+@[^\\s@]+)?', label: 'Administration email address', description: 'Used for administration notices.' }),
        usersCanRegister: field.boolean({ default: false, label: 'Anyone can register' }),
        approveRegistrations: field.boolean({ default: false, label: 'An administrator approves new accounts', description: 'New registrants cannot sign in until a user manager approves them under Users → Registrations.' }),
        verifyEmail: field.boolean({ default: true, label: 'New registrants confirm their email address', description: 'The account is active once the link in the email is opened. Without an email sender, accounts are active at once.' }),
        defaultRole: { ...field.string({ max: 80, default: 'subscriber', label: 'New user default role' }), source: 'roles' },
        timezone: { ...field.string({ max: 64, default: 'UTC', label: 'Timezone' }), source: 'timezones' },
        dateFormat: { ...field.enum(Object.keys(DATE_FORMATS), { default: 'long', label: 'Date format' }), choices: DATE_FORMATS },
        timeFormat: { ...field.enum(Object.keys(TIME_FORMATS), { default: '12h', label: 'Time format' }), choices: TIME_FORMATS },
        weekStartsOn: { ...field.enum(['sunday', 'monday', 'saturday'], { default: 'monday', label: 'Week starts on' }), choices: { sunday: 'Sunday', monday: 'Monday', saturday: 'Saturday' } },
        maintenance: { ...field.enum(['off', 'maintenance', 'soon'], { default: 'off', label: 'Maintenance mode', description: 'Visitors see a holding page with status 503 while people who can use the dashboard see the site. Search engines keep the pages indexed.' }),
            choices: { off: 'Off: the site is public', maintenance: 'Maintenance: back soon', soon: 'Coming soon: not launched yet' } },
        maintenanceMessage: field.text({ max: 2000, default: '', label: 'Holding page message', description: 'Shown under the site title; empty uses a sentence for the mode.' }),
        requireTwoFactor: field.boolean({ default: false, label: 'Require two-step sign-in', description: 'Of everyone who can use the dashboard, or only of the roles chosen below. They add an authenticator app or a passkey before they can continue.' }),
        twoFactorRoles: { ...field.string({ max: 800, default: '', pattern: ROLE_LIST, label: 'Only for these roles', description: 'Leave all unchecked to require it of everyone who can use the dashboard.' }), source: 'roles', control: 'checklist' },
        favicon: { ...field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Site icon', description: 'Shown in browser tabs and bookmarks: an SVG or a square PNG from the library.' }), source: 'media' },
        appIcon: { ...field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'App icon', description: 'For home screens and the web app manifest: a square PNG of at least 512 pixels from the library; it is resized as needed.' }), source: 'media' },
        logo: { ...field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Logo', description: 'The site\'s logo in any shape, shown in the site header, on sign-in pages and in the dashboard. Search results use the square SEO logo.' }), source: 'media' },
    },
};

export const media: SettingsGroup = {
    id: 'media',
    json: true,
    icon: 'gallery',
    label: 'Files',
    fields: {
        maxUploadMb: field.integer({ default: 100, min: 1, max: 1_000_000, label: 'Maximum upload size (MB)', description: 'Uploads go straight to the bucket, so the limit is yours to set.' }),
        maxImageWidth: field.integer({ default: 0, min: 0, max: 10_000, label: 'Largest image width (pixels)', description: 'JPEG, PNG, WebP and AVIF images wider than this are scaled down when uploaded. 0 keeps them as they are.' }),
        imageWidths: field.string({ default: '320, 640, 960, 1280, 1920, 2560', max: 80, pattern: '\\s*\\d{2,4}(\\s*,\\s*\\d{2,4}){0,11}\\s*', label: 'Image widths (pixels)', description: 'Resized copies are made in these widths, and pages offer them to browsers. Up to 12, separated by commas.' }),
        imageQuality: field.integer({ default: 78, min: 30, max: 100, label: 'Image quality', description: 'For JPEG and WebP copies, 30 to 100; AVIF copies use a little less for the same look.' }),
        placeholder: { ...field.enum(['blurred', 'none'], { default: 'blurred', label: 'While images load' }), choices: { blurred: 'Show a blurred preview', none: 'Show nothing' } },
        sizes: field.string({ default: '(min-width: 768px) 768px, 100vw', max: 200, label: 'Image sizes', description: 'How wide content images show, so browsers choose the right copy: the sizes attribute.' }),
        eagerFirstImage: field.boolean({ default: true, label: 'Load the first image of a page at once', description: 'It is often the largest thing on screen; other images load as they come into view.' }),
    },
};

export const DASHBOARD_PALETTES = Object.freeze(['neutral', 'zinc', 'gray', 'slate', 'stone'] as const);
export const DASHBOARD_ACCENTS = Object.freeze(['neutral', 'blue', 'green', 'red'] as const);
export type DashboardPalette = typeof DASHBOARD_PALETTES[number];
export type DashboardAccent = typeof DASHBOARD_ACCENTS[number];

export const interfaceGroup: SettingsGroup = {
    id: 'interface',
    json: true,
    icon: 'monitor',
    label: 'Interface',
    fields: {
        iconStyle: { ...field.enum(ICON_STYLES, { default: DEFAULT_ICON_STYLE, label: 'Icon style', description: 'How icons are drawn on the site and in the dashboard.' }), choices: ICON_STYLE_LABELS, control: 'icon-style' },
        palette: { ...field.enum(DASHBOARD_PALETTES, { default: 'neutral', label: 'Dashboard colors', description: 'The dashboard\'s surfaces and text, in light and dark mode. The site keeps its theme\'s colors.' }),
            choices: { neutral: 'Neutral', zinc: 'Zinc', gray: 'Gray', slate: 'Slate', stone: 'Stone' }, control: 'palette' },
        accent: { ...field.enum(DASHBOARD_ACCENTS, { default: 'neutral', label: 'Dashboard accent', description: 'Buttons, links, the current menu item and charts.' }),
            choices: { neutral: 'Neutral', blue: 'Blue', green: 'Green', red: 'Red' }, control: 'palette' },
    },
};

export const dashboard: SettingsGroup = {
    id: 'dashboard',
    icon: 'panel-right',
    label: 'Dashboard menu',
    permission: 'cms:appearance',
    fields: {
        menu: field.json({ label: 'Menu' }),
    },
};

export const appearance: SettingsGroup = {
    id: 'appearance',
    icon: 'palette',
    label: 'Appearance',
    permission: 'cms:appearance',
    fields: {
        theme: field.string({ max: 64, default: '', pattern: '(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?', label: 'Theme' }),
        presets: field.json({ label: 'Colors' }),
        customCss: field.text({ max: 20_000, default: '', label: 'Additional CSS' }),
    },
};

export const writing: SettingsGroup = {
    id: 'writing',
    json: true,
    icon: 'pen',
    label: 'Writing',
    fields: {
        defaultCategory: { ...field.string({ max: 80, default: '', label: 'Default post category', description: 'Posts saved without a category get this one.' }), source: 'categories' },
        defaultStatus: { ...field.enum(['draft', 'published'], { default: 'draft', label: 'Default status of new posts' }), choices: { draft: 'Draft', published: 'Published' } },
        requireResolvedNotes: field.boolean({ default: false, label: 'Open notes hold publishing', description: 'An entry with open notes cannot be published or scheduled until they are resolved. Off, open notes are a warning in the editor\'s checks.' }),
        notesEmail: field.boolean({ default: true, label: 'Email people a note names', description: 'Someone mentioned in a note, or replied to, gets the note by email with a link to the entry. Sent only when the application can send mail.' }),
    },
};

export const reading: SettingsGroup = {
    id: 'reading',
    json: true,
    icon: 'eye',
    label: 'Reading',
    fields: {
        showOnFront: { ...field.enum(['posts', 'page'], { default: 'posts', label: 'Your homepage displays' }), choices: { posts: 'Your latest posts', page: 'A static page' } },
        pageOnFront: { ...field.string({ max: 80, default: '', label: 'Homepage' }), source: 'pages' },
        pageForPosts: { ...field.string({ max: 80, default: '', label: 'Posts page', description: 'This page lists your latest posts, such as when the homepage is a static page or posts live at the site root.' }), source: 'pages' },
        postsPerPage: field.integer({ default: 10, min: 1, max: 100, label: 'Blog pages show at most' }),
        feedItems: field.integer({ default: 10, min: 1, max: 100, label: 'Syndication feeds show the most recent' }),
        feedContent: { ...field.enum(['excerpt', 'full'], { default: 'excerpt', label: 'For each post in a feed, include' }), choices: { excerpt: 'Excerpt', full: 'Full text' } },
        discourageSearchEngines: field.boolean({ default: false, label: 'Discourage search engines from indexing this site' }),
        notFoundPage: { ...field.string({ max: 80, default: '', label: 'Page for missing addresses', description: 'A published page shown, with status 404, when an address has no page; empty shows the theme\'s own.' }), source: 'pages' },
    },
};

export const discussion: SettingsGroup = {
    id: 'discussion',
    json: true,
    icon: 'chat-round-line',
    label: 'Discussion',
    fields: {
        enabled: field.boolean({ default: true, label: 'Allow discussions', description: 'Off hides comments and their forms everywhere and refuses new ones. Stored comments are kept and can still be moderated.' }),
        defaultOpen: field.boolean({ default: true, label: 'Allow people to submit comments on new entries' }),
        requireNameEmail: field.boolean({ default: true, label: 'Comment authors must fill out their name and email' }),
        requireSignIn: field.boolean({ default: false, label: 'Users must be signed in to comment' }),
        closeAfterDays: field.integer({ default: 0, min: 0, max: 3650, label: 'Close comments on entries older than (days)', description: '0 keeps comments open.' }),
        threadDepth: field.integer({ default: 3, min: 1, max: 5, label: 'Nest replies up to this many levels' }),
        moderation: { ...field.enum(['all', 'first', 'none'], { default: 'first', label: 'Before a comment appears' }),
            choices: { all: 'It must be approved', first: 'Its author must be signed in and have an earlier approved comment', none: 'Nothing: comments appear at once' } },
        maxLinks: field.integer({ default: 2, min: 0, max: 20, label: 'Hold a comment for moderation when it has at least this many links', description: '0 holds none for links.' }),
        blockedWords: field.text({ max: 5000, default: '', label: 'Disallowed words', description: 'One per line. A comment containing one in its content, name, email or URL goes to spam.' }),
        notifyPosted: field.boolean({ default: true, label: 'Email the administration address when anyone posts a comment' }),
        notifyHeld: field.boolean({ default: true, label: 'Email the administration address when a comment is held for moderation' }),
        notifyAuthor: field.boolean({ default: true, label: 'Email entry authors about comments on their entries' }),
    },
};

export const TITLE_SEPARATORS = Object.freeze({ dash: '–', pipe: '|', hyphen: '-', dot: '·', slash: '/', colon: ':' });

export const seo: SettingsGroup = {
    id: 'seo',
    json: true,
    icon: 'graph',
    label: 'SEO',
    fields: {
        titleSeparator: { ...field.enum(Object.keys(TITLE_SEPARATORS), { default: 'dash', label: 'Title separator', description: 'Between an entry\'s title and the site title.' }), choices: TITLE_SEPARATORS },
        homeTitle: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.home, label: 'Home page title', description: 'Variables: %site%, %tagline%, %sep%.' }),
        entryTitle: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.entry, label: 'Entry title', description: 'For entries without their own SEO title. Variables: %title%, %site%, %sep%, %tagline%, %author%, %collection%, %date%. A collection can set its own.' }),
        entryDescription: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.description, label: 'Entry description', description: 'For entries without their own meta description. Variables: %excerpt%, %title%, %site%, %author%, %date%.' }),
        archiveTitle: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.archive, label: 'Archive title', description: 'Collection archives. Variables: %title%, %site%, %sep%, %page%.' }),
        termTitle: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.term, label: 'Term archive title', description: 'Category and tag archives. Variables: %term%, %taxonomy%, %site%, %sep%, %page%.' }),
        authorTitle: field.string({ max: 300, default: SEO_TEMPLATE_DEFAULTS.author, label: 'Author page title', description: 'Variables: %author%, %site%, %sep%, %page%.' }),
        defaultImage: field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Default social image', description: 'Shown when a shared entry has no image: a URL from the media library or another site.' }),
        twitter: field.string({ max: 60, default: '', pattern: '(?:@?[A-Za-z0-9_]{1,50})?', label: 'X (Twitter) account', description: 'The site\'s handle, for cards of shared links.' }),
        representation: { ...field.enum(['organization', 'person'], { default: 'organization', label: 'The site represents', description: 'Who publishes the site, in structured data: an organization or a person.' }), choices: { organization: 'An organization', person: 'A person' } },
        publisherName: field.string({ max: 200, default: '', label: 'Organization or person name', description: 'The site title when empty.' }),
        logo: { ...field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Logo', description: 'A square image of at least 112 pixels from the library; shown next to the site in search results and AI answers.' }), source: 'media' },
        sameAs: field.text({ max: 3000, default: '', label: 'Profiles', description: 'The publisher\'s profiles elsewhere, one URL per line: social accounts, Wikipedia, Wikidata, Crunchbase. They tell engines which entity the site is.' }),
        authorPages: field.boolean({ default: true, label: 'Author pages', description: 'Each author has a page at /author/<name> listing their entries, which their articles link to as the author.' }),
        maxImagePreview: { ...field.enum(['none', 'standard', 'large'], { default: 'large', label: 'Image previews in results', description: 'How large an image engines may show for the site\'s pages. Large is what Discover and AI answers use.' }), choices: { none: 'None', standard: 'Standard', large: 'Large' } },
        llmsTxt: field.boolean({ default: true, label: 'Serve /llms.txt', description: 'A plain-text map of the site for AI assistants: the site, its collections and their latest entries with summaries. No engine has committed to reading it; it costs nothing.' }),
        llmsTxtNotes: field.text({ max: 5000, default: '', label: 'Additional llms.txt sections', description: 'Markdown appended to the generated file: an About section, links to documentation, what to cite.' }),
        markdown: field.boolean({ default: true, label: 'Serve entries as Markdown', description: 'A request with Accept: text/markdown, or ?format=md, gets the entry as Markdown with front matter, the way agents read pages.' }),
        robotsTxt: field.text({ max: 5000, default: '', label: 'Additional robots.txt rules', description: 'Appended to the generated robots.txt.' }),
    },
};

export const crawlers: SettingsGroup = {
    id: 'crawlers',
    json: true,
    icon: 'bolt',
    label: 'Crawlers',
    parent: 'seo',
    description: 'Crawlers by purpose. robots.txt asks; it does not enforce. Fetchers acting for a person (ChatGPT-User, Claude-User, Perplexity-User) ignore it, as browsers do.',
    fields: {
        allowSearch: field.boolean({ default: true, label: 'Search engines', description: 'Googlebot, Bingbot, Applebot, DuckDuckBot, Yandex, Baidu. Their indexes also feed AI Overviews, AI Mode and Copilot.' }),
        allowAiSearch: field.boolean({ default: true, label: 'AI search and answers', description: 'OAI-SearchBot (ChatGPT search), Claude-SearchBot, PerplexityBot. They cite the pages they index.' }),
        allowAiTraining: field.boolean({ default: true, label: 'AI training', description: 'GPTBot, ClaudeBot, Google-Extended, CCBot, Applebot-Extended, Bytespider, meta-externalagent, Amazonbot. Blocking keeps the site out of future models; Google-Extended also stops Gemini grounding.' }),
        contentSignals: field.boolean({ default: false, label: 'Add a Content-Signal line', description: 'States the same preferences in Cloudflare\'s Content-Signal format (search, ai-input, ai-train). Google and Bing ignore it; Cloudflare reads it.' }),
    },
};

export const indexnow: SettingsGroup = {
    id: 'indexnow',
    json: true,
    icon: 'rocket',
    label: 'IndexNow',
    parent: 'seo',
    description: 'Tells Bing, Yandex, Naver and Seznam at once when a page is published, changed or removed, so their results and Copilot answers refresh within minutes. Google does not take part. Needs APP_URL.',
    fields: {
        enabled: field.boolean({ default: false, label: 'Ping IndexNow when entries change' }),
        key: field.string({ max: 128, default: '', pattern: '(?:[A-Za-z0-9-]{8,128})?', label: 'Key', description: 'Made for you when pings are on; served at /indexnow/<key>.txt. Paste your own to keep one you already registered.' }),
    },
};

export const cache: SettingsGroup = {
    id: 'cache',
    json: true,
    icon: 'bolt',
    label: 'Cache',
    description: 'How long a cache, such as Workers Cache or a CDN in front of the site, may hold a page. Changes purge the pages they touch once a purger is set up; Tools → Cache shows purges and purges everything.',
    fields: {
        hold: { ...field.enum(CACHE_HOLDS, { default: 'auto', label: 'Hold pages' }),
            choices: { auto: 'Automatic: five minutes, or a day once a purger is set up', none: 'Do not hold pages', minute: 'A minute', hour: 'An hour', day: 'A day', week: 'A week' } },
    },
};

export const email: SettingsGroup = {
    id: 'email',
    json: true,
    icon: 'letter',
    label: 'Email',
    description: 'Every email the site sends (sign-up and sign-in links, password resets, invitations, comment, note and form notifications, automations, plugin mail) has an HTML part with the site title and logo above and a footer below, and the plain text alongside.',
    fields: {
        accentColor: { ...field.string({ max: 9, default: '#2563eb', label: 'Accent color', description: 'Of the button and the links.' }), control: 'color' },
        logo: { ...field.string({ max: 2000, default: '', pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Logo', description: 'Shown before the site title: a PNG or JPEG, since many email apps do not show SVG. Empty uses the site logo or app icon when it is not an SVG.' }), source: 'media' },
        footer: field.text({ max: 1000, default: '', label: 'Footer text', description: 'Under every message, above the site name and address: a postal address, or why people get these emails.' }),
    },
};

export const analytics: SettingsGroup = {
    id: 'analytics',
    json: true,
    icon: 'chart',
    label: 'Analytics',
    description: 'An outside service counts page views: the site adds its script and stores nothing. People signed in are left out.',
    fields: {
        cloudflareToken: field.string({ max: 80, default: '', pattern: '[A-Za-z0-9]*', label: 'Cloudflare Web Analytics token', description: 'Cloudflare Web Analytics uses no cookies. Leave empty for none.' }),
        googleMeasurementId: field.string({ max: 22, default: '', pattern: '(?:G-[A-Z0-9]{4,20})?', label: 'Google Analytics measurement ID', description: 'Starts with G-. Google Analytics sets cookies, so many regions require a consent banner first. Browsers asking not to be tracked are left out. Leave empty for none.' }),
    },
};

export const languages: SettingsGroup = {
    id: 'languages',
    icon: 'global',
    label: 'Languages',
    fields: {
        default: field.string({ required: true, max: 16, default: 'en', pattern: '[a-z]{2,3}(?:-[a-z0-9]{2,8})?', label: 'Default language' }),
        others: field.string({ max: 300, default: '', pattern: '(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})?(?:,[a-z]{2,3}(?:-[a-z0-9]{2,8})?){0,19})?', label: 'Other languages', description: 'Codes separated by commas, such as fr,de,pt-br.' }),
        urls: { ...field.enum(['hide-default', 'all'], { default: 'hide-default', label: 'Language in URLs' }),
            choices: { 'hide-default': 'Hide the default language\'s code', all: 'Every language has its code' } },
    },
};

export interface SiteSettings {
    'general.siteTitle': string;
    'general.tagline': string;
    'general.adminEmail': string;
    'general.usersCanRegister': boolean;
    'general.verifyEmail': boolean;
    'general.approveRegistrations': boolean;
    'general.defaultRole': string;
    'general.timezone': string;
    'general.dateFormat': keyof typeof DATE_FORMATS;
    'general.timeFormat': keyof typeof TIME_FORMATS;
    'general.weekStartsOn': 'sunday' | 'monday' | 'saturday';
    'general.requireTwoFactor': boolean;
    'general.twoFactorRoles': string;
    'general.maintenance': 'off' | 'maintenance' | 'soon';
    'general.maintenanceMessage': string;
    'general.favicon': string;
    'general.appIcon': string;
    'general.logo': string;
    'media.maxUploadMb': number;
    'media.maxImageWidth': number;
    'media.imageWidths': string;
    'media.imageQuality': number;
    'media.placeholder': 'blurred' | 'none';
    'media.sizes': string;
    'media.eagerFirstImage': boolean;
    'dashboard.menu': { readonly order?: readonly string[]; readonly hidden?: readonly string[]; readonly links?: readonly { id: string; label: string; href: string; icon?: string }[] } | null;
    'appearance.theme': string;
    'interface.iconStyle': IconStyleName;
    'interface.palette': DashboardPalette;
    'interface.accent': DashboardAccent;
    'appearance.presets': { readonly [theme: string]: { readonly colors?: { readonly [slug: string]: string }; readonly custom?: readonly { slug: string; name: string; value: string }[]; readonly gradients?: { readonly [slug: string]: string }; readonly customGradients?: readonly { slug: string; name: string; value: string }[] } } | null;
    'appearance.customCss': string;
    'writing.defaultCategory': string;
    'writing.defaultStatus': 'draft' | 'published';
    'writing.requireResolvedNotes': boolean;
    'writing.notesEmail': boolean;
    'reading.showOnFront': 'posts' | 'page';
    'reading.pageOnFront': string;
    'reading.pageForPosts': string;
    'reading.postsPerPage': number;
    'reading.feedItems': number;
    'reading.feedContent': 'excerpt' | 'full';
    'reading.discourageSearchEngines': boolean;
    'reading.notFoundPage': string;
    'email.accentColor': string;
    'email.logo': string;
    'email.footer': string;
    'analytics.cloudflareToken': string;
    'analytics.googleMeasurementId': string;
    'discussion.enabled': boolean;
    'discussion.defaultOpen': boolean;
    'discussion.requireNameEmail': boolean;
    'discussion.requireSignIn': boolean;
    'discussion.closeAfterDays': number;
    'discussion.threadDepth': number;
    'discussion.moderation': 'all' | 'first' | 'none';
    'discussion.maxLinks': number;
    'discussion.blockedWords': string;
    'discussion.notifyPosted': boolean;
    'discussion.notifyHeld': boolean;
    'discussion.notifyAuthor': boolean;
    'seo.titleSeparator': keyof typeof TITLE_SEPARATORS;
    'seo.homeTitle': string;
    'seo.entryTitle': string;
    'seo.entryDescription': string;
    'seo.archiveTitle': string;
    'seo.termTitle': string;
    'seo.authorTitle': string;
    'seo.defaultImage': string;
    'seo.twitter': string;
    'seo.representation': 'organization' | 'person';
    'seo.publisherName': string;
    'seo.logo': string;
    'seo.sameAs': string;
    'seo.authorPages': boolean;
    'seo.maxImagePreview': 'none' | 'standard' | 'large';
    'seo.llmsTxt': boolean;
    'seo.llmsTxtNotes': string;
    'seo.markdown': boolean;
    'seo.robotsTxt': string;
    'crawlers.allowSearch': boolean;
    'crawlers.allowAiSearch': boolean;
    'crawlers.allowAiTraining': boolean;
    'crawlers.contentSignals': boolean;
    'indexnow.enabled': boolean;
    'indexnow.key': string;
    'cache.hold': CacheHold;
    'languages.default': string;
    'languages.others': string;
    'languages.urls': 'hide-default' | 'all';
    readonly [key: string]: unknown;
}

const DATE_PARTS = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
const DATE_STYLES = { medium: { dateStyle: 'medium' }, long: { dateStyle: 'long' } } as const;
const CLOCKS = { '12h': { hour: 'numeric', minute: '2-digit', hour12: true }, '24h': { hour: 'numeric', minute: '2-digit', hour12: false } } as const;
const formatters = new Map<string, Intl.DateTimeFormat>();

/** A formatter takes far longer to create than to use. Throws for an unknown time zone. */
function dateFormatter(name: string, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const key = `${name} ${timeZone}`;
    let formatter = formatters.get(key);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', { timeZone, ...options });
        if (formatters.size >= 200) formatters.clear();
        formatters.set(key, formatter);
    }
    return formatter;
}

export function formatSiteDate(value: number, settings: Pick<SiteSettings, 'general.timezone' | 'general.dateFormat'>, options: { time?: false | keyof typeof TIME_FORMATS } = {}): string {
    const timeZone = validTimeZone(settings['general.timezone']) ? settings['general.timezone'] : 'UTC';
    const date = new Date(value), format = settings['general.dateFormat'];
    let text: string;
    if (format === 'iso' || format === 'us' || format === 'eu') {
        const { year, month, day } = Object.fromEntries(dateFormatter('parts', timeZone, DATE_PARTS).formatToParts(date).map(part => [part.type, part.value]));
        text = format === 'iso' ? `${year}-${month}-${day}` : format === 'us' ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
    } else {
        const style = format === 'medium' ? 'medium' : 'long';
        text = dateFormatter(style, timeZone, DATE_STYLES[style]).format(date);
    }
    if (!options.time) return text;
    const clock = options.time === '12h' ? '12h' : '24h';
    const time = dateFormatter(clock, timeZone, CLOCKS[clock]).format(date);
    return `${text} ${clock === '12h' ? time.toLowerCase() : time}`;
}

export function validTimeZone(zone: string): boolean {
    try { dateFormatter('parts', zone, DATE_PARTS); return true; } catch { return false; }
}
