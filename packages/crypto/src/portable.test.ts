import nodeCrypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateKeyPair as sodiumKeyPair, open as sodiumOpen, seal as sodiumSeal } from "./index";
import * as js from "./portable";

const rng = (n: number) => new Uint8Array(nodeCrypto.randomBytes(n));

describe("portable (pure-JS) sealed box is byte-compatible with libsodium", () => {
  it("opens what libsodium sealed (this is the phone reading the server's push)", async () => {
    for (const msg of ["hello", "বাংলা 🔔 notification", "", "x".repeat(2000)]) {
      const kp = js.generateKeyPair(rng); // device key made by the JS implementation
      const sealed = await sodiumSeal(msg, kp.publicKey); // server seals with libsodium
      expect(js.open(sealed, kp.publicKey, kp.privateKey)).toBe(msg);
    }
  });

  it("libsodium opens what the JS implementation sealed", async () => {
    const kp = await sodiumKeyPair();
    const sealed = js.seal("round trip ✅", kp.publicKey, rng);
    expect(await sodiumOpen(sealed, kp.publicKey, kp.privateKey)).toBe("round trip ✅");
  });

  it("a libsodium-generated key works in JS and vice versa (same X25519 keys)", async () => {
    const a = await sodiumKeyPair();
    const sealed = await sodiumSeal("k", a.publicKey);
    expect(js.open(sealed, a.publicKey, a.privateKey)).toBe("k");
    const b = js.generateKeyPair(rng);
    expect(await sodiumOpen(await sodiumSeal("j", b.publicKey), b.publicKey, b.privateKey)).toBe("j");
  });

  it("rejects the wrong key and tampering", async () => {
    const a = js.generateKeyPair(rng);
    const b = js.generateKeyPair(rng);
    const sealed = await sodiumSeal("secret", a.publicKey);
    expect(() => js.open(sealed, b.publicKey, b.privateKey)).toThrow();
    const bad = sealed.slice(0, 50) + (sealed[50] === "A" ? "B" : "A") + sealed.slice(51);
    expect(() => js.open(bad, a.publicKey, a.privateKey)).toThrow();
    expect(() => js.open("short", a.publicKey, a.privateKey)).toThrow();
  });

  it("base64url helpers round-trip every length and reject junk", () => {
    for (let n = 0; n < 70; n++) {
      const b = rng(n);
      const s = js.toBase64Url(b);
      expect(s).toBe(Buffer.from(b).toString("base64url")); // identical to node, no padding
      expect(Array.from(js.fromBase64Url(s))).toEqual(Array.from(b));
    }
    expect(() => js.fromBase64Url("a+b/")).toThrow(); // standard alphabet is not base64url
    expect(() => js.fromBase64Url("a")).toThrow();
  });

  it("produces valid public keys for the shared schema", () => {
    expect(js.generateKeyPair(rng).publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
