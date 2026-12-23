export function defaultLangCatalog() {
  return {
    welcome: 'Welcome to :name',
    goodbye: 'Goodbye, :Name',
    apples: 'You have :count apple|You have :count apples',
    'I love programming.': 'I love programming.',
  };
}

export function langJsonTemplate(entries) {
  return JSON.stringify(entries, null, 2) + '\n';
}

