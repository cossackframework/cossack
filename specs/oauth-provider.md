# OAuth 2.1 provider

Status: spec, not built (2026-11-30). Request R12 (3) from RomeDB Cloud.

## Why

A Cossack application can sign its users in with other providers (`createOAuth`), but it
cannot give tokens to other clients for its own users. Two applications need that now:

- RomeDB Cloud's MCP server. A coding agent must act as the user without an API key in a
  file.
- The CMS's MCP server (`POST /api/cms/mcp`). Today it accepts an application password
  only, which the user creates and pastes by hand.

MCP clients find and use an authorization server by the MCP authorization spec (revision
2026-07-28). So the provider follows that spec first, and OAuth 2.1 where the spec is
silent.

## What the MCP spec asks for

Summary of the parts that bind this work (revision 2026-07-28):

- The resource server (the MCP endpoint) serves Protected Resource Metadata (RFC 9728) with
  `authorization_servers`. Its 401 has `WWW-Authenticate: Bearer resource_metadata="…"`,
  and should name the `scope` it needs. Too little scope is a 403 with
  `error="insufficient_scope"`.
- The authorization server serves RFC 8414 metadata, with
  `code_challenge_methods_supported: ["S256"]`. Clients stop without it.
- Clients register by Client ID Metadata Document (CIMD): the `client_id` is an HTTPS URL
  of a JSON document with `client_id`, `client_name` and `redirect_uris`. Dynamic Client
  Registration (RFC 7591) is deprecated in this revision.
- Clients send `resource` (RFC 8707) in the authorization and token requests. The resource
  server accepts only tokens whose audience is itself.
- PKCE with S256, exact redirect URI match, redirect URIs on HTTPS or `localhost`.
- `iss` in the authorization response (RFC 9207), and
  `authorization_response_iss_parameter_supported: true`.
- Refresh tokens rotate for public clients. Access tokens are short.
- The consent screen shows the redirect URI's host, and warns about a client whose redirect
  URIs are all on `localhost`.

## Decisions

- **The protocol is in `@cossackframework/auth`, the storage is not.** A new entry,
  `@cossackframework/auth/oauth-provider`, holds the endpoints, the checks and the token
  rules behind a store interface. RomeDB Cloud has no ORM models (its users live behind a
  service binding), so it gives its own store. The dashboard package gives a store on its
  ORM models, and the CMS gets it through the dashboard package.
- **The authorization code flow with PKCE (S256) only.** No implicit flow, no password
  grant, no client credentials grant, no device flow. `plain` PKCE is refused.
- **Clients come from CIMD, or from the application's own list.** A `client_id` that is an
  HTTPS URL is fetched as a CIMD. The application can also list clients in its
  configuration (first-party apps, `cossack cms`). Dynamic Client Registration is not
  built: the spec deprecates it. If a client that matters supports only DCR, add it then.
- **Every client is public.** CIMD clients have no secret, and a CLI cannot keep one. So
  there is no client authentication at the token endpoint, and every refresh token
  rotates. A listed client may name a secret later. That is not part of this work.
- **Opaque tokens, stored as hashes.** A token is `<prefix>_at_<id>.<secret>` (access) or
  `<prefix>_rt_<id>.<secret>` (refresh), like application passwords: the row holds the
  SHA-256 of the secret, and a check is one read. Not JWTs: revocation must be immediate,
  the application passwords already cost one read per request, and there is no signing
  key to rotate.
- **Lifetimes.** A code lives 60 seconds and works once (a conditional delete, as sign-in
  links do). An access token lives one hour. A refresh token lives 30 days from its last
  use and at most 90 days from the consent. A refresh token that was already used revokes
  its whole family (every token of that grant), because only theft explains the reuse.
- **A token has one audience.** The `resource` parameter is required, and must be one of
  the resources that the application lists (canonical URI: scheme, host, path, no trailing
  slash, no fragment). Another value is `invalid_target`. The access token keeps the
  resource, and `verifyAccessToken` refuses a token for another resource.
- **Scopes are the application's.** It lists them with a description each. The dashboard
  package offers `read` and `write`, with the meaning of the application password
  scopes. A token's scopes never exceed the scopes the user granted.
- **Consent is a page of the application, once per grant.** `/oauth/authorize` checks the
  request, and when no one is signed in it sends the browser to `/auth/login?redirect=…`.
  Then it shows the consent page: the client's name, the host of its redirect URI, the
  resource, and the scopes. A client whose redirect URIs are all on `localhost` gets a
  warning line. Approval saves a grant (user, client, resource, scopes). A later
  authorization with the same or fewer scopes skips the page. More scopes ask again.
- **Signing in for consent is a full sign-in.** The session must have passed the second
  step when the account has one, and General settings that require a second factor apply.
  A token of an account that later needs a second factor stops working, as application
  passwords do today.
- **One issuer per host.** The issuer is the origin of the request's host: `APP_URL`, or a
  tenant's host, or a CMS site's host. A grant and its tokens belong to that tenant, and a
  token is refused on another host.
- **Users see and revoke grants.** Profile gets *Connected apps*: client name, client ID
  host, scopes, last use, and a revoke button that deletes the grant and its tokens.
  A password change, an account removal and *sign out everywhere* revoke every grant, as
  they revoke application passwords now.
- **CIMD fetch rules.** HTTPS only, no redirects, a 5-second limit, at most 5 KB, and JSON
  only. The document's `client_id` must equal the URL exactly, and `redirect_uris` must
  hold the request's `redirect_uri` exactly. The result is cached by `Cache-Control`,
  between 5 minutes and 24 hours. On Node, a host that resolves to a private, loopback or
  link-local address is refused (SSRF). On Workers, `fetch` cannot reach those addresses.
- **Errors go to the client only when the redirect URI is trusted.** An unknown client or
  a redirect URI that does not match gets an error page, never a redirect.

## Shape

```ts
// @cossackframework/auth/oauth-provider
const provider = createOAuthProvider({
    issuer: c => originOf(c),                     // one issuer per host
    store,                                        // OAuthProviderStore
    resources: c => [`${originOf(c)}/api/cms/mcp`],
    scopes: { read: 'Read your content', write: 'Change your content' },
    clients: [{ id: 'cossack-cli', name: 'Cossack CLI', redirectUris: ['http://localhost/callback'] }],
    currentUser: c => …,                          // null when no one is signed in
    signInUrl: (c, back) => `/auth/login?redirect=${encodeURIComponent(back)}`,
    consentUrl: (c, request) => `/oauth/consent?request=${request}`,
});

provider.routes;            // Hono handlers for the paths below
provider.verifyAccessToken(c, { resource, scopes }); // { userId, clientId, scopes } or a refusal
provider.challenge(c, { resource, scopes, error });  // the 401 or 403 answer with its header
provider.approve(c, requestId, scopes);              // the consent page's approve action
```

Paths, on every host:

| Path | What |
| --- | --- |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `GET /.well-known/oauth-protected-resource/<resource path>` | RFC 9728 metadata of each listed resource |
| `GET /oauth/authorize` | checks the request, then sign-in, then consent or the code |
| `POST /oauth/token` | `authorization_code` and `refresh_token` grants |
| `POST /oauth/revoke` | RFC 7009, for a token the client holds |
| `/oauth/consent` | the application's page (served by the dashboard package) |

The store holds four things: grants, codes, tokens, and cached CIMD documents. Every write
that spends something (a code, a refresh token) is conditional, so that two requests cannot
both spend it.

## Steps

1. **The protocol in `@cossackframework/auth`.** `createOAuthProvider`, the store
   interface, a memory store for tests, the metadata documents, CIMD fetching, PKCE, codes,
   tokens, rotation, family revocation, `verifyAccessToken` and `challenge`. Tests run the
   whole flow against the memory store, plus the refusals: wrong verifier, reused code,
   reused refresh token, other resource, other host, redirect URI not in the document,
   private address on Node.
2. **The dashboard package.** An `oauthProvider` key in `DashboardConfig` (off by default:
   resources and scopes). Models `OAuthGrant` and `OAuthToken`, codes in `Session` rows of
   kind `oauth_code`, and a host step with the migration, which raises
   `cossack.hostTemplate`. The consent page, *Connected apps* in Profile, revocation on
   password change, and the guard rules (the consent page needs a full session).
3. **The CMS MCP endpoint.** The CMS lists `/api/cms/mcp` as its resource. Its middleware
   accepts an access token beside an application password, and its 401 names
   `resource_metadata` and `scope`. A `read` token lists and runs the reading tools only,
   as a read-only application password does. `cossack cms login` signs in through the
   browser with PKCE instead of asking for a password.
4. **Docs.** `docs/oauth-provider.md` (configuration, a custom store, the MCP setup) and
   the CMS API page.

RomeDB Cloud can use step 1 alone with its own store and consent page.

## Left out

- Dynamic Client Registration (deprecated by MCP). Confidential clients with secrets.
- OpenID Connect (`id_token`, `userinfo`). The MCP spec does not need it.
- JWT access tokens and token introspection (RFC 7662). One application is both the
  authorization server and the resource server, so the store is enough.
- SAML and wallet sign-in (R12 (4) and (5)): deferred by the user.

## Open questions

- Is a grant per resource right for a CMS network, where one person uses many sites? Each
  site is a host, so each site asks for consent once. That is the safe default.
