const {
  withAndroidManifest,
  withAppBuildGradle,
  withGradleProperties,
} = require('expo/config-plugins');

/**
 * Local Expo config plugin for M Bots Mobile:
 * 1. Enables cleartext HTTP/WebSocket so private LAN Wi-Fi and Tailscale routes
 *    (`ws://192.168.x.x:48164/ws/mobile`) connect cleanly on Android 9-16.
 *    All session traffic over /ws/mobile is end-to-end encrypted with X25519 + ChaCha20-HMAC-SHA256.
 * 2. Pins native Android builds to arm64-v8a so the release APK stays lean (< 45 MB budget).
 * 3. Pins CMake 3.31.6 (ships longPathAware Ninja 1.12+) so Windows New Architecture builds
 *    handle deep node_modules paths cleanly without hitting Win32 260-char MAX_PATH limits.
 */
module.exports = function withMbotsAndroidConfig(config) {
  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return mod;
  });

  config = withGradleProperties(config, (mod) => {
    const props = mod.modResults;
    const setProp = (key, value) => {
      const existing = props.find((p) => p.type === 'property' && p.key === key);
      if (existing) {
        existing.value = value;
      } else {
        props.push({ type: 'property', key, value });
      }
    };
    setProp('reactNativeArchitectures', 'arm64-v8a');
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('version "3.31.6"')) {
      mod.modResults.contents = contents.replace(
        /namespace\s+'com\.mbots\.mobile'/,
        (match) =>
          `${match}\n    externalNativeBuild {\n        cmake {\n            version "3.31.6"\n        }\n    }`,
      );
    }
    return mod;
  });

  return config;
};
