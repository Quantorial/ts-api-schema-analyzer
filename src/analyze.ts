/**
 * schema-reuse — find similar / duplicated schemas so you can share them.
 *
 * Works on anything that is JSON-Schema-shaped: TypeBox (`Type.*`), Elysia's `t.*`
 * (which is TypeBox), or plain OpenAPI `components.schemas`.
 */

/** JSON-Schema-shaped object; `any` is required for TypeBox `TObject` interface assignability. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SchemaLike = any;

type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asSchema(v: unknown): SchemaLike {
  return isRecord(v) ? v : {};
}

function asSchemaArray(v: unknown): SchemaLike[] | undefined {
  return Array.isArray(v) ? v.map(asSchema) : undefined;
}

export type SuggestionKind =
  | "identical" // two top-level schemas are structurally the same
  | "optionality" // same shape, differ only in required/optional -> Partial / Required
  | "subset" // A's fields are a strict subset of B's -> Pick / Composite
  | "overlap" // share several fields -> extract a common base
  | "similar" // structurally close, but not cleanly derivable
  | "use-existing" // an inline definition duplicates a top-level schema
  | "extract-nested"; // the same inline definition is repeated in several places

export interface Suggestion {
  kind: SuggestionKind;
  /** 0..1 — 1 means structurally identical */
  score: number;
  /** top-level schema names involved */
  schemas: string[];
  /** for nested suggestions: where the duplicates live, e.g. "User.address" */
  paths?: string[];
  message: string;
  shared?: string[];
  /** keys that exist only in one of the schemas (pair suggestions) */
  onlyIn?: Record<string, string[]>;
  /** keys present in both with different definitions */
  conflicts?: string[];
  /** copy-pasteable refactoring hint (TypeBox-flavoured code) */
  hint: string;
}

export interface AnalyzeOptions {
  /** minimum similarity (0..1) for 'overlap' / 'similar'. Default 0.5 */
  threshold?: number;
  /** minimum number of identical fields for 'subset' / 'overlap'. Default 2 */
  minShared?: number;
  /** also look for repeated inline sub-schemas. Default true */
  includeNested?: boolean;
  /** minimum property count for an inline object to be worth extracting. Default 2 */
  minNestedProps?: number;
  /** also flag repeated constrained primitives (e.g. String({format:'email'})). Default false — noisy */
  nestedPrimitives?: boolean;
  /** builder identifier used in hints: 'Type' for TypeBox, 't' for Elysia. Default 'Type' */
  builder?: string;
}

const DEFAULTS: Required<AnalyzeOptions> = {
  threshold: 0.5,
  minShared: 2,
  includeNested: true,
  minNestedProps: 2,
  nestedPrimitives: false,
  builder: "Type",
};

// ───────────────────────────── normalisation ─────────────────────────────

/** Keywords that don't change validation behaviour — ignored when comparing. */
const ANNOTATIONS = new Set([
  "$id",
  "title",
  "description",
  "examples",
  "$comment",
  "default",
  "deprecated",
]);
/** Keywords whose array order is irrelevant. */
const UNORDERED = new Set(["anyOf", "oneOf", "enum"]);

function canon(s: unknown): JsonValue {
  if (Array.isArray(s)) return s.map(canon);
  if (!isRecord(s)) {
    if (
      typeof s === "string" ||
      typeof s === "number" ||
      typeof s === "boolean" ||
      s === null
    ) {
      return s;
    }
    return null;
  }
  const out: { [key: string]: JsonValue } = {};
  for (const k of Object.keys(s).sort()) {
    if (ANNOTATIONS.has(k)) continue;
    const v = s[k];
    if (k === "properties" && isRecord(v)) {
      // keys here are field names, not keywords — don't filter them
      out[k] = Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((p) => [p, canon(v[p])]),
      );
    } else if (k === "required" && Array.isArray(v)) {
      out[k] = v.filter((x): x is string => typeof x === "string").sort();
    } else if (UNORDERED.has(k) && Array.isArray(v)) {
      out[k] = v
        .map(canon)
        .sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    } else {
      out[k] = canon(v);
    }
  }
  return out;
}

const fpCache = new WeakMap<object, string>();

/** Canonical string for a schema: equal fingerprints ⇒ structurally identical. */
export function fingerprint(s: SchemaLike): string {
  let f = fpCache.get(s);
  if (f === undefined) {
    f = JSON.stringify(canon(s));
    fpCache.set(s, f);
  }
  return f;
}

const props = (s: SchemaLike): Record<string, SchemaLike> =>
  isRecord(s.properties)
    ? Object.fromEntries(
        Object.entries(s.properties).map(([k, v]) => [k, asSchema(v)]),
      )
    : {};
const isReq = (s: SchemaLike, k: string) =>
  Array.isArray(s.required) && s.required.includes(k);
const isObj = (s: SchemaLike) => s.type === "object" && isRecord(s.properties);
const isNum = (s: SchemaLike) => s.type === "number" || s.type === "integer";
const structured = (s: SchemaLike) =>
  s.type === "array" || Array.isArray(s.anyOf);

// ───────────────────────────── similarity ─────────────────────────────

const lits = (s: SchemaLike): string[] | undefined =>
  s.const !== undefined
    ? [JSON.stringify(s.const)]
    : Array.isArray(s.enum)
      ? s.enum.map((v: unknown) => JSON.stringify(v))
      : undefined;

/** Structural similarity 0..1, recursing into properties / items / unions. */
export function similarity(a: SchemaLike, b: SchemaLike): number {
  if (fingerprint(a) === fingerprint(b)) return 1;

  const aAnyOf = asSchemaArray(a.anyOf);
  const bAnyOf = asSchemaArray(b.anyOf);
  if (aAnyOf || bAnyOf) {
    const A: SchemaLike[] = aAnyOf ?? [a];
    const B: SchemaLike[] = bAnyOf ?? [b];
    if (!A.length || !B.length) return 0;
    const best = (xs: SchemaLike[], ys: SchemaLike[]) =>
      xs.reduce((t, x) => t + Math.max(...ys.map((y) => similarity(x, y))), 0) /
      xs.length;
    return (best(A, B) + best(B, A)) / 2;
  }

  if (a.$ref || b.$ref) return a.$ref === b.$ref ? 1 : 0;
  if (a.type !== b.type) return isNum(a) && isNum(b) ? 0.5 : 0;

  switch (a.type) {
    case "object": {
      const pa = props(a);
      const pb = props(b);
      const keys = new Set([...Object.keys(pa), ...Object.keys(pb)]);
      if (!keys.size) return 0.8;
      let total = 0;
      for (const k of keys) {
        if (!(k in pa) || !(k in pb)) continue;
        let s = similarity(pa[k]!, pb[k]!);
        if (isReq(a, k) !== isReq(b, k)) s *= 0.8;
        total += s;
      }
      return total / keys.size;
    }
    case "array": {
      if (
        !isRecord(a.items) ||
        !isRecord(b.items) ||
        Array.isArray(a.items) ||
        Array.isArray(b.items)
      )
        return 0.5;
      return similarity(a.items, b.items) * 0.95;
    }
    default: {
      const va = lits(a);
      const vb = lits(b);
      if (va && vb) {
        const inter = va.filter((v) => vb.includes(v)).length;
        const union = new Set([...va, ...vb]).size;
        return 0.3 + 0.7 * (inter / union);
      }
      if (va || vb) return 0.3;
      return 0.8; // same primitive type, different constraints
    }
  }
}

// ───────────────────────────── code rendering (for hints) ─────────────────────────────

const key = (k: string) =>
  /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k);
const PRIMS: Record<string, string> = {
  string: "String",
  number: "Number",
  integer: "Integer",
  boolean: "Boolean",
  null: "Null",
};

function optStr(r: Record<string, unknown>): string {
  const e = Object.entries(r);
  return e.length
    ? `{ ${e.map(([k, v]) => `${key(k)}: ${JSON.stringify(v)}`).join(", ")} }`
    : "";
}

/** Render a schema back into TypeBox source (annotations omitted). */
export function render(s: SchemaLike, b = "Type", ind = 0): string {
  const {
    type,
    properties,
    required,
    items,
    anyOf,
    oneOf,
    allOf,
    enum: en,
    const: c,
    $ref,
    ...rest0
  } = s;
  const rest = Object.fromEntries(
    Object.entries(rest0).filter(([k]) => !ANNOTATIONS.has(k)),
  );
  const o = optStr(rest);

  if (typeof $ref === "string") return `${b}.Ref('${$ref}')`;
  if (c !== undefined) return `${b}.Literal(${JSON.stringify(c)})`;

  const union = asSchemaArray(anyOf) ?? asSchemaArray(oneOf);
  if (union)
    return `${b}.Union([${union.map((m) => render(m, b, ind)).join(", ")}])`;

  const inter = asSchemaArray(allOf);
  if (inter)
    return `${b}.Intersect([${inter.map((m) => render(m, b, ind)).join(", ")}])`;

  if (Array.isArray(en))
    return `${b}.Union([${en.map((v: unknown) => `${b}.Literal(${JSON.stringify(v)})`).join(", ")}])`;

  if (type === "object") {
    const pad = "  ".repeat(ind);
    const propMap = isRecord(properties) ? properties : {};
    const reqSet = new Set(
      Array.isArray(required)
        ? required.filter((x): x is string => typeof x === "string")
        : [],
    );
    const ps = Object.keys(propMap).map((n) => {
      const r = render(asSchema(propMap[n]), b, ind + 1);
      return `${key(n)}: ${reqSet.has(n) ? r : `${b}.Optional(${r})`}`;
    });
    const tail = o ? `, ${o}` : "";
    return ps.length > 2
      ? `${b}.Object({\n${ps.map((p) => `${pad}  ${p}`).join(",\n")}\n${pad}}${tail})`
      : `${b}.Object({ ${ps.join(", ")} }${tail})`;
  }
  if (type === "array") {
    const itemSchema = isRecord(items) ? items : undefined;
    return `${b}.Array(${itemSchema ? render(itemSchema, b, ind) : `${b}.Any()`}${o ? `, ${o}` : ""})`;
  }
  if (typeof type === "string" && PRIMS[type])
    return `${b}.${PRIMS[type]}(${o})`;
  return `${b}.Any()`;
}

/** Object schema containing only `keys` of `s`. */
function sub(s: SchemaLike, keys: string[]): SchemaLike {
  const p = props(s);
  return {
    type: "object",
    properties: Object.fromEntries(keys.map((k) => [k, p[k]])),
    required: keys.filter((k) => isReq(s, k)),
  };
}

const pascal = (s: string) =>
  s
    .replace(/\[\]|\{\}|\|\d+/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("") || "Shared";

const quoted = (ks: string[]) => ks.map((k) => `'${k}'`).join(", ");

// ───────────────────────────── pairwise analysis ─────────────────────────────

interface PropRelation {
  same: string[]; // identical definition and requiredness
  reqDiff: string[]; // identical definition, differ in required/optional
  changed: string[]; // present in both, different definitions
  onlyA: string[];
  onlyB: string[];
}

function compareProps(a: SchemaLike, b: SchemaLike): PropRelation {
  const pa = props(a);
  const pb = props(b);
  const r: PropRelation = {
    same: [],
    reqDiff: [],
    changed: [],
    onlyA: [],
    onlyB: [],
  };
  for (const k of Object.keys(pa)) {
    if (!Object.hasOwn(pb, k)) r.onlyA.push(k);
    else if (fingerprint(pa[k]!) !== fingerprint(pb[k]!)) r.changed.push(k);
    else if (isReq(a, k) !== isReq(b, k)) r.reqDiff.push(k);
    else r.same.push(k);
  }
  for (const k of Object.keys(pb)) if (!Object.hasOwn(pa, k)) r.onlyB.push(k);
  return r;
}

function comparePair(
  an: string,
  a: SchemaLike,
  bn: string,
  b: SchemaLike,
  o: Required<AnalyzeOptions>,
): Suggestion | null {
  const B = o.builder;

  if (fingerprint(a) === fingerprint(b)) {
    return {
      kind: "identical",
      score: 1,
      schemas: [an, bn],
      message: `${an} and ${bn} are structurally identical`,
      hint: `// keep one definition and alias the other\nconst ${bn} = ${an}`,
    };
  }

  const score = similarity(a, b);

  if (!isObj(a) || !isObj(b)) {
    if (structured(a) && structured(b) && score >= o.threshold) {
      return {
        kind: "similar",
        score,
        schemas: [an, bn],
        message: `${an} and ${bn} have a similar structure`,
        hint: `// consider one parametrised factory or a shared item schema\nconst make = (/* differences */) => ...`,
      };
    }
    return null;
  }

  const rel = compareProps(a, b);
  const details = {
    shared: [...rel.same, ...rel.reqDiff],
    onlyIn: Object.fromEntries(
      Object.entries({ [an]: rel.onlyA, [bn]: rel.onlyB }).filter(
        ([, v]) => v.length,
      ),
    ),
    conflicts: rel.changed.length ? rel.changed : undefined,
  };

  // same fields, differ only in required/optional
  if (
    !rel.onlyA.length &&
    !rel.onlyB.length &&
    !rel.changed.length &&
    rel.reqDiff.length
  ) {
    const allOpt = (s: SchemaLike) =>
      Object.keys(props(s)).every((k) => !isReq(s, k));
    const allReq = (s: SchemaLike) =>
      Object.keys(props(s)).every((k) => isReq(s, k));
    let hint = `// same fields, requiredness differs on: ${rel.reqDiff.join(", ")}\n// derive one from the other with ${B}.Partial / ${B}.Required`;
    if (allOpt(a) && allReq(b)) hint = `const ${an} = ${B}.Partial(${bn})`;
    else if (allOpt(b) && allReq(a)) hint = `const ${bn} = ${B}.Partial(${an})`;
    return {
      kind: "optionality",
      score,
      schemas: [an, bn],
      message: `${an} and ${bn} have the same fields and differ only in which are optional`,
      ...details,
      hint,
    };
  }

  // one is a strict subset of the other
  if (
    !rel.changed.length &&
    !rel.reqDiff.length &&
    rel.same.length >= o.minShared &&
    (rel.onlyA.length === 0) !== (rel.onlyB.length === 0)
  ) {
    const aSmall = rel.onlyA.length === 0;
    const [small, big, bigSchema, extras] = aSmall
      ? [an, bn, b, rel.onlyB]
      : [bn, an, a, rel.onlyA];
    return {
      kind: "subset",
      score: rel.same.length / (rel.same.length + extras.length),
      schemas: [small, big],
      message: `${small} is a strict subset of ${big} (${rel.same.length} shared fields, ${extras.length} extra in ${big})`,
      ...details,
      hint:
        `const ${small} = ${B}.Pick(${big}, [${quoted(rel.same)}])\n` +
        `// or build the larger one on top of the smaller:\n` +
        `const ${big} = ${B}.Composite([${small}, ${render(sub(bigSchema, extras), B)}])`,
    };
  }

  // enough shared fields to extract a base
  if (score >= o.threshold && rel.same.length >= o.minShared) {
    const base = `${an}${bn}Base`;
    const extraA = [...rel.onlyA, ...rel.changed];
    const extraB = [...rel.onlyB, ...rel.changed];
    const part = (s: SchemaLike, ks: string[]) =>
      ks.length ? `${B}.Composite([${base}, ${render(sub(s, ks), B)}])` : base;
    return {
      kind: "overlap",
      score,
      schemas: [an, bn],
      message: `${an} and ${bn} share ${rel.same.length} identical fields`,
      ...details,
      hint:
        `const ${base} = ${render(sub(a, rel.same), B)}\n` +
        `const ${an} = ${part(a, extraA)}\n` +
        `const ${bn} = ${part(b, extraB)}` +
        (rel.changed.length
          ? `\n// ⚠ ${rel.changed.join(", ")} differ between the two — kept separate`
          : ""),
    };
  }

  if (score >= o.threshold) {
    return {
      kind: "similar",
      score,
      schemas: [an, bn],
      message: `${an} and ${bn} look alike but can't be cleanly derived from each other`,
      ...details,
      hint: `// compare the conflicting fields — aligning them may unlock sharing`,
    };
  }
  return null;
}

// ───────────────────────────── nested duplicates ─────────────────────────────

type Occurrence = { owner: string; path: string };

function walk(
  s: SchemaLike,
  owner: string,
  path: string,
  isRoot: boolean,
  visit: (s: SchemaLike, path: string) => void,
): void {
  if (!isRecord(s)) return;
  if (!isRoot) visit(s, path);
  for (const [k, v] of Object.entries(props(s)))
    walk(v, owner, `${path}.${k}`, false, visit);
  if (isRecord(s.items)) walk(s.items, owner, `${path}[]`, false, visit);
  if (isRecord(s.additionalProperties))
    walk(s.additionalProperties, owner, `${path}{}`, false, visit);
  for (const kw of ["anyOf", "oneOf", "allOf"]) {
    const arr = asSchemaArray(s[kw]);
    if (arr)
      arr.forEach((m, i) => walk(m, owner, `${path}|${i}`, false, visit));
  }
}

function isReusable(s: SchemaLike, o: Required<AnalyzeOptions>): boolean {
  if (s.$ref) return false;
  if (isObj(s)) return Object.keys(props(s)).length >= o.minNestedProps;
  if (!o.nestedPrimitives) return false;
  if (Array.isArray(s.enum)) return true;
  const anyOf = asSchemaArray(s.anyOf);
  if (anyOf && anyOf.length > 1 && anyOf.every((m) => m.const !== undefined))
    return true;
  if (s.type === "string" || isNum(s)) {
    const c = canon(s);
    return isRecord(c) && Object.keys(c).some((k) => k !== "type");
  }
  return false;
}

const depth = (p: string) => p.split(/[.[{|]/).length;
const isDescendant = (p: Occurrence, anc: Occurrence) =>
  p.owner === anc.owner &&
  p.path.length > anc.path.length &&
  p.path.startsWith(anc.path) &&
  /[.[{|]/.test(p.path[anc.path.length]!);

function describe(s: SchemaLike): string {
  if (isObj(s)) {
    const ks = Object.keys(props(s));
    return `{ ${ks.slice(0, 4).join(", ")}${ks.length > 4 ? ", …" : ""} }`;
  }
  return JSON.stringify(canon(s));
}

function findNested(
  schemas: Record<string, SchemaLike>,
  o: Required<AnalyzeOptions>,
): Suggestion[] {
  const B = o.builder;
  const groups = new Map<string, { schema: SchemaLike; occ: Occurrence[] }>();
  for (const [owner, root] of Object.entries(schemas)) {
    walk(root, owner, owner, true, (s, path) => {
      if (!isReusable(s, o)) return;
      const fp = fingerprint(s);
      const g = groups.get(fp) ?? { schema: s, occ: [] };
      g.occ.push({ owner, path });
      groups.set(fp, g);
    });
  }

  const roots = new Map<string, string>();
  for (const [n, s] of Object.entries(schemas))
    if (!roots.has(fingerprint(s))) roots.set(fingerprint(s), n);

  const candidates = [...groups.entries()]
    .map(([fp, g]) => ({ ...g, root: roots.get(fp) }))
    .filter((g) => g.root !== undefined || g.occ.length >= 2)
    .sort(
      (x, y) =>
        Math.min(...x.occ.map((p) => depth(p.path))) -
        Math.min(...y.occ.map((p) => depth(p.path))),
    );

  const claimed: Occurrence[] = [];
  const out: Suggestion[] = [];
  for (const g of candidates) {
    // already covered by an outer duplicate (e.g. fields inside a repeated `contact` object)
    if (g.occ.every((p) => claimed.some((c) => isDescendant(p, c)))) continue;
    claimed.push(...g.occ);

    const paths = g.occ.map((p) => p.path);
    const leaves = [...new Set(paths.map((p) => p.split(".").pop()!))];
    const owners = [...new Set(g.occ.map((p) => p.owner))];

    if (g.root) {
      out.push({
        kind: "use-existing",
        score: 1,
        schemas: [g.root, ...owners.filter((n) => n !== g.root)],
        paths,
        message: `inline ${describe(g.schema)} at ${paths.join(", ")} duplicates ${g.root}`,
        hint: `// reuse the existing schema instead of re-declaring it\n${leaves.map((l) => `${key(l.replace(/\[\]|\{\}|\|\d+/g, ""))}: ${g.root}`).join("\n")}`,
      });
    } else {
      const name = pascal(leaves[0]!);
      out.push({
        kind: "extract-nested",
        score: 1,
        schemas: owners,
        paths,
        message: `${g.occ.length} identical inline definitions of ${describe(g.schema)}`,
        hint: `const ${name} = ${render(g.schema, B)}\n// then reference it from: ${paths.join(", ")}`,
      });
    }
  }
  return out;
}

// ───────────────────────────── public entry ─────────────────────────────

/**
 * Compare every schema with every other one (plus repeated inline sub-schemas)
 * and return refactoring suggestions, best first.
 */
export function analyzeSchemas(
  schemas: Record<string, SchemaLike>,
  options: AnalyzeOptions = {},
): Suggestion[] {
  const o = { ...DEFAULTS, ...options };
  const names = Object.keys(schemas);
  const out: Suggestion[] = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const s = comparePair(
        names[i]!,
        schemas[names[i]!]!,
        names[j]!,
        schemas[names[j]!]!,
        o,
      );
      if (s) out.push(s);
    }
  }
  if (o.includeNested) out.push(...findNested(schemas, o));
  return out.sort((x, y) => y.score - x.score || x.kind.localeCompare(y.kind));
}
