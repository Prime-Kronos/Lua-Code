import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.yupikx.cinema',
  appName: 'Юпикс',
  webDir: 'web',
  server: {
    url: 'https://yupikx-library.onrender.com/?yxapp=1',
    cleartext: false,
    allowNavigation: ['yupikx-library.onrender.com', '*.onrender.com', 't.me', '*.telegram.org']
  },
  android: {
    allowMixedContent: false,
    captureInput: true
  },
  ios: {
    contentInset: 'automatic',
    scrollEnabled: true
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1600,
      launchAutoHide: true,
      backgroundColor: '#080808',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
      splashFullScreen: true,
      splashImmersive: false
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#080808',
      overlaysWebView: false
    }
  }
};

export default config;
