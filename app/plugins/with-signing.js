const { withXcodeProject, withAppBuildGradle } = require('expo/config-plugins');

/**
 * Store signing, from the environment and only in CI. On iPhone the profile
 * must go on the app target alone: given to xcodebuild for the whole
 * workspace it also lands on the CocoaPods targets, which refuse it.
 */
const ios = config => withXcodeProject(config, cfg => {
  const { APPLE_TEAM_ID: team, PROFILE_UUID: profile } = process.env;
  if (!team || !profile) return cfg;
  const list = cfg.modResults.pbxXCBuildConfigurationSection();
  for (const c of Object.values(list)) {
    if (!c.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER) continue;
    Object.assign(c.buildSettings, { CODE_SIGN_STYLE: 'Manual', DEVELOPMENT_TEAM: team, PROVISIONING_PROFILE_SPECIFIER: `"${profile}"`, CODE_SIGN_IDENTITY: '"Apple Distribution"', '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"': '"Apple Distribution"' });
  }
  return cfg;
});

/** With no keystore the template's debug key signs the build: fine for a test phone, refused by Play. */
const android = config => withAppBuildGradle(config, cfg => {
  const from = 'signingConfigs {\n';
  const release = /(release \{[\s\S]*?signingConfig )signingConfigs\.debug/;
  if (!cfg.modResults.contents.includes(from) || !release.test(cfg.modResults.contents)) throw new Error('with-signing: the Android template changed; update app/plugins/with-signing.js');
  cfg.modResults.contents = cfg.modResults.contents
    .replace(from, `${from}        release {
            if (System.getenv('JK_KEYSTORE_FILE')) {
                storeFile file(System.getenv('JK_KEYSTORE_FILE'))
                storePassword System.getenv('JK_KEYSTORE_PASSWORD')
                keyAlias System.getenv('JK_KEY_ALIAS') ?: 'jk-release'
                keyPassword System.getenv('JK_KEYSTORE_PASSWORD')
            }
        }
`)
    .replace(/(buildTypes \{[\s\S]*?release \{[\s\S]*?signingConfig )signingConfigs\.debug/, "$1(System.getenv('JK_KEYSTORE_FILE') ? signingConfigs.release : signingConfigs.debug)");
  return cfg;
});
module.exports = config => android(ios(config));
