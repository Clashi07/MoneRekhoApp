import assert from "node:assert/strict";
import { test } from "node:test";
import { dhakaDate, lunchNotification, readLunchPage, visibleText } from "./page.mjs";

// Shapes taken from the real employee page (21 Nov 2026 screenshot). The menu markup is a stand-in:
// only its text matters to the reader.
const shell = (card) => `<!DOCTYPE html><html><head><style>.x{}</style><script>self.__next_f.push([1,"Today's lunch secret rsc"])</script></head>
<body><nav><a>Today</a><a>Parties</a><a>Money</a></nav>
<main><h1>Today&#x27;s lunch</h1><p>21 Nov 2026</p><section>${card}</section></main></body></html>`;

test("no menu yet", () => {
  const html = shell(`<img alt=""/><p>No menu published yet. Check back once the kitchen list is in.</p>`);
  assert.deepEqual(readLunchPage(html, "https://khabo-ki.vercel.app/employee"), { state: "none" });
});

test("menu is up: summary is the card text, not nav or scripts", () => {
  const html = shell(`<div><h3>beef + khichuri</h3><button>Pick</button></div><div><h3>Chicken + khichuri</h3><button>Pick</button></div><p>Ordering closes 11:30</p>`);
  const r = readLunchPage(html, "https://khabo-ki.vercel.app/employee");
  assert.equal(r.state, "menu");
  assert.match(r.summary, /beef \+ khichuri/);
  assert.match(r.summary, /Chicken \+ khichuri/);
  assert.doesNotMatch(r.summary, /Parties|21 Nov 2026|secret rsc/);
});

test("redirected to login / login form / unknown page are never read as a menu", () => {
  assert.deepEqual(readLunchPage("<html></html>", "https://khabo-ki.vercel.app/login"), { state: "login" });
  assert.deepEqual(readLunchPage("<form><input type=password><button>Sign in</button></form>password"), { state: "login" });
  assert.equal(readLunchPage("<h1>500 Internal error</h1>").state, "unknown");
});

test("visible text drops script contents and decodes entities", () => {
  assert.equal(visibleText("<p>a &amp; b</p><script>evil()</script><p>it&#x27;s</p>"), "a & b\nit's");
});

test("one dedupe key per Dhaka day", () => {
  // 20:00 UTC on the 20th is already the 21st in Dhaka (UTC+6).
  assert.equal(dhakaDate(new Date("2026-11-20T20:00:00Z")), "2026-11-21");
  const n = lunchNotification("beef + khichuri", "2026-11-21");
  assert.equal(n.dedupeKey, "khaboki:2026-11-21:menu");
  assert.equal(n.url, "https://khabo-ki.vercel.app/employee");
});
