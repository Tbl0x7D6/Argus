const {
  withAppBuildGradle,
  withGradleProperties,
  withAndroidManifest,
  withDangerousMod,
  AndroidConfig,
} = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = (config) => {
  config = withAppBuildGradle(config, (mod) => {
    // React Native headers can embed the builder's home in __FILE__ even
    // after stripping the release libraries.
    const flags = `android.defaultConfig.externalNativeBuild.cmake.cppFlags(
    "-ffile-prefix-map=\${gradle.gradleUserHomeDir.absolutePath}=/gradle",
    "-ffile-prefix-map=\${rootDir.parentFile.absolutePath}=/src"
)`;
    if (!mod.modResults.contents.includes(flags)) mod.modResults.contents += '\n' + flags + '\n';
    // CI signs on a separate runner, without executing Gradle in the signing job.
    if (process.env.ARGUS_UNSIGNED_APK === '1') {
      mod.modResults.contents += '\nandroid.buildTypes.release.signingConfig = null\n';
    }
    return mod;
  });
  config = withGradleProperties(config, (mod) => {
    const key = 'reactNativeArchitectures';
    mod.modResults = mod.modResults.filter((entry) => entry.key !== key);
    mod.modResults.push({ type: 'property', key, value: 'arm64-v8a,x86_64' });
    return mod;
  });
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:networkSecurityConfig'] = '@xml/argus_network';
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, 'argus_network.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`,
      );
      return mod;
    },
  ]);
};
