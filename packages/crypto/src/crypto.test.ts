import { describe, expect, it } from "vitest";
import { generateKeyPair, isValidPublicKey, open, openJson, seal, sealJson, unwrapPrivateKey, wrapPrivateKey } from "./index";

describe("e2ee", () => {
  it("seals to a public key and only the matching private key opens it", async () => {
    const a = await generateKeyPair();
    const b = await generateKeyPair();
    expect(isValidPublicKey(a.publicKey)).toBe(true);
    const c = await seal("hello বাংলা 🔔", a.publicKey);
    expect(await open(c, a.publicKey, a.privateKey)).toBe("hello বাংলা 🔔");
    await expect(open(c, b.publicKey, b.privateKey)).rejects.toThrow();
  });

  it("detects tampering", async () => {
    const a = await generateKeyPair();
    const c = await seal("x", a.publicKey);
    const bad = c.slice(0, 10) + (c[10] === "A" ? "B" : "A") + c.slice(11);
    await expect(open(bad, a.publicKey, a.privateKey)).rejects.toThrow();
  });

  it("round-trips JSON", async () => {
    const a = await generateKeyPair();
    const c = await sealJson({ title: "t", n: 1 }, a.publicKey);
    expect(await openJson(c, a.publicKey, a.privateKey)).toEqual({ title: "t", n: 1 });
  });

  it("rejects an invalid recipient key", async () => {
    await expect(seal("x", "short")).rejects.toThrow();
  });

  it("wraps and unwraps a private key with a passphrase", async () => {
    const a = await generateKeyPair();
    const blob = await wrapPrivateKey(a.privateKey, "correct horse battery staple");
    expect(await unwrapPrivateKey(blob, "correct horse battery staple")).toBe(a.privateKey);
    await expect(unwrapPrivateKey(blob, "wrong")).rejects.toThrow();
  }, 30_000);
});
