import { describe, expect, it } from "vitest";
import { scanTextForSecrets, shannonEntropy } from "../src/scanner.js";

describe("scanTextForSecrets", () => {
  it("detects common provider tokens and private keys while masking matches", () => {
    const fakeAws = ["AKIA", "0123456789ABCDEF"].join("");
    const fakeGh = ["ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
    const fakeStripe = ["sk", "_live_", "9876543210abcdefghij1234"].join("");
    const fakePem = ["-----BEGIN ", "RSA PRIVATE KEY-----"].join("");

    const sample = [
      `const awsKey = "${fakeAws}";`,
      `const ghToken = "${fakeGh}";`,
      `const stripe = "${fakeStripe}";`,
      fakePem,
    ].join("\n");

    const findings = scanTextForSecrets(sample, "config.ts");
    const ids = findings.map((f) => f.ruleId);

    expect(ids).toContain("aws-access-key");
    expect(ids).toContain("github-token");
    expect(ids).toContain("stripe-live-key");
    expect(ids).toContain("private-key-pem");

    for (const finding of findings) {
      expect(finding.match).not.toBe(fakeAws);
      expect(finding.match).not.toBe(fakeGh);
      expect(finding.match).not.toBe(fakeStripe);
    }
  });

  it("ignores placeholders and lines annotated with envguard-ignore", () => {
    const fakeAws = ["AKIA", "0123456789ABCDEF"].join("");
    const sample = [
      'const api_key = "your_api_key_here";',
      'const db_password = "changeme_in_prod";',
      `const allowedFixture = "${fakeAws}"; // envguard-ignore`,
    ].join("\n");

    const findings = scanTextForSecrets(sample, "example.ts");
    expect(findings).toEqual([]);
  });

  it("calculates Shannon entropy accurately", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaaaaaaaa")).toBe(0);
    expect(shannonEntropy("aB3$x9QpL2mN7vK1")).toBeGreaterThan(3.5);
  });
});
