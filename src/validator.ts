import type {
  EnvSchema,
  ValidationIssue,
  ValidationOptions,
  ValidationResult,
  VarRule,
  VarType,
} from "./types.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SECRET_KEY_PATTERN =
  /(secret|token|api[_-]?key|password|passwd|pwd|private[_-]?key|auth|credential|dsn|jwt|signing)/i;

const TRUTHY = new Set(["true", "1", "yes", "on"]);
const FALSY = new Set(["false", "0", "no", "off"]);

export function isSensitiveKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

export function maskValue(value: string): string {
  if (value.length === 0) return "<empty>";
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}${"*".repeat(Math.min(value.length - 2, 8))}`;
}

function coerceAndValidateValue(
  key: string,
  raw: string,
  rule: VarRule,
  line?: number
): { ok: true; value: unknown } | { ok: false; issue: ValidationIssue } {
  const type: VarType = rule.type ?? "string";
  const displayRaw = rule.secret || isSensitiveKey(key) ? maskValue(raw) : raw;

  switch (type) {
    case "string": {
      if (rule.min !== undefined && raw.length < rule.min) {
        return {
          ok: false,
          issue: {
            key,
            code: "OUT_OF_RANGE",
            severity: "error",
            message: `${key} must be at least ${rule.min} characters (got ${raw.length})`,
            line,
          },
        };
      }
      if (rule.max !== undefined && raw.length > rule.max) {
        return {
          ok: false,
          issue: {
            key,
            code: "OUT_OF_RANGE",
            severity: "error",
            message: `${key} must be at most ${rule.max} characters (got ${raw.length})`,
            line,
          },
        };
      }
      if (rule.pattern) {
        let re: RegExp;
        try {
          re = new RegExp(rule.pattern);
        } catch {
          return {
            ok: false,
            issue: {
              key,
              code: "INVALID_SCHEMA",
              severity: "error",
              message: `Invalid regex pattern "${rule.pattern}" in schema for ${key}`,
              line,
            },
          };
        }
        if (!re.test(raw)) {
          return {
            ok: false,
            issue: {
              key,
              code: "PATTERN_MISMATCH",
              severity: "error",
              message: `${key} ("${displayRaw}") does not match pattern /${rule.pattern}/`,
              line,
            },
          };
        }
      }
      return { ok: true, value: raw };
    }

    case "number":
    case "integer":
    case "port": {
      const num = Number(raw);
      if (raw.trim() === "" || Number.isNaN(num) || !Number.isFinite(num)) {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_TYPE",
            severity: "error",
            message: `${key} must be a valid ${type} (got "${displayRaw}")`,
            line,
          },
        };
      }
      if ((type === "integer" || type === "port") && !Number.isInteger(num)) {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_TYPE",
            severity: "error",
            message: `${key} must be an integer (got "${displayRaw}")`,
            line,
          },
        };
      }
      const min = type === "port" ? (rule.min ?? 1) : rule.min;
      const max = type === "port" ? (rule.max ?? 65535) : rule.max;
      if (min !== undefined && num < min) {
        return {
          ok: false,
          issue: {
            key,
            code: "OUT_OF_RANGE",
            severity: "error",
            message: `${key} must be >= ${min} (got ${num})`,
            line,
          },
        };
      }
      if (max !== undefined && num > max) {
        return {
          ok: false,
          issue: {
            key,
            code: "OUT_OF_RANGE",
            severity: "error",
            message: `${key} must be <= ${max} (got ${num})`,
            line,
          },
        };
      }
      return { ok: true, value: num };
    }

    case "boolean": {
      const lowered = raw.trim().toLowerCase();
      if (TRUTHY.has(lowered)) return { ok: true, value: true };
      if (FALSY.has(lowered)) return { ok: true, value: false };
      return {
        ok: false,
        issue: {
          key,
          code: "INVALID_TYPE",
          severity: "error",
          message: `${key} must be a boolean (true/false/1/0/yes/no, got "${displayRaw}")`,
          line,
        },
      };
    }

    case "url": {
      try {
        const parsed = new URL(raw);
        if (!parsed.protocol || !parsed.host) {
          throw new Error("missing host");
        }
        return { ok: true, value: raw };
      } catch {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_TYPE",
            severity: "error",
            message: `${key} must be a valid URL (got "${displayRaw}")`,
            line,
          },
        };
      }
    }

    case "email": {
      if (!EMAIL_PATTERN.test(raw)) {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_TYPE",
            severity: "error",
            message: `${key} must be a valid email address (got "${displayRaw}")`,
            line,
          },
        };
      }
      return { ok: true, value: raw };
    }

    case "json": {
      try {
        const parsed = JSON.parse(raw) as unknown;
        return { ok: true, value: parsed };
      } catch {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_TYPE",
            severity: "error",
            message: `${key} must be valid JSON`,
            line,
          },
        };
      }
    }

    case "enum": {
      const allowed = rule.values ?? [];
      if (allowed.length === 0) {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_SCHEMA",
            severity: "error",
            message: `Enum rule for ${key} must define a non-empty "values" array`,
            line,
          },
        };
      }
      if (!allowed.includes(raw)) {
        return {
          ok: false,
          issue: {
            key,
            code: "INVALID_ENUM",
            severity: "error",
            message: `${key} must be one of [${allowed.join(", ")}] (got "${displayRaw}")`,
            line,
          },
        };
      }
      return { ok: true, value: raw };
    }
  }
}

/**
 * Validate a map of environment variables against an EnvSchema.
 */
export function validateEnv(
  env: Record<string, string | undefined>,
  schema: EnvSchema,
  options: ValidationOptions = {}
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const coerced: Record<string, unknown> = {};
  const strict = options.strict ?? schema.strict ?? false;
  const lineMap = options.lines ?? {};

  if (options.duplicates) {
    for (const dup of options.duplicates) {
      issues.push({
        key: dup.key,
        code: "DUPLICATE_KEY",
        severity: "warning",
        message: `${dup.key} is defined multiple times (lines ${dup.lines.join(", ")})`,
        line: dup.lines[dup.lines.length - 1],
      });
    }
  }

  for (const [key, rule] of Object.entries(schema.variables)) {
    const raw = env[key];
    const line = lineMap[key];

    if (raw === undefined) {
      if (rule.default !== undefined) {
        coerced[key] = rule.default;
      } else if (rule.required !== false) {
        issues.push({
          key,
          code: "MISSING_REQUIRED",
          severity: "error",
          message: `Missing required environment variable ${key}`,
        });
      }
      continue;
    }

    if (raw === "") {
      if (rule.allowEmpty) {
        coerced[key] = "";
        continue;
      }
      if (rule.default !== undefined) {
        coerced[key] = rule.default;
        continue;
      }
      if (rule.required !== false) {
        issues.push({
          key,
          code: "EMPTY_VALUE",
          severity: "error",
          message: `Environment variable ${key} is empty`,
          line,
        });
      }
      continue;
    }

    const result = coerceAndValidateValue(key, raw, rule, line);
    if (result.ok) {
      coerced[key] = result.value;
    } else {
      issues.push(result.issue);
    }
  }

  for (const key of Object.keys(env)) {
    if (!(key in schema.variables)) {
      if (strict) {
        issues.push({
          key,
          code: "UNKNOWN_KEY",
          severity: "error",
          message: `Unexpected environment variable ${key} (not declared in schema)`,
          line: lineMap[key],
        });
      } else if (env[key] !== undefined) {
        coerced[key] = env[key];
      }
    }
  }

  const hasErrors = issues.some((issue) => issue.severity === "error");
  return {
    valid: !hasErrors,
    issues,
    values: coerced,
  };
}

/**
 * Infer a starter EnvSchema from an existing key-value map.
 */
export function inferSchemaFromEnv(values: Record<string, string>): EnvSchema {
  const variables: Record<string, VarRule> = {};

  for (const [key, value] of Object.entries(values)) {
    const secret = isSensitiveKey(key);
    const rule: VarRule = {
      type: inferType(key, value),
      required: value !== "",
    };

    if (secret) {
      rule.secret = true;
    } else if (value !== "") {
      rule.example = value;
    }

    if (rule.type === "enum" && key === "NODE_ENV") {
      rule.values = ["development", "test", "staging", "production"];
    }

    variables[key] = rule;
  }

  return {
    strict: false,
    variables,
  };
}

function inferType(key: string, value: string): VarType {
  if (key === "NODE_ENV") return "enum";
  if (value === "") return "string";

  const lowered = value.toLowerCase();
  if (lowered === "true" || lowered === "false") {
    return "boolean";
  }

  if (/port$/i.test(key) && /^\d+$/.test(value)) {
    const num = Number(value);
    if (num >= 1 && num <= 65535) return "port";
  }

  if (/^-?\d+$/.test(value)) {
    return "integer";
  }

  if (/^-?\d+\.\d+$/.test(value)) {
    return "number";
  }

  if (/^https?:\/\/.+/i.test(value) || /^[a-z][a-z0-9+.-]*:\/\/.+/i.test(value)) {
    try {
      const parsed = new URL(value);
      if (parsed.host) return "url";
    } catch {
      // fall through
    }
  }

  if (EMAIL_PATTERN.test(value)) {
    return "email";
  }

  return "string";
}
