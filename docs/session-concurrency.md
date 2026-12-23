# Concurrent sessions and flash state

- Two requests that write different keys of a [session](./session.md) keep both changes. For the same key, the last write wins. If several keys must change together, use a database transaction.
- When two requests rotate the same authentication session, one wins and the old token stops working. Rotate through your auth provider, not through `session().bindUser()`.
- `session().bindUser(userId)` copies the anonymous session in several steps. Two calls at the same time can create two valid sessions, so do not run it concurrently for one visitor.
- Revoking a session does not stop a request that already passed authentication. For a sensitive operation, test the authorization again in the same statement or transaction as the write.
- Flash data is delivered to one request only. On Node this holds within one process, not across processes or restarts. Flash cookies are signed but not encrypted, so do not put secrets in them.
