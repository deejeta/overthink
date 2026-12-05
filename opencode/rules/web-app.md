# Pack: web app (React / Vue / Svelte / Solid SPAs and full-stack frameworks)

## Match the installed versions

- Read `package.json` before writing framework code. APIs differ by version:
  React 18 vs 19, Vue 3 Composition API, Svelte 5 runes vs Svelte 4 stores,
  React Router 6 vs 7, Next pages/ vs app/ router. Use the version installed;
  never mix styles from two versions.
- If the project uses TypeScript, run its typecheck (`npm run typecheck` or
  `npx tsc --noEmit`). Never silence errors with `any`, `as any` or `@ts-ignore`.

## State and effects

- Never mutate state in place (`push`, `splice`, `sort`, assigning into a state
  object). Create a new array or object.
- Don't store what you can compute from props or state; compute it.
- React: hooks only at the top level of a component. Effect dependency arrays
  list everything the effect reads. Effects that subscribe, start timers or
  fetch return a cleanup. StrictMode runs effects twice in development on
  purpose; fix the effect, never remove StrictMode.
- Vue: don't destructure `reactive()` objects or props (use `toRefs`); `ref`s
  need `.value` in script.
- List keys are stable ids, not array indexes, when items can move.

## Data and UI states

- Every request has loading, error and empty states in the UI. No unhandled
  promise rejections. Cancel or ignore stale responses (`AbortController`) so a
  slow old request can't overwrite a newer one.
- API base URLs come from config or env, not hard-coded hosts.
- Forms: validate, show the error next to the field, disable submit while
  pending, and handle a failed submit.
- Client-side routes must survive a page refresh in production (SPA fallback);
  say if you couldn't check that.

## Security

- Never render user content with `dangerouslySetInnerHTML`, `v-html` or
  `{@html}` unless it is sanitised.
- Everything in the client bundle is public. No secrets or private API keys in
  frontend code or `VITE_*` variables.

## Tests

- Use the project's runner (Vitest/Jest) and query by role, label or text
  (Testing Library), not by CSS class. Test behaviour a user sees.

## Lessons from reviews (append one line per real mistake: date, what, rule)
