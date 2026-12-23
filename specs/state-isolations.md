# State Isolation

Each component instance owns its state, on the server and in the browser.

## Component IDs

The App and the page have the ID `root`. A child gets `<parent ID>:<position>` in render order: `root:0`, `root:1`, `root:0:0`. The renderer assigns it (`packages/renderer/src/cossack-html.ts`), so a server render and the browser give the same instance the same ID.

## Calls

A call sends `target` (the component ID), `action`, `payload` and the target's public `state`. The server rebuilds the component tree, finds the target, restores its state, runs the method and returns the new state of that component only.

## Serialized state

`SerializedComponentState` (`packages/core/src/shared/component-types.ts`) has `public`, `metadata`, and optionally `services`, `serverResources` and `children` keyed by component ID. `children` is present only for the realtime transports. In the browser a child's state is used once, by the instance that hydrates it, so a later child with the same ID does not inherit it.
