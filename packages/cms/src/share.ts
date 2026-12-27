export const SHARE_NETWORKS = Object.freeze(['facebook', 'x', 'linkedin', 'whatsapp', 'telegram', 'reddit', 'pinterest', 'bluesky', 'threads', 'email', 'copy'] as const);
export type ShareNetwork = (typeof SHARE_NETWORKS)[number];
export const SHARE_BRAND_URLS: Readonly<Partial<Record<ShareNetwork, string>>> = Object.freeze({
    facebook: 'https://facebook.com', x: 'https://x.com', linkedin: 'https://linkedin.com', whatsapp: 'https://whatsapp.com', telegram: 'https://t.me', reddit: 'https://reddit.com', pinterest: 'https://pinterest.com', bluesky: 'https://bsky.app', threads: 'https://threads.net',
});
export const MAP_EMBED_URL = /^https:\/\/(?:(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?\/maps\/embed\?|maps\.google\.[a-z]{2,3}(?:\.[a-z]{2})?\/maps\?|(?:www\.)?openstreetmap\.org\/export\/embed\.html\?)\S*$/;
