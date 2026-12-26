import type { DuplicateKey, EnvEntry, ParseOptions, ParsedEnv } from "./types.js";

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function unescapeDoubleQuoted(raw: string): string {
  return raw.replace(/\\([nrt"\\$])/g, (_match, ch: string) => {
    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "$":
        return "$";
      default:
        return `\\${ch}`;
    }
  });
}

function stripInlineComment(raw: string): string {
  let inWhitespace = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "#" && (i === 0 || inWhitespace)) {
      return raw.slice(0, i).trim();
    }
    inWhitespace = ch === " " || ch === "\t";
  }
  return raw.trim();
}

function expandVariables(
  value: string,
  lookup: Record<string, string | undefined>
): string {
  return value.replace(
    /(?<!\\)\$\{([A-Za-z_][A-Za-z0-9_.-]*)(?::-(.*?))?\}/g,
    (_full, name: string, fallback?: string) => {
      const resolved = lookup[name];
      if (resolved !== undefined && resolved !== "") {
        return resolved;
      }
      return fallback ?? "";
    }
  );
}

/**
 * Parse `.env` text into structured entries, key/value map, duplicate reports, and syntax errors.
 */
export function parseEnv(content: string, options: ParseOptions = {}): ParsedEnv {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const entries: EnvEntry[] = [];
  const values: Record<string, string> = {};
  const seenLines = new Map<string, number[]>();
  const errors: Array<{ line: number; message: string }> = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = lines[idx] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }

    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice("export ".length).trimStart()
      : trimmed;

    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex === -1) {
      errors.push({
        line: lineNum,
        message: `Expected KEY=VALUE assignment, got "${trimmed.slice(0, 40)}"`,
      });
      continue;
    }

    const key = withoutExport.slice(0, eqIndex).trim();
    if (!KEY_PATTERN.test(key)) {
      errors.push({
        line: lineNum,
        message: `Invalid environment variable key "${key}"`,
      });
      continue;
    }

    const rawRight = withoutExport.slice(eqIndex + 1).trimStart();
    let value = "";
    let rawValue = rawRight;
    let quoted: EnvEntry["quoted"] = null;

    if (rawRight.startsWith('"') || rawRight.startsWith("'") || rawRight.startsWith("`")) {
      const quoteChar = rawRight[0] as '"' | "'" | "`";
      quoted = quoteChar === '"' ? "double" : quoteChar === "'" ? "single" : "backtick";

      let buf = rawRight.slice(1);
      let closed = false;
      let parsed = "";

      while (!closed) {
        let escaped = false;
        let closeIdx = -1;

        for (let i = 0; i < buf.length; i += 1) {
          const ch = buf[i];
          if (quoteChar === '"' && ch === "\\" && !escaped) {
            escaped = true;
            continue;
          }
          if (ch === quoteChar && !escaped) {
            closeIdx = i;
            break;
          }
          escaped = false;
        }

        if (closeIdx !== -1) {
          parsed += buf.slice(0, closeIdx);
          closed = true;
        } else if (idx + 1 < lines.length) {
          parsed += `${buf}\n`;
          idx += 1;
          buf = lines[idx] ?? "";
        } else {
          errors.push({
            line: lineNum,
            message: `Unterminated ${quoted}-quoted value for key "${key}"`,
          });
          parsed += buf;
          closed = true;
        }
      }

      rawValue = parsed;
      value = quoteChar === '"' ? unescapeDoubleQuoted(parsed) : parsed;
    } else {
      rawValue = stripInlineComment(rawRight);
      value = rawValue;
    }

    if (options.expand && quoted !== "single") {
      const lookup: Record<string, string | undefined> = {
        ...options.baseEnv,
        ...values,
      };
      value = expandVariables(value, lookup);
    }

    const existing = seenLines.get(key) ?? [];
    existing.push(lineNum);
    seenLines.set(key, existing);

    entries.push({
      key,
      value,
      rawValue,
      line: lineNum,
      quoted,
    });
    values[key] = value;
  }

  const duplicates: DuplicateKey[] = [];
  for (const [key, keyLines] of seenLines.entries()) {
    if (keyLines.length > 1) {
      duplicates.push({ key, lines: keyLines });
    }
  }

  return { entries, values, duplicates, errors };
}

/**
 * Format an EnvSchema or list of keys as a safe `.env.example` template file.
 */
export function formatEnvExample(
  entries: Array<{ key: string; value?: string; comment?: string; secret?: boolean }>
): string {
  const out: string[] = [
    "# Environment variable template generated by envguard",
    "# Copy this file to .env and fill in real values.",
    "",
  ];

  for (const item of entries) {
    if (item.comment) {
      out.push(`# ${item.comment}`);
    }
    const displayVal = item.secret ? "" : item.value ?? "";
    const needsQuotes = /[\s#]/.test(displayVal);
    const formatted = needsQuotes ? `"${displayVal.replace(/"/g, '\\"')}"` : displayVal;
    out.push(`${item.key}=${formatted}`);
  }

  return `${out.join("\n")}\n`;
}
