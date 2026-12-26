import { describe, expect, it } from "vitest";
import { formatEnvExample, parseEnv } from "../src/parser.js";

describe("parseEnv", () => {
  it("parses basic key-value pairs, comments, and export prefixes", () => {
    const input = [
      "# App config",
      "APP_NAME=envguard",
      "export PORT=3000 # inline comment",
      "EMPTY=",
      "URL=https://example.com/path#anchor",
    ].join("\n");

    const result = parseEnv(input);
    expect(result.errors).toEqual([]);
    expect(result.values).toEqual({
      APP_NAME: "envguard",
      PORT: "3000",
      EMPTY: "",
      URL: "https://example.com/path#anchor",
    });
  });

  it("handles single, double, backtick quotes and multiline strings", () => {
    const input = [
      'ESCAPED="line1\\nline2\\t\\"quoted\\""',
      "LITERAL='keep\\nliteral'",
      "MULTILINE=\"first line",
      'second line"',
      "BACKTICK=`value with 'single' and \"double\"`",
    ].join("\n");

    const result = parseEnv(input);
    expect(result.errors).toEqual([]);
    expect(result.values["ESCAPED"]).toBe('line1\nline2\t"quoted"');
    expect(result.values["LITERAL"]).toBe("keep\\nliteral");
    expect(result.values["MULTILINE"]).toBe("first line\nsecond line");
    expect(result.values["BACKTICK"]).toBe(`value with 'single' and "double"`);
  });

  it("expands variable references and fallbacks when expand is enabled", () => {
    const input = [
      "HOST=localhost",
      "PORT=8080",
      "API_URL=http://${HOST}:${PORT}/api",
      "FALLBACK=${MISSING:-default-value}",
      "SINGLE_QUOTED='${HOST}'",
    ].join("\n");

    const result = parseEnv(input, { expand: true });
    expect(result.values["API_URL"]).toBe("http://localhost:8080/api");
    expect(result.values["FALLBACK"]).toBe("default-value");
    expect(result.values["SINGLE_QUOTED"]).toBe("${HOST}");
  });

  it("tracks duplicate keys and syntax errors with line numbers", () => {
    const input = [
      "PORT=3000",
      "NOT_A_VALID_LINE",
      "123BAD=oops",
      "PORT=4000",
    ].join("\n");

    const result = parseEnv(input);
    expect(result.duplicates).toEqual([{ key: "PORT", lines: [1, 4] }]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]?.line).toBe(2);
    expect(result.errors[1]?.line).toBe(3);
  });

  it("formats a safe .env.example template masking secrets", () => {
    const rendered = formatEnvExample([
      { key: "PORT", value: "3000" },
      { key: "API_SECRET", value: "super-secret", secret: true },
      { key: "GREETING", value: "hello world" },
    ]);

    expect(rendered).toContain("PORT=3000");
    expect(rendered).toContain("API_SECRET=\n");
    expect(rendered).toContain('GREETING="hello world"');
    expect(rendered).not.toContain("super-secret");
  });
});
