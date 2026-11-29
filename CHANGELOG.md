# Changelog

The three npm packages (`@davimurta/stilus-next`, `@davimurta/stilus`, `@davimurta/stilus-shared`)
share one version number.

## 0.1.1 (2026-11-29)

- CLI: default texts may come from constants whose type is a single string, such as
  `heroContent.title` from an `as const` object, through imports and tsconfig `paths`.

## 0.1.0 (2026-11-28)

First release.

- SDK: `<Text>` and `t()` with ISR and default texts, route handlers (login, logout, save, undo,
  signed revalidation webhook), editor overlay loaded only for editors, `LoginForm`.
- CLI: `stilus init`, `stilus scan`, `stilus sync`.
- Shared: text key format, webhook signature, sync payload schemas.
