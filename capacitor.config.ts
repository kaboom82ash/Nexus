import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.kaboom82ash.nexus',
  appName: 'Nexus',
  webDir: 'dist',
  backgroundColor: '#0b0d12',
  ios: {
    // The page handles safe areas itself with env(safe-area-inset-*).
    contentInset: 'never',
  },
}

export default config
