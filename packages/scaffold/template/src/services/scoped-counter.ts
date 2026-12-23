import { CossackService, Server, Service, Shared, State } from '@cossackframework/core';

@Service()
export class ScopedCounterService extends CossackService {
  @State() count = 0;

  @Server()
  increment(): string {
    // The browser sends this value, so do not use it for limits or permissions.
    this.count += 1;
    return 'Counter updated on the server.';
  }

  @Shared()
  formatCount(): string {
    return `Count: ${this.count}`;
  }
}
