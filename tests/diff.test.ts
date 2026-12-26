import { describe, expect, it } from "vitest";
import { diffEnv } from "../src/diff.js";

describe("diffEnv", () => {
  it("detects added, removed, changed, and unchanged keys and masks sensitive values", () => {
    const left = {
      PORT: "3000",
      LOG_LEVEL: "debug",
      API_SECRET: "dev-secret-12345",
      LEGACY_FLAG: "true",
    };
    const right = {
      PORT: "3000",
      LOG_LEVEL: "info",
      API_SECRET: "prod-secret-99999",
      CDN_URL: "https://cdn.example.com",
    };

    const maskedDiff = diffEnv(left, right);
    expect(maskedDiff.equal).toBe(false);
    expect(maskedDiff.onlyInLeft).toEqual(["LEGACY_FLAG"]);
    expect(maskedDiff.onlyInRight).toEqual(["CDN_URL"]);
    expect(maskedDiff.unchanged).toEqual(["PORT"]);

    const secretChange = maskedDiff.changed.find((c) => c.key === "API_SECRET");
    expect(secretChange?.masked).toBe(true);
    expect(secretChange?.left).not.toContain("dev-secret-12345");
    expect(secretChange?.right).not.toContain("prod-secret-99999");

    const revealedDiff = diffEnv(left, right, { reveal: true });
    const revealedSecret = revealedDiff.changed.find((c) => c.key === "API_SECRET");
    expect(revealedSecret?.masked).toBe(false);
    expect(revealedSecret?.left).toBe("dev-secret-12345");
    expect(revealedSecret?.right).toBe("prod-secret-99999");
  });

  it("reports equal when maps match exactly", () => {
    const diff = diffEnv({ A: "1", B: "2" }, { A: "1", B: "2" });
    expect(diff.equal).toBe(true);
    expect(diff.unchanged).toEqual(["A", "B"]);
  });
});
