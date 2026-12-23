import { Page } from '@cossackframework/core';
import SitePath, { resolveSitePath } from './[...path]/index';

@Page({ transport: 'http', middlewares: [resolveSitePath] })
export default class HomePage extends SitePath {}
