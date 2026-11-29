# 0010. Editor improvements: limits, Client Components and lists (Phase 6)

Date: 2026-11-29
Status: accepted

## Character limits come from the code

- `<Text maxLength={n}>` and the options of `t()`/`editableText()` declare the limit. The CLI reads
  it (a whole number literal, 1 to 10 000; the default text must fit) and `sync` always sends it:
  `null` clears a limit removed from the code. An older CLI does not send the field, and the panel
  then keeps the stored limit.
- The SDK renders `data-stilus-max` (and `data-stilus-multiline`) on the element. The overlay reads
  them to show a live counter ("12 de 160 caracteres", red above the limit), refuse to save above
  it before any request, and accept Shift+Enter only in multiline texts (pasted lines are joined
  with spaces in single-line ones). The API still enforces everything.
- The attributes are public, like the key; they reveal nothing sensitive and cost a few bytes.

## Client Components

- `editableText(key, default, options)` runs on the server (like `t()`) and returns a serializable
  `{ k, value, multiline?, maxLength? }`. `<EditableText text={…} />` (client) renders it with the
  same attributes as `<Text>`, so the overlay edits it like any other text. The CLI reads the key
  from the `editableText()` call, so the client file needs nothing special.
- The overlay still edits the DOM and reloads after saving, so React state of the component is
  reset by the reload, as with server texts.

## Lists

- Inside `.map()` over an `as const` list (a tuple type), `k` may be a template literal built from
  the index (`i`, `i + n`), the item or `item.prop`. The CLI uses the type checker to read every
  item and creates one key per item with its default text. Anything else in the key, or a list
  that is not `as const`, is an error with file and line.
- Docs recommend a stable property (slug) over the index, so reordering keeps edits with items.
