import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "envguard-test-"));
  tempDirs.push(dir);
  return dir;
}

function captureCli(argv: string[], cwd: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = runCli(argv, {
    cwd,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("envguard CLI", () => {
  it("generates schema and example templates with init, then validates cleanly with check", () => {
    const dir = createTempDir();
    fs.writeFileSync(
      path.join(dir, ".env"),
      [
        "NODE_ENV=development",
        "PORT=3000",
        "DATABASE_URL=postgres://localhost:5432/app",
        "API_SECRET=local-dev-secret-999",
      ].join("\n")
    );

    const initSchema = captureCli(["init"], dir);
    expect(initSchema.code).toBe(0);
    expect(fs.existsSync(path.join(dir, "envguard.schema.json"))).toBe(true);

    const initExample = captureCli(["init", "--format", "example"], dir);
    expect(initExample.code).toBe(0);
    const exampleContent = fs.readFileSync(path.join(dir, ".env.example"), "utf8");
    expect(exampleContent).not.toContain("local-dev-secret-999");

    const checkRes = captureCli(["check", "--json"], dir);
    expect(checkRes.code).toBe(0);
    const parsed = JSON.parse(checkRes.stdout) as { valid: boolean; values: Record<string, unknown> };
    expect(parsed.valid).toBe(true);
    expect(parsed.values["PORT"]).toBe(3000);
  });

  it("fails check against .env.example when keys are missing", () => {
    const dir = createTempDir();
    fs.writeFileSync(path.join(dir, ".env"), "PORT=3000\n");
    fs.writeFileSync(path.join(dir, ".env.example"), "PORT=3000\nDATABASE_URL=\n");

    const res = captureCli(["check", "--example", ".env.example"], dir);
    expect(res.code).toBe(1);
    expect(res.stdout).toContain("DATABASE_URL");
  });

  it("diffs two env files and scans directories for secrets", () => {
    const dir = createTempDir();
    fs.writeFileSync(path.join(dir, ".env.dev"), "PORT=3000\nAPI_KEY=dev-token-12345\n");
    fs.writeFileSync(path.join(dir, ".env.prod"), "PORT=8080\nAPI_KEY=prod-token-98765\n");

    const diffRes = captureCli(["diff", ".env.dev", ".env.prod"], dir);
    expect(diffRes.code).toBe(1);
    expect(diffRes.stdout).toContain("PORT: 3000 -> 8080");
    expect(diffRes.stdout).not.toContain("prod-token-98765");

    const srcDir = path.join(dir, "src");
    fs.mkdirSync(srcDir);
    const fakeAws = ["AKIA", "0123456789ABCDEF"].join("");
    fs.writeFileSync(path.join(srcDir, "leak.ts"), `export const key = "${fakeAws}";\n`);

    const scanRes = captureCli(["scan", "src", "--json"], dir);
    expect(scanRes.code).toBe(1);
    const scanJson = JSON.parse(scanRes.stdout) as { findings: Array<{ ruleId: string }> };
    expect(scanJson.findings[0]?.ruleId).toBe("aws-access-key");
  });
});
