export type VarType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "url"
  | "email"
  | "port"
  | "json"
  | "enum";

export interface EnvEntry {
  key: string;
  value: string;
  rawValue: string;
  line: number;
  quoted: "single" | "double" | "backtick" | null;
}

export interface DuplicateKey {
  key: string;
  lines: number[];
}

export interface ParsedEnv {
  entries: EnvEntry[];
  values: Record<string, string>;
  duplicates: DuplicateKey[];
  errors: Array<{ line: number; message: string }>;
}

export interface ParseOptions {
  expand?: boolean;
  baseEnv?: Record<string, string | undefined>;
}

export interface VarRule {
  type?: VarType;
  required?: boolean;
  default?: string | number | boolean;
  description?: string;
  example?: string;
  values?: string[];
  pattern?: string;
  min?: number;
  max?: number;
  secret?: boolean;
  allowEmpty?: boolean;
}

export interface EnvSchema {
  $schema?: string;
  strict?: boolean;
  variables: Record<string, VarRule>;
}

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
  key: string;
  code:
    | "MISSING_REQUIRED"
    | "EMPTY_VALUE"
    | "INVALID_TYPE"
    | "OUT_OF_RANGE"
    | "PATTERN_MISMATCH"
    | "INVALID_ENUM"
    | "UNKNOWN_KEY"
    | "DUPLICATE_KEY"
    | "INVALID_SCHEMA";
  severity: IssueSeverity;
  message: string;
  line?: number;
}

export interface ValidationOptions {
  strict?: boolean;
  duplicates?: DuplicateKey[];
  lines?: Record<string, number>;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  values: Record<string, unknown>;
}

export interface DiffChange {
  key: string;
  left: string;
  right: string;
  masked: boolean;
}

export interface DiffResult {
  onlyInLeft: string[];
  onlyInRight: string[];
  changed: DiffChange[];
  unchanged: string[];
  equal: boolean;
}

export interface DiffOptions {
  reveal?: boolean;
}

export type SecretSeverity = "high" | "medium";

export interface SecretFinding {
  file: string;
  line: number;
  ruleId: string;
  ruleName: string;
  severity: SecretSeverity;
  match: string;
}

export interface ScanOptions {
  ignoreDirs?: string[];
  ignoreExtensions?: string[];
  maxFileSizeBytes?: number;
}

export interface ScanResult {
  filesScanned: number;
  findings: SecretFinding[];
}
