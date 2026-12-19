import { afterEach, beforeEach, describe, expect, test, spyOn } from "bun:test";
import { Type } from "typebox";
import {
  analyzeSchemas,
  type Suggestion,
  type SuggestionKind,
  fingerprint,
  render,
  similarity,
  type SchemaLike,
} from "@quantorial/ts-api-schema-analyzer";
import { logSuggestions } from "@quantorial/ts-api-schema-analyzer";

function createDemoSchemas() {
  const Address = Type.Object({
    street: Type.String(),
    city: Type.String(),
    zip: Type.String({ pattern: "^[0-9]{5}$" }),
    country: Type.String(),
  });

  const User = Type.Object({
    id: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email" }),
    name: Type.String({ minLength: 1 }),
    createdAt: Type.String({ format: "date-time" }),
    contact: Type.Object({
      phone: Type.String(),
      telegram: Type.Optional(Type.String()),
    }),
  });

  const Admin = Type.Object({
    id: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email" }),
    name: Type.String({ minLength: 1 }),
    createdAt: Type.String({ format: "date-time" }),
    role: Type.Union([Type.Literal("admin"), Type.Literal("owner")]),
    permissions: Type.Array(Type.String()),
  });

  const schemas = {
    Address,
    User,
    Admin,
    PublicUser: Type.Object({
      id: Type.String({ format: "uuid" }),
      name: Type.String({ minLength: 1 }),
      email: Type.String({ format: "email" }),
    }),
    UserPatch: Type.Partial(User),
    Company: Type.Object({
      id: Type.String({ format: "uuid" }),
      name: Type.String({ minLength: 1 }),
      contact: Type.Object({
        phone: Type.String(),
        telegram: Type.Optional(Type.String()),
      }),
      location: Type.Object({
        street: Type.String(),
        city: Type.String(),
        zip: Type.String({ pattern: "^[0-9]{5}$" }),
        country: Type.String(),
      }),
    }),
    Order: Type.Object({
      id: Type.String({ format: "uuid" }),
      userId: Type.String({ format: "uuid" }),
      total: Type.Number({ minimum: 0 }),
      status: Type.Union([
        Type.Literal("new"),
        Type.Literal("paid"),
        Type.Literal("shipped"),
      ]),
      shipping: Type.Object({
        street: Type.String(),
        city: Type.String(),
        zip: Type.String({ pattern: "^[0-9]{5}$" }),
        country: Type.String(),
      }),
    }),
    Product: Type.Object({
      sku: Type.String(),
      title: Type.String(),
      price: Type.Number({ minimum: 0 }),
    }),
    Sku: Type.Object({
      sku: Type.String(),
      title: Type.String(),
      price: Type.Number({ minimum: 0 }),
    }),
  };

  return schemas;
}

function findSuggestion(
  suggestions: Suggestion[],
  kind: SuggestionKind,
  schemaName?: string,
) {
  return suggestions.find(
    (s) => s.kind === kind && (!schemaName || s.schemas.includes(schemaName)),
  );
}

describe("analyzeSchemas (typed Suggestion contracts)", () => {
  test("returns 8 ranked suggestions in 0..1 score order", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());

    expect(suggestions).toHaveLength(8);

    for (const s of suggestions) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(1);
      expect(s.schemas.length).toBeGreaterThan(0);
      expect(s.message.length).toBeGreaterThan(0);
      expect(s.hint.length).toBeGreaterThan(0);
    }

    expect(suggestions.map((s) => s.kind)).toEqual([
      "extract-nested",
      "identical",
      "use-existing",
      "optionality",
      "subset",
      "overlap",
      "overlap",
      "subset",
    ]);

    expect(suggestions.map((s) => Number(s.score.toFixed(2)))).toEqual([
      1, 1, 1, 0.8, 0.6, 0.57, 0.5, 0.5,
    ]);
  });

  test("1. extract: inline contact across User, UserPatch, and Company", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const extract = findSuggestion(suggestions, "extract-nested");

    expect(extract).toBeDefined();
    expect(extract!.score).toBe(1);
    expect(extract!.schemas).toEqual(
      expect.arrayContaining(["User", "UserPatch", "Company"]),
    );
    expect(extract!.paths).toEqual(
      expect.arrayContaining([
        "User.contact",
        "UserPatch.contact",
        "Company.contact",
      ]),
    );
    expect(extract!.hint).toContain("Type.Object");
  });

  test("2. identical: Product and Sku", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const identical = findSuggestion(suggestions, "identical");

    expect(identical).toBeDefined();
    expect(identical!.score).toBe(1);
    expect(identical!.schemas).toEqual(
      expect.arrayContaining(["Product", "Sku"]),
    );
    expect(identical!.conflicts).toBeUndefined();
  });

  test("3. use-existing: Address reused at Company.location and Order.shipping", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const reuse = findSuggestion(suggestions, "use-existing");

    expect(reuse).toBeDefined();
    expect(reuse!.score).toBe(1);
    expect(reuse!.schemas).toEqual(
      expect.arrayContaining(["Address", "Company", "Order"]),
    );
    expect(reuse!.paths).toEqual(
      expect.arrayContaining(["Company.location", "Order.shipping"]),
    );
  });

  test("4. optionality: User and UserPatch share all 5 fields", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const opt = findSuggestion(suggestions, "optionality");

    expect(opt).toBeDefined();
    expect(opt!.score).toBeCloseTo(0.8, 2);
    expect(opt!.schemas).toEqual(expect.arrayContaining(["User", "UserPatch"]));
    expect(opt!.shared).toEqual(
      expect.arrayContaining(["id", "email", "name", "createdAt", "contact"]),
    );
  });

  test("5. subset: PublicUser is a subset of User", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const sub = findSuggestion(suggestions, "subset", "User");

    expect(sub).toBeDefined();
    expect(sub!.score).toBeCloseTo(0.6, 2);
    expect(sub!.schemas).toEqual(
      expect.arrayContaining(["PublicUser", "User"]),
    );
    expect(sub!.shared).toEqual(
      expect.arrayContaining(["id", "email", "name"]),
    );
    expect(sub!.onlyIn?.User).toEqual(
      expect.arrayContaining(["createdAt", "contact"]),
    );
  });

  test("6. overlap: User and Admin share 4 fields", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const overlap = findSuggestion(suggestions, "overlap", "Admin");

    expect(overlap).toBeDefined();
    expect(overlap!.score).toBeCloseTo(4 / 7, 2);
    expect(overlap!.schemas).toEqual(expect.arrayContaining(["User", "Admin"]));
    expect(overlap!.shared).toEqual(
      expect.arrayContaining(["id", "email", "name", "createdAt"]),
    );
    expect(overlap!.onlyIn?.User).toContain("contact");
    expect(overlap!.onlyIn?.Admin).toEqual(
      expect.arrayContaining(["role", "permissions"]),
    );
  });

  test("7. overlap: User and Company share 3 fields", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const overlap = findSuggestion(suggestions, "overlap", "Company");

    expect(overlap).toBeDefined();
    expect(overlap!.score).toBeCloseTo(0.5, 2);
    expect(overlap!.schemas).toEqual(
      expect.arrayContaining(["User", "Company"]),
    );
    expect(overlap!.shared).toEqual(
      expect.arrayContaining(["id", "name", "contact"]),
    );
    expect(overlap!.onlyIn?.User).toEqual(
      expect.arrayContaining(["email", "createdAt"]),
    );
    expect(overlap!.onlyIn?.Company).toContain("location");
  });

  test("8. subset: PublicUser is a subset of Admin", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    const sub = findSuggestion(suggestions, "subset", "Admin");

    expect(sub).toBeDefined();
    expect(sub!.score).toBeCloseTo(0.5, 2);
    expect(sub!.schemas).toEqual(
      expect.arrayContaining(["PublicUser", "Admin"]),
    );
    expect(sub!.shared).toEqual(
      expect.arrayContaining(["id", "email", "name"]),
    );
    expect(sub!.onlyIn?.Admin).toEqual(
      expect.arrayContaining(["createdAt", "role", "permissions"]),
    );
  });
});

describe("analyzeSchemas (edge cases)", () => {
  test("returns empty array for empty input or single schema", () => {
    expect(analyzeSchemas({})).toEqual([]);
    expect(
      analyzeSchemas({ Single: Type.Object({ id: Type.String() }) }),
    ).toEqual([]);
  });
});

describe("logSuggestions", () => {
  let logSpy: ReturnType<typeof spyOn<typeof console, "log">>;

  beforeEach(() => {
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test("renders report header, all 8 items, and summary counts", () => {
    const suggestions = analyzeSchemas(createDemoSchemas());
    logSuggestions(suggestions);

    const output = (logSpy.mock.calls as unknown[][])
      .map((args) => args.map(String).join(" "))
      .join("\n");

    expect(output).toContain("Schema reuse report");
    expect(output).toContain("8 suggestion(s) touching 9 schema(s)");
    expect(output).toContain(
      "Summary: 1 extract · 1 identical · 1 use existing · 1 optionality · 2 subset · 2 overlap",
    );
  });

  test("handles empty suggestions gracefully", () => {
    logSuggestions([]);
    expect(logSpy).toHaveBeenCalled();
  });
});

describe("fingerprint & similarity", () => {
  test("caches fingerprints and ignores annotation keywords", () => {
    const a = Type.Object(
      { id: Type.String({ description: "primary key", examples: ["1"] }) },
      { $id: "A", title: "Schema A" },
    );
    const b = Type.Object({ id: Type.String() });

    const fp1 = fingerprint(a);
    const fp2 = fingerprint(a); // hits fpCache
    expect(fp1).toBe(fp2);
    expect(fp1).toBe(fingerprint(b));
  });

  test("handles $ref, number/integer, and anyOf similarity branches", () => {
    expect(similarity({ $ref: "Address" }, { $ref: "Address" })).toBe(1);
    expect(similarity({ $ref: "Address" }, { $ref: "Order" })).toBe(0);
    expect(similarity({ $ref: "Address" }, { type: "string" })).toBe(0);

    expect(similarity({ type: "number" }, { type: "integer" })).toBe(0.5);
    expect(similarity({ type: "string" }, { type: "boolean" })).toBe(0);

    expect(similarity({ anyOf: [] }, { type: "string" })).toBe(0);
    expect(
      similarity(
        { anyOf: [{ type: "string" }, { type: "number" }] },
        { anyOf: [{ type: "string" }] },
      ),
    ).toBeGreaterThan(0.5);

    // enum / const similarity
    expect(
      similarity(
        { type: "string", enum: ["a", "b"] },
        { type: "string", enum: ["b", "c"] },
      ),
    ).toBeCloseTo(0.3 + 0.7 * (1 / 3), 5);
    expect(
      similarity({ type: "string", enum: ["a"] }, { type: "string" }),
    ).toBe(0.3);

    // empty object similarity
    expect(
      similarity(
        { type: "object", properties: {}, minProperties: 1 },
        { type: "object", properties: {} },
      ),
    ).toBe(0.8);
    // array with tuple/missing items
    expect(
      similarity(
        { type: "array" },
        { type: "array", items: { type: "string" } },
      ),
    ).toBe(0.5);
  });
});

describe("render", () => {
  test("renders refs, literals, unions, intersections, enums, arrays, and Any", () => {
    expect(render({ $ref: "User" })).toBe("Type.Ref('User')");
    expect(render({ const: "admin" })).toBe('Type.Literal("admin")');
    expect(render({ oneOf: [{ type: "string" }, { type: "number" }] })).toBe(
      "Type.Union([Type.String(), Type.Number()])",
    );
    expect(render({ allOf: [{ type: "object", properties: {} }] })).toBe(
      "Type.Intersect([Type.Object({  })])",
    );
    expect(render({ enum: ["x", "y"] })).toBe(
      'Type.Union([Type.Literal("x"), Type.Literal("y")])',
    );
    expect(render({ type: "array" })).toBe("Type.Array(Type.Any())");
    expect(render({} as SchemaLike)).toBe("Type.Any()");
  });

  test("renders compact vs multiline object hints and custom builder", () => {
    const small = Type.Object({ a: Type.String(), b: Type.Number() });
    expect(render(small, "t")).toBe(
      "t.Object({ a: t.String(), b: t.Number() })",
    );

    const large = Type.Object({
      a: Type.String(),
      b: Type.Number(),
      c: Type.Boolean(),
    });
    expect(render(large, "t")).toContain("\n");
  });
});

describe("analyzeSchemas — uncovered branches", () => {
  test("respects includeNested: false and custom builder in hints", () => {
    const A = Type.Object({ id: Type.String(), name: Type.String() });
    const B = Type.Object({ id: Type.String(), name: Type.String() });
    const Parent = Type.Object({
      nested: Type.Object({ x: Type.String(), y: Type.String() }),
    });

    const withoutNested = analyzeSchemas(
      { A, B, Parent },
      { includeNested: false },
    );
    expect(withoutNested.some((s) => s.kind === "extract-nested")).toBe(false);

    const identical = withoutNested.find((s) => s.kind === "identical");
    expect(identical).toBeDefined();

    const partialDiffA = Type.Object({
      id: Type.String(),
      name: Type.Optional(Type.String()),
    });
    const partialDiffB = Type.Object({
      id: Type.String(),
      name: Type.String(),
    });
    const optSuggestions = analyzeSchemas(
      { A: partialDiffA, B: partialDiffB },
      { builder: "t" },
    );
    const opt = optSuggestions.find((s) => s.kind === "optionality");
    expect(opt?.hint).toContain("t.Partial / t.Required");
  });

  test("detects similar structured non-object schemas (arrays and anyOf)", () => {
    const ListA = Type.Array(
      Type.Object({ id: Type.String(), label: Type.String() }),
    );
    const ListB = Type.Array(
      Type.Object({ id: Type.String(), label: Type.String({ minLength: 1 }) }),
    );

    const results = analyzeSchemas({ ListA, ListB }, { threshold: 0.5 });
    expect(results.some((s) => s.kind === "similar")).toBe(true);
  });

  test("emits overlap with conflicts when shared keys have different definitions", () => {
    const V1 = Type.Object({
      id: Type.String(),
      name: Type.String(),
      meta: Type.String(),
    });
    const V2 = Type.Object({
      id: Type.String(),
      name: Type.String(),
      meta: Type.Number(),
    });

    const results = analyzeSchemas(
      { V1, V2 },
      { threshold: 0.4, minShared: 2 },
    );
    const overlap = results.find((s) => s.kind === "overlap");
    expect(overlap).toBeDefined();
    expect(overlap?.conflicts).toContain("meta");
    expect(overlap?.hint).toContain("kept separate");
  });

  test("emits extract-nested for repeated inline objects without a root match", () => {
    const OrderA = Type.Object({
      billing: Type.Object({ line1: Type.String(), city: Type.String() }),
    });
    const OrderB = Type.Object({
      shipping: Type.Object({ line1: Type.String(), city: Type.String() }),
    });

    const results = analyzeSchemas({ OrderA, OrderB });
    const nested = results.find((s) => s.kind === "extract-nested");
    expect(nested).toBeDefined();
    expect(nested?.paths).toEqual(["OrderA.billing", "OrderB.shipping"]);
  });

  test("walks additionalProperties, oneOf, allOf, and detects nestedPrimitives when enabled", () => {
    const schemas: Record<string, SchemaLike> = {
      S1: Type.Object({
        email: Type.String({ format: "email" }),
        map: Type.Object(
          {},
          {
            additionalProperties: Type.Object({
              k: Type.String(),
              v: Type.Number(),
            }),
          },
        ),
        union: Type.Unsafe({ oneOf: [{ type: "string", minLength: 2 }] }),
        inter: Type.Unsafe({
          allOf: [{ type: "object", properties: { a: Type.String() } }],
        }),
      }),
      S2: Type.Object({
        email: Type.String({ format: "email" }),
        map: Type.Object(
          {},
          {
            additionalProperties: Type.Object({
              k: Type.String(),
              v: Type.Number(),
            }),
          },
        ),
      }),
    };

    const results = analyzeSchemas(schemas, { nestedPrimitives: true });
    expect(
      results.some((s) => s.paths?.some((p) => p.endsWith(".email"))),
    ).toBe(true);
  });
  test("truncates long object property lists in nested messages (> 4 props)", () => {
    const makeWide = () =>
      Type.Object({
        p1: Type.String(),
        p2: Type.String(),
        p3: Type.String(),
        p4: Type.String(),
        p5: Type.String(),
      });

    const results = analyzeSchemas({
      A: Type.Object({ sub: makeWide() }),
      B: Type.Object({ sub: makeWide() }),
    });
    const nested = results.find((s) => s.kind === "extract-nested");
    expect(nested?.message).toContain("…");
  });
});

test("overlap uses base directly when one schema has no extra or conflicting fields", () => {
  const A = Type.Object({
    id: Type.String(),
    name: Type.String(),
    role: Type.String(),
  });
  const B = Type.Object({
    id: Type.String(),
    name: Type.String(),
    role: Type.Optional(Type.String()),
    extra: Type.String(),
  });

  const results = analyzeSchemas({ A, B }, { threshold: 0.5, minShared: 2 });
  const overlap = results.find((s) => s.kind === "overlap");

  expect(overlap).toBeDefined();
  expect(overlap?.hint).toContain("const A = ABBase");
});

test("emits use-existing when an inline object matches a top-level schema", () => {
  const Address = Type.Object({
    street: Type.String(),
    city: Type.String(),
  });
  const Order = Type.Object({
    shipping: Type.Object({
      street: Type.String(),
      city: Type.String(),
    }),
  });

  const results = analyzeSchemas({ Address, Order });
  const reuse = results.find((s) => s.kind === "use-existing");

  expect(reuse).toBeDefined();
  expect(reuse?.schemas).toEqual(["Address", "Order"]);
  expect(reuse?.paths).toEqual(["Order.shipping"]);
});

test("returns no suggestion for dissimilar non-object schemas", () => {
  const results = analyzeSchemas(
    {
      A: Type.Array(Type.String()),
      B: Type.String(),
    },
    { threshold: 0.5 },
  );

  expect(results).toEqual([]);
});

test("emits similar for objects below minShared but above threshold", () => {
  const schemas: Record<string, SchemaLike> = {
    ObjA: Type.Object({ id: Type.String(), a: Type.String() }),
    ObjB: Type.Object({ id: Type.String(), b: Type.String() }),
  };

  const results = analyzeSchemas(schemas, { threshold: 0.3, minShared: 2 });
  const sim = results.find((s) => s.kind === "similar");

  expect(sim).toBeDefined();
  expect(sim?.schemas).toEqual(["ObjA", "ObjB"]);
  expect(sim?.score).toBeGreaterThanOrEqual(0.3);
  expect(sim?.hint).toContain("aligning them may unlock sharing");
});
