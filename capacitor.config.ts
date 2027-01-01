import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.acapo.pos',
  appName: 'Acapo POS',
  webDir: 'out',
  plugins: {
    SystemBars: { initialViewportFitValueHint: 'cover' },
  },
};

export default config;
