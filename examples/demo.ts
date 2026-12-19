import { Type } from "typebox";
// With Elysia: import { t as Type } from 'elysia'// and pass { builder: 't' } — `t` is TypeBox.
import {
  analyzeSchemas,
  logSuggestions,
} from "@quantorial/ts-api-schema-analyzer";
// Address exists as a named schema…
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
  // strict subset of User
  PublicUser: Type.Object({
    id: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1 }),
    email: Type.String({ format: "email" }),
  }),
  // same fields, everything optional
  UserPatch: Type.Partial(User),
  // …but re-declared inline (copy/paste) elsewhere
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
  // accidental duplicate
  Sku: Type.Object({
    sku: Type.String(),
    title: Type.String(),
    price: Type.Number({ minimum: 0 }),
  }),
};

logSuggestions(analyzeSchemas(schemas));
