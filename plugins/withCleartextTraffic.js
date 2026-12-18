const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Config plugin do Expo para permitir requisições HTTP locais (ex.: http://192.168.x.x
 * e http://amazcare.local) no APK Android 9+ (cleartext traffic).
 */
module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application) {
      application.$ = application.$ || {};
      application.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });
};
