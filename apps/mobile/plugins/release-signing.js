/**
 * Signs release builds with YOUR key (never the public React Native debug key).
 * The key + passwords live outside the repo, in ~/.gradle/gradle.properties:
 *   MONEREKHO_STORE_FILE, MONEREKHO_STORE_PASSWORD, MONEREKHO_KEY_ALIAS, MONEREKHO_KEY_PASSWORD
 * If they are missing the build FAILS instead of silently falling back to the debug key.
 */
const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = (config) =>
  withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes("MONEREKHO_STORE_FILE")) return c;

    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        release {
            if (!project.hasProperty('MONEREKHO_STORE_FILE')) {
                throw new GradleException('Release signing key not configured (see apps/mobile/plugins/release-signing.js)')
            }
            storeFile file(MONEREKHO_STORE_FILE)
            storePassword MONEREKHO_STORE_PASSWORD
            keyAlias MONEREKHO_KEY_ALIAS
            keyPassword MONEREKHO_KEY_PASSWORD
        }`,
    );
    // Only the release buildType: point it at the release key.
    g = g.replace(/(release\s*\{[^}]*?)signingConfig signingConfigs\.debug/, "$1signingConfig signingConfigs.release");
    c.modResults.contents = g;
    return c;
  });
