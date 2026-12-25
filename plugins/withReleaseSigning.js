// Expo config plugin: sign release builds with keystore/upload.keystore using
// keystore/keystore.properties (both gitignored). Falls back to debug signing if absent.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// serverless-bingo release signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (g.includes(MARKER)) return cfg;
    const loader = `
${MARKER}
def sbKeystorePropsFile = rootProject.file("../keystore/keystore.properties")
def sbKeystoreProps = new Properties()
if (sbKeystorePropsFile.exists()) { sbKeystorePropsFile.withInputStream { sbKeystoreProps.load(it) } }
`;
    g = g.replace(/android\s*\{/, `${loader}\nandroid {`);
    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        release {
            if (sbKeystorePropsFile.exists()) {
                storeFile rootProject.file("../keystore/" + sbKeystoreProps['storeFile'])
                storePassword sbKeystoreProps['storePassword']
                keyAlias sbKeystoreProps['keyAlias']
                keyPassword sbKeystoreProps['keyPassword']
            }
        }`,
    );
    // Point the release build type at the release signing config when available.
    g = g.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig sbKeystorePropsFile.exists() ? signingConfigs.release : signingConfigs.debug`,
    );
    cfg.modResults.contents = g;
    return cfg;
  });
};
