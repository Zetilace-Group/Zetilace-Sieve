import { SCHEMA_VERSION } from "@zetilace/sieve-graph/schema";
import { describe, expect, it } from "vitest";

describe("schema contract", () => {
  it("pins schemaVersion to 1.0.0", () => {
    expect(SCHEMA_VERSION).toBe("1.0.0");
  });
});
