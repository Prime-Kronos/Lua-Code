import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.yupikx.cinema',
  appName: 'Юпикс',
  webDir: 'web',
  server: {
    // Keep the first release visually identical to the live Yupikx website.
    // The existing Render origin also preserves relative API requests and sessions.
    url: 'https://yupikx-library.onrender.com',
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
  }
};

export default config;
