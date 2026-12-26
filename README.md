# envguard

Zero-dependency TypeScript CLI and Node.js library to validate `.env` files against typed schemas, safely diff environment configs without leaking secrets, scan repositories for hardcoded credentials, and scaffold `.env.example` templates.

## Features

- **Typed `.env` schema validation** — checks `string`, `number`, `integer`, `boolean`, `url`, `email`, `port`, `json`, and `enum` values, regex patterns, numeric/length bounds, defaults, duplicate keys, and `--strict` unknown-key rejection.
- **`.env.example` parity checks** — validate directly against `.env.example` without maintaining a separate JSON schema.
- **Secret-safe environment diffs** — compares any two `.env` files while automatically masking sensitive keys (`*SECRET*`, `*TOKEN*`, `*KEY*`, `*PASSWORD*`, `*DSN*`) unless `--reveal` is passed.
- **Hardcoded secret scanner** — scans files and directories for provider keys (AWS, GitHub, Stripe, Slack, PEM private keys, JWTs) and high-entropy secret assignments, with placeholder filtering and inline `envguard-ignore` support.
- **Schema & template scaffolding** — infer a starter `envguard.schema.json` or clean `.env.example` from an existing `.env` file.
- **CI-friendly** — deterministic exit codes (`0` pass, `1` validation/diff/finding failure, `2` usage/IO error) and `--json` output on every command.

## Quick Start

```bash
npm install
npm run build
node dist/cli.js --help
```

Or install globally / link locally:

```bash
npm link
envguard --help
```

## CLI Usage

### Validate `.env` against a schema

```bash
envguard check --env .env --schema envguard.schema.json --strict
```

Validate against `.env.example`:

```bash
envguard check --env .env --example .env.example --expand
```

Example `envguard.schema.json`:

```json
{
  "strict": true,
  "variables": {
    "NODE_ENV": {
      "type": "enum",
      "values": ["development", "test", "production"]
    },
    "PORT": {
      "type": "port",
      "default": 3000
    },
    "DATABASE_URL": {
      "type": "url",
      "secret": true
    },
    "DEBUG": {
      "type": "boolean",
      "required": false
    }
  }
}
```

### Diff two environment files

```bash
envguard diff .env.staging .env.production
envguard diff .env.staging .env.production --reveal --json
```

### Scan for hardcoded secrets

```bash
envguard scan .
envguard scan ./src --ignore fixtures,mocks --json
```

Suppress an intentional test fixture on a single line with `// envguard-ignore`.

### Scaffold a schema or `.env.example`

```bash
envguard init --env .env --format schema
envguard init --env .env --format example --out .env.example
```

## Programmatic API

```ts
import { parseEnv, validateEnv, diffEnv, scanTextForSecrets } from "envguard";

const parsed = parseEnv("PORT=8080\nDEBUG=true\n");
const result = validateEnv(parsed.values, {
  variables: {
    PORT: { type: "port" },
    DEBUG: { type: "boolean" },
  },
});

console.log(result.valid, result.values); // true { PORT: 8080, DEBUG: true }
```

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

## License

MIT © [Yohan K (@TranquilBeing)](./LICENSE)
