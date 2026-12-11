import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySignature } from "../src/webhook/signature.js";

const body = Buffer.from('{"a":1}');
const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");

describe("verifySignature", () => {
  it("accepts a valid signature", () => expect(verifySignature("s3cret", body, sig)).toBe(true));
  it("rejects a wrong secret", () => expect(verifySignature("other", body, sig)).toBe(false));
  it("rejects a tampered body", () => expect(verifySignature("s3cret", Buffer.from('{"a":2}'), sig)).toBe(false));
  it("rejects missing, malformed or short headers", () => {
    expect(verifySignature("s3cret", body, undefined)).toBe(false);
    expect(verifySignature("s3cret", body, "sha1=abc")).toBe(false);
    expect(verifySignature("s3cret", body, "sha256=abcd")).toBe(false);
    expect(verifySignature("s3cret", body, "sha256=zz")).toBe(false);
  });
});
