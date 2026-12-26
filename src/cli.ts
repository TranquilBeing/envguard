#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diffEnv } from "./diff.js";
import { style } from "./format.js";
import { formatEnvExample, parseEnv } from "./parser.js";
import { scanPathForSecrets } from "./scanner.js";
import type { EnvSchema } from "./types.js";
import { inferSchemaFromEnv, isSensitiveKey, validateEnv } from "./validator.js";

const VERSION = "1.0.0";

export interface CliIO {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  cwd?: string;
}

const defaultIO: CliIO = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

function printHelp(io: CliIO): void {
  io.stdout(`envguard v${VERSION} — Validate .env schemas, diff configs safely, and scan for leaked secrets

Usage:
  envguard check [options]        Validate a .env file against a schema or .env.example
  envguard diff <left> <right>    Compare two .env files (secrets masked by default)
  envguard scan [path]            Scan files or directories for hardcoded secrets
  envguard init [options]         Generate envguard.schema.json or .env.example from .env

Check options:
  --env <path>        Path to .env file (default: .env)
  --schema <path>     Path to JSON schema file (default: envguard.schema.json)
  --example <path>    Validate keys against a .env.example file instead of JSON schema
  --strict            Fail on undocumented/extra keys
  --expand            Expand \${VAR} references before validating
  --json              Emit machine-readable JSON output

Diff options:
  --reveal            Show full unmasked values for sensitive keys
  --json              Emit machine-readable JSON output

Scan options:
  --ignore <dirs>     Comma-separated directory names to skip
  --json              Emit machine-readable JSON output

Init options:
  --env <path>        Source .env file (default: .env)
  --out <path>        Output file path
  --format <type>     "schema" (default) or "example"
  --force             Overwrite existing output file

Global options:
  -h, --help          Show this help text
  -v, --version       Print version`);
}

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const name = token.slice(2);
        const next = argv[i + 1];
        if (
          next !== undefined &&
          !next.startsWith("-") &&
          ["env", "schema", "example", "out", "format", "ignore"].includes(name)
        ) {
          flags[name] = next;
          i += 1;
        } else {
          flags[name] = true;
        }
      }
    } else if (token === "-h") {
      flags["help"] = true;
    } else if (token === "-v") {
      flags["version"] = true;
    } else {
      positionals.push(token);
    }
  }

  return { positionals, flags };
}

function resolvePath(cwd: string, target: string): string {
  return path.isAbsolute(target) ? target : path.resolve(cwd, target);
}

function readTextFile(filePath: string): string {
  return fs.readFileSync(filePath, "utf8");
}

function handleCheck(flags: Record<string, string | boolean>, io: CliIO, cwd: string): number {
  const envFile = resolvePath(cwd, typeof flags["env"] === "string" ? flags["env"] : ".env");
  const jsonOutput = flags["json"] === true;
  const strict = flags["strict"] === true;
  const expand = flags["expand"] === true;

  if (!fs.existsSync(envFile)) {
    io.stderr(`Error: env file not found: ${envFile}`);
    return 2;
  }

  const parsed = parseEnv(readTextFile(envFile), { expand });
  const lineMap: Record<string, number> = {};
  for (const entry of parsed.entries) {
    lineMap[entry.key] = entry.line;
  }

  let schema: EnvSchema;
  if (typeof flags["example"] === "string") {
    const examplePath = resolvePath(cwd, flags["example"]);
    if (!fs.existsSync(examplePath)) {
      io.stderr(`Error: example file not found: ${examplePath}`);
      return 2;
    }
    const exampleParsed = parseEnv(readTextFile(examplePath));
    const variables: EnvSchema["variables"] = {};
    for (const key of Object.keys(exampleParsed.values)) {
      variables[key] = { type: "string", required: true };
    }
    schema = { strict, variables };
  } else {
    const schemaPath = resolvePath(
      cwd,
      typeof flags["schema"] === "string" ? flags["schema"] : "envguard.schema.json"
    );
    if (!fs.existsSync(schemaPath)) {
      io.stderr(`Error: schema file not found: ${schemaPath}`);
      return 2;
    }
    try {
      schema = JSON.parse(readTextFile(schemaPath)) as EnvSchema;
    } catch (err) {
      io.stderr(`Error: invalid JSON in schema file: ${(err as Error).message}`);
      return 2;
    }
  }

  const result = validateEnv(parsed.values, schema, {
    strict: strict || schema.strict,
    duplicates: parsed.duplicates,
    lines: lineMap,
  });

  if (parsed.errors.length > 0) {
    for (const syntaxErr of parsed.errors) {
      result.issues.push({
        key: "(syntax)",
        code: "INVALID_TYPE",
        severity: "error",
        message: syntaxErr.message,
        line: syntaxErr.line,
      });
    }
    result.valid = false;
  }

  if (jsonOutput) {
    io.stdout(JSON.stringify(result, null, 2));
    return result.valid ? 0 : 1;
  }

  if (result.valid && result.issues.length === 0) {
    io.stdout(
      `${style.green("PASS")} ${Object.keys(schema.variables).length} variables validated cleanly.`
    );
    return 0;
  }

  for (const issue of result.issues) {
    const badge = issue.severity === "error" ? style.red("ERR ") : style.yellow("WARN");
    const loc = issue.line !== undefined ? style.dim(` (line ${issue.line})`) : "";
    io.stdout(`${badge} [${issue.code}] ${issue.message}${loc}`);
  }

  const errorCount = result.issues.filter((i) => i.severity === "error").length;
  const warnCount = result.issues.filter((i) => i.severity === "warning").length;

  io.stdout(
    result.valid
      ? `${style.green("PASS")} with ${warnCount} warning(s).`
      : `${style.red("FAIL")} ${errorCount} error(s), ${warnCount} warning(s).`
  );

  return result.valid ? 0 : 1;
}

function handleDiff(
  positionals: string[],
  flags: Record<string, string | boolean>,
  io: CliIO,
  cwd: string
): number {
  const [leftArg, rightArg] = positionals;
  if (!leftArg || !rightArg) {
    io.stderr("Error: diff requires two file paths: envguard diff <left> <right>");
    return 2;
  }

  const leftPath = resolvePath(cwd, leftArg);
  const rightPath = resolvePath(cwd, rightArg);

  if (!fs.existsSync(leftPath)) {
    io.stderr(`Error: file not found: ${leftPath}`);
    return 2;
  }
  if (!fs.existsSync(rightPath)) {
    io.stderr(`Error: file not found: ${rightPath}`);
    return 2;
  }

  const leftParsed = parseEnv(readTextFile(leftPath));
  const rightParsed = parseEnv(readTextFile(rightPath));
  const diff = diffEnv(leftParsed.values, rightParsed.values, {
    reveal: flags["reveal"] === true,
  });

  if (flags["json"] === true) {
    io.stdout(JSON.stringify(diff, null, 2));
    return diff.equal ? 0 : 1;
  }

  if (diff.equal) {
    io.stdout(`${style.green("MATCH")} No differences between ${leftArg} and ${rightArg}.`);
    return 0;
  }

  for (const key of diff.onlyInLeft) {
    io.stdout(`${style.red("-")} ${key} ${style.dim(`(only in ${leftArg})`)}`);
  }
  for (const key of diff.onlyInRight) {
    io.stdout(`${style.green("+")} ${key} ${style.dim(`(only in ${rightArg})`)}`);
  }
  for (const ch of diff.changed) {
    const maskTag = ch.masked ? style.dim(" [masked]") : "";
    io.stdout(`${style.yellow("~")} ${ch.key}: ${ch.left} -> ${ch.right}${maskTag}`);
  }

  io.stdout(
    style.dim(
      `Summary: -${diff.onlyInLeft.length} +${diff.onlyInRight.length} ~${diff.changed.length} =${diff.unchanged.length}`
    )
  );
  return 1;
}

function handleScan(
  positionals: string[],
  flags: Record<string, string | boolean>,
  io: CliIO,
  cwd: string
): number {
  const targetArg = positionals[0] ?? ".";
  const target = resolvePath(cwd, targetArg);

  if (!fs.existsSync(target)) {
    io.stderr(`Error: path not found: ${target}`);
    return 2;
  }

  const ignoreDirs =
    typeof flags["ignore"] === "string"
      ? flags["ignore"]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  const result = scanPathForSecrets(target, { ignoreDirs });

  if (flags["json"] === true) {
    io.stdout(JSON.stringify(result, null, 2));
    return result.findings.length === 0 ? 0 : 1;
  }

  if (result.findings.length === 0) {
    io.stdout(
      `${style.green("CLEAN")} Scanned ${result.filesScanned} file(s); no secrets detected.`
    );
    return 0;
  }

  for (const finding of result.findings) {
    const sev =
      finding.severity === "high" ? style.red("HIGH") : style.yellow("MED ");
    io.stdout(
      `${sev} ${finding.file}:${finding.line} [${finding.ruleId}] ${finding.ruleName} (${finding.match})`
    );
  }

  io.stdout(
    `${style.red("FOUND")} ${result.findings.length} potential secret(s) across ${result.filesScanned} scanned file(s).`
  );
  return 1;
}

function handleInit(flags: Record<string, string | boolean>, io: CliIO, cwd: string): number {
  const envPath = resolvePath(cwd, typeof flags["env"] === "string" ? flags["env"] : ".env");
  const format = typeof flags["format"] === "string" ? flags["format"] : "schema";

  if (format !== "schema" && format !== "example") {
    io.stderr(`Error: unsupported --format "${format}". Use "schema" or "example".`);
    return 2;
  }

  if (!fs.existsSync(envPath)) {
    io.stderr(`Error: source env file not found: ${envPath}`);
    return 2;
  }

  const defaultOut = format === "schema" ? "envguard.schema.json" : ".env.example";
  const outPath = resolvePath(cwd, typeof flags["out"] === "string" ? flags["out"] : defaultOut);

  if (fs.existsSync(outPath) && flags["force"] !== true) {
    io.stderr(`Error: output file already exists: ${outPath} (pass --force to overwrite)`);
    return 2;
  }

  const parsed = parseEnv(readTextFile(envPath));
  if (format === "schema") {
    const schema = inferSchemaFromEnv(parsed.values);
    fs.writeFileSync(outPath, `${JSON.stringify(schema, null, 2)}\n`, "utf8");
  } else {
    const template = formatEnvExample(
      parsed.entries.map((entry) => ({
        key: entry.key,
        value: entry.value,
        secret: isSensitiveKey(entry.key),
      }))
    );
    fs.writeFileSync(outPath, template, "utf8");
  }

  io.stdout(`${style.green("CREATED")} ${outPath} (${Object.keys(parsed.values).length} keys)`);
  return 0;
}

export function runCli(argv: string[], io: CliIO = defaultIO): number {
  const cwd = io.cwd ?? process.cwd();
  const { positionals, flags } = parseArgv(argv);

  if (flags["version"] === true) {
    io.stdout(VERSION);
    return 0;
  }

  const command = positionals[0];
  if (!command || flags["help"] === true) {
    printHelp(io);
    return 0;
  }

  switch (command) {
    case "check":
      return handleCheck(flags, io, cwd);
    case "diff":
      return handleDiff(positionals.slice(1), flags, io, cwd);
    case "scan":
      return handleScan(positionals.slice(1), flags, io, cwd);
    case "init":
      return handleInit(flags, io, cwd);
    default:
      io.stderr(`Error: unknown command "${command}". Run "envguard --help" for usage.`);
      return 2;
  }
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isExecutedDirectly()) {
  process.exitCode = runCli(process.argv.slice(2));
}
