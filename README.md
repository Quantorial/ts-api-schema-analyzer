# @quantorial/ts-api-schema-analyzer

Analyze JSON-Schema-shaped definitions—including **OpenAPI** (`components.schemas`), **AsyncAPI**, **TypeBox** (`Type.*`), and **Elysia** (`t.*`)—to find duplicated, overlapping, and reusable schemas. Written in TypeScript, primarily oriented on Bun, zero production dependencies.

It compares every top-level schema pair, walks nested inline definitions, scores structural similarity on a `0..1` scale, and emits ranked refactoring suggestions with ready-to-use TypeBox-flavored code hints.

## Features

- **Framework-agnostic input:** Works on any plain object matching JSON Schema (`Record<string, SchemaLike>`).
- **Canonical fingerprinting:** Ignores annotation keywords (`$id`, `title`, `description`, `examples`, `$comment`, `default`, `deprecated`) and order-insensitive arrays (`anyOf`, `oneOf`, `enum`, `required`), with `WeakMap` caching for performance.
- **7 suggestion kinds:** Detects exact duplicates, optionality differences, strict subsets, shared-field overlaps, similar non-object/object structures, inline duplicates of top-level schemas, and repeated inline sub-schemas.
- **Pretty CLI reporting:** Formats suggestions with ANSI colors, score progress bars, diff summaries, and box-drawn code hints (respects TTY and `NO_COLOR`).

## Installation

```bash
bun add @quantorial/ts-api-schema-analyzer
```

## Quick Start

### OpenAPI / AsyncAPI (`components.schemas`)

Pass your schema dictionary directly to `analyzeSchemas`:

```ts
import {
  analyzeSchemas,
  logSuggestions,
} from "@quantorial/ts-api-schema-analyzer";

// Works directly with parsed OpenAPI or AsyncAPI documents
const schemas = openApiDoc.components.schemas;

const suggestions = analyzeSchemas(schemas);
logSuggestions(suggestions);
```

### TypeBox / Elysia

```ts
import { Type } from "typebox";
import {
  analyzeSchemas,
  logSuggestions,
} from "@quantorial/ts-api-schema-analyzer";

const schemas = {
  Address: Type.Object({
    street: Type.String(),
    city: Type.String(),
    zip: Type.String({ pattern: "^[0-9]{5}$" }),
    country: Type.String(),
  }),
  Order: Type.Object({
    id: Type.String({ format: "uuid" }),
    shipping: Type.Object({
      street: Type.String(),
      city: Type.String(),
      zip: Type.String({ pattern: "^[0-9]{5}$" }),
      country: Type.String(),
    }),
  }),
};

const suggestions = analyzeSchemas(schemas, {
  builder: "Type", // use "t" for Elysia
});

logSuggestions(suggestions);
```

## Suggestion Kinds

| Kind             | Score            | Meaning                                                                              |
| ---------------- | ---------------- | ------------------------------------------------------------------------------------ |
| `identical`      | `1.0`            | Two top-level schemas are structurally identical.                                    |
| `use-existing`   | `1.0`            | An inline sub-schema duplicates an existing top-level schema.                        |
| `extract-nested` | `1.0`            | The same inline sub-schema is repeated in 2+ places with no top-level match.         |
| `optionality`    | `< 1.0`          | Two schemas share the exact same fields and differ only in `required` / optionality. |
| `subset`         | `shared / total` | One schema's fields are a strict subset of another's (`Pick` / `Composite`).         |
| `overlap`        | `≥ threshold`    | Two schemas share at least `minShared` identical fields and can share a base.        |
| `similar`        | `≥ threshold`    | Structurally close arrays, unions, or objects that can't be cleanly derived yet.     |

## API Reference

### `analyzeSchemas(schemas, options?)`

Compares every schema pair and optionally walks nested inline sub-schemas. Returns `Suggestion[]` sorted by `score` (descending) and then `kind` (ascending).

#### `AnalyzeOptions`

| Option             | Type      | Default  | Description                                                                              |
| ------------------ | --------- | -------- | ---------------------------------------------------------------------------------------- |
| `threshold`        | `number`  | `0.5`    | Minimum similarity (`0..1`) for `overlap` and `similar` suggestions.                     |
| `minShared`        | `number`  | `2`      | Minimum number of identical fields for `subset` and `overlap`.                           |
| `includeNested`    | `boolean` | `true`   | Walk nested objects, arrays, `additionalProperties`, and `anyOf`/`oneOf`/`allOf`.        |
| `minNestedProps`   | `number`  | `2`      | Minimum property count for an inline object to be flagged for extraction.                |
| `nestedPrimitives` | `boolean` | `false`  | Also flag repeated constrained primitives/enums (can be noisy).                          |
| `builder`          | `string`  | `"Type"` | Builder identifier used in rendered code hints (`"Type"` for TypeBox, `"t"` for Elysia). |

#### `Suggestion`

```ts
interface Suggestion {
  kind: SuggestionKind;
  score: number; // 0..1
  schemas: string[]; // top-level schema names involved
  paths?: string[]; // e.g. ["Company.location", "Order.shipping"]
  message: string;
  shared?: string[];
  onlyIn?: Record<string, string[]>;
  conflicts?: string[]; // keys present in both with different definitions
  hint: string; // copy-pasteable refactoring suggestion
}
```

### Reporting Utilities

- `formatSuggestions(suggestions, opts?)`: Returns the formatted report string.
- `logSuggestions(suggestions, opts?)`: Logs the formatted report to `console.log`.

#### `ReportOptions`

| Option  | Type      | Default                  | Description                                       |
| ------- | --------- | ------------------------ | ------------------------------------------------- |
| `color` | `boolean` | Auto (TTY & `!NO_COLOR`) | Force ANSI colors on or off.                      |
| `hints` | `boolean` | `true`                   | Include or hide the refactoring code hint blocks. |

### Low-level Helpers

- `fingerprint(schema)`: Returns the cached canonical JSON string for a schema. Equal fingerprints imply structural equality.
- `similarity(a, b)`: Computes recursive structural similarity (`0..1`), handling `$ref`, objects, arrays, `anyOf`, `number`/`integer`, and `enum`/`const`.
- `render(schema, builder = "Type", indent = 0)`: Renders a `SchemaLike` back into TypeBox/Elysia source code (annotations omitted).
