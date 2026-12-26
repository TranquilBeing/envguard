export { diffEnv } from "./diff.js";
export { formatEnvExample, parseEnv } from "./parser.js";
export { scanPathForSecrets, scanTextForSecrets, shannonEntropy } from "./scanner.js";
export { inferSchemaFromEnv, isSensitiveKey, maskValue, validateEnv } from "./validator.js";
export type {
  DiffChange,
  DiffOptions,
  DiffResult,
  DuplicateKey,
  EnvEntry,
  EnvSchema,
  IssueSeverity,
  ParsedEnv,
  ParseOptions,
  ScanOptions,
  ScanResult,
  SecretFinding,
  SecretSeverity,
  ValidationIssue,
  ValidationOptions,
  ValidationResult,
  VarRule,
  VarType,
} from "./types.js";
