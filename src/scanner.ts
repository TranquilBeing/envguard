import fs from "node:fs";
import path from "node:path";
import type { ScanOptions, ScanResult, SecretFinding, SecretSeverity } from "./types.js";
import { maskValue } from "./validator.js";

interface SecretRule {
  id: string;
  name: string;
  severity: SecretSeverity;
  pattern: RegExp;
  captureGroup?: number;
}

const DEFAULT_IGNORE_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".cache",
  "vendor",
]);

const DEFAULT_IGNORE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp4",
  ".mp3",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".lock",
]);

const PLACEHOLDER_PATTERNS = [
  /^your[_-]/i,
  /^replace[_-]/i,
  /^change[_-]?me/i,
  /^example/i,
  /^dummy/i,
  /^sample/i,
  /^placeholder/i,
  /^fake[_-]/i,
  /^test[_-]?key/i,
  /^<.*>$/,
  /^\$\{.*\}$/,
  /^x{4,}$/i,
  /^\*{4,}$/,
  /^0{8,}$/,
];

const SECRET_RULES: SecretRule[] = [
  {
    id: "aws-access-key",
    name: "AWS Access Key ID",
    severity: "high",
    pattern: /\b(AKIA[0-9A-Z]{16})\b/g,
    captureGroup: 1,
  },
  {
    id: "github-token",
    name: "GitHub Personal Access Token",
    severity: "high",
    pattern: /\b(gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    captureGroup: 1,
  },
  {
    id: "stripe-live-key",
    name: "Stripe Live Secret Key",
    severity: "high",
    pattern: /\b((?:sk|rk)_live_[A-Za-z0-9]{20,})\b/g,
    captureGroup: 1,
  },
  {
    id: "slack-token",
    name: "Slack API Token",
    severity: "high",
    pattern: /\b(xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
    captureGroup: 1,
  },
  {
    id: "private-key-pem",
    name: "Private Key Block",
    severity: "high",
    pattern: /(-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----)/g,
    captureGroup: 1,
  },
  {
    id: "jwt-token",
    name: "Hardcoded JWT",
    severity: "medium",
    pattern: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    captureGroup: 1,
  },
  {
    id: "generic-secret-assignment",
    name: "Hardcoded Secret Assignment",
    severity: "medium",
    pattern:
      /(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|db[_-]?password|password)\s*[:=]\s*["']([^"'\s]{12,})["']/gi,
    captureGroup: 1,
  },
];

export function shannonEntropy(input: string): number {
  if (input.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Scan raw text content line by line for potential hardcoded secrets.
 * Lines containing `envguard-ignore` are skipped.
 */
export function scanTextForSecrets(content: string, filePath: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.includes("envguard-ignore")) {
      continue;
    }

    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0;
      let match: RegExpExecArray | null = rule.pattern.exec(line);
      while (match !== null) {
        const candidate = match[rule.captureGroup ?? 0] ?? match[0];

        const skipGenericLowEntropy =
          rule.id === "generic-secret-assignment" &&
          (isPlaceholder(candidate) || shannonEntropy(candidate) < 2.6);

        if (!skipGenericLowEntropy && !isPlaceholder(candidate)) {
          findings.push({
            file: filePath,
            line: i + 1,
            ruleId: rule.id,
            ruleName: rule.name,
            severity: rule.severity,
            match: maskValue(candidate),
          });
        }

        if (match.index === rule.pattern.lastIndex) {
          rule.pattern.lastIndex += 1;
        }
        match = rule.pattern.exec(line);
      }
    }
  }

  return findings;
}

/**
 * Recursively scan a file or directory for hardcoded secrets.
 */
export function scanPathForSecrets(targetPath: string, options: ScanOptions = {}): ScanResult {
  const ignoreDirs = new Set([
    ...DEFAULT_IGNORE_DIRS,
    ...(options.ignoreDirs ?? []),
  ]);
  const ignoreExts = new Set([
    ...DEFAULT_IGNORE_EXTENSIONS,
    ...(options.ignoreExtensions ?? []),
  ]);
  const maxFileSize = options.maxFileSizeBytes ?? 512 * 1024;

  const findings: SecretFinding[] = [];
  let filesScanned = 0;

  function visit(currentPath: string): void {
    const stat = fs.statSync(currentPath);

    if (stat.isDirectory()) {
      const entries = fs.readdirSync(currentPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && ignoreDirs.has(entry.name)) {
          continue;
        }
        visit(path.join(currentPath, entry.name));
      }
      return;
    }

    if (!stat.isFile() || stat.size > maxFileSize) {
      return;
    }

    const ext = path.extname(currentPath).toLowerCase();
    if (ignoreExts.has(ext)) {
      return;
    }

    const buffer = fs.readFileSync(currentPath);
    if (buffer.includes(0)) {
      return; // skip binary files
    }

    filesScanned += 1;
    const text = buffer.toString("utf8");
    const rel = path.relative(process.cwd(), currentPath) || path.basename(currentPath);
    findings.push(...scanTextForSecrets(text, rel));
  }

  visit(path.resolve(targetPath));
  return { filesScanned, findings };
}
