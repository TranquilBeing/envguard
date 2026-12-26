import { describe, expect, it } from "vitest";
import type { EnvSchema } from "../src/types.js";
import { inferSchemaFromEnv, maskValue, validateEnv } from "../src/validator.js";

describe("validateEnv", () => {
  const schema: EnvSchema = {
    variables: {
      NODE_ENV: { type: "enum", values: ["development", "test", "production"] },
      PORT: { type: "port", default: 3000 },
      DEBUG: { type: "boolean", required: false },
      DATABASE_URL: { type: "url", secret: true },
      ADMIN_EMAIL: { type: "email" },
      MAX_RETRIES: { type: "integer", min: 0, max: 10 },
      RATE_LIMIT: { type: "number", min: 0.5 },
      FEATURE_FLAGS: { type: "json", required: false },
      API_PREFIX: { type: "string", pattern: "^/[a-z0-9-]+$" },
    },
  };

  it("validates and coerces a complete valid configuration", () => {
    const result = validateEnv(
      {
        NODE_ENV: "production",
        DEBUG: "yes",
        DATABASE_URL: "postgres://user:pass@db.internal:5432/app",
        ADMIN_EMAIL: "ops@example.com",
        MAX_RETRIES: "3",
        RATE_LIMIT: "1.5",
        FEATURE_FLAGS: '{"beta":true}',
        API_PREFIX: "/v1",
      },
      schema
    );

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.values["PORT"]).toBe(3000);
    expect(result.values["DEBUG"]).toBe(true);
    expect(result.values["MAX_RETRIES"]).toBe(3);
    expect(result.values["RATE_LIMIT"]).toBe(1.5);
    expect(result.values["FEATURE_FLAGS"]).toEqual({ beta: true });
  });

  it("reports missing required variables, type errors, and range violations", () => {
    const result = validateEnv(
      {
        NODE_ENV: "invalid",
        PORT: "70000",
        DATABASE_URL: "not-a-url",
        ADMIN_EMAIL: "bad-email",
        MAX_RETRIES: "3.5",
        RATE_LIMIT: "0.1",
        API_PREFIX: "no-leading-slash",
      },
      schema
    );

    expect(result.valid).toBe(false);
    const codes = result.issues.map((i) => `${i.key}:${i.code}`);
    expect(codes).toContain("NODE_ENV:INVALID_ENUM");
    expect(codes).toContain("PORT:OUT_OF_RANGE");
    expect(codes).toContain("DATABASE_URL:INVALID_TYPE");
    expect(codes).toContain("ADMIN_EMAIL:INVALID_TYPE");
    expect(codes).toContain("MAX_RETRIES:INVALID_TYPE");
    expect(codes).toContain("RATE_LIMIT:OUT_OF_RANGE");
    expect(codes).toContain("API_PREFIX:PATTERN_MISMATCH");

    const dbIssue = result.issues.find((i) => i.key === "DATABASE_URL");
    expect(dbIssue?.message).not.toContain("not-a-url");
  });

  it("flags unknown keys in strict mode", () => {
    const strictSchema: EnvSchema = {
      strict: true,
      variables: {
        PORT: { type: "port" },
      },
    };
    const result = validateEnv({ PORT: "8080", EXTRA_KEY: "1" }, strictSchema);
    expect(result.valid).toBe(false);
    expect(result.issues[0]?.code).toBe("UNKNOWN_KEY");
  });

  it("infers sensible types and marks sensitive keys", () => {
    const inferred = inferSchemaFromEnv({
      NODE_ENV: "development",
      PORT: "3000",
      ENABLE_CACHE: "true",
      DATABASE_URL: "postgres://localhost:5432/app",
      JWT_SECRET: "super-secret-value",
      SUPPORT_EMAIL: "help@example.com",
    });

    expect(inferred.variables["NODE_ENV"]?.type).toBe("enum");
    expect(inferred.variables["PORT"]?.type).toBe("port");
    expect(inferred.variables["ENABLE_CACHE"]?.type).toBe("boolean");
    expect(inferred.variables["DATABASE_URL"]?.type).toBe("url");
    expect(inferred.variables["JWT_SECRET"]?.secret).toBe(true);
    expect(inferred.variables["JWT_SECRET"]?.example).toBeUndefined();
    expect(inferred.variables["SUPPORT_EMAIL"]?.type).toBe("email");
  });

  it("masks short and long values safely", () => {
    expect(maskValue("")).toBe("<empty>");
    expect(maskValue("abc")).toBe("****");
    expect(maskValue("supersecretvalue")).toBe("su********");
  });
});
