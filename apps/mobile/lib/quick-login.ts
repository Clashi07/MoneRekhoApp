/**
 * One-tap login for a shared account. The credentials are NOT in git: they come from lib/quick-login.local.ts
 * (gitignored, `export default { email, password }`). Without that file this is null and the app shows the
 * normal email + password form.
 *
 * Anyone who has the APK can read these credentials back out of it, so use an account that is only for
 * this (lunch notices and alarms), never one you reuse elsewhere.
 */
export type QuickLogin = { email: string; password: string };

function load(): QuickLogin | null {
  try {
    // Optional on purpose: Metro leaves a require() inside try/catch alone when the file does not exist.
    const mod = require("./quick-login.local") as { default?: QuickLogin };
    const q = mod.default;
    return q?.email && q?.password ? q : null;
  } catch {
    return null;
  }
}

export const QUICK_LOGIN: QuickLogin | null = load();
