import type { E2EConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';

// One compiled app per run: E2E_APP_PATH (.app or .apk) and E2E_APP_ID name it; `--tag` picks its tests.
const appPath = process.env.E2E_APP_PATH;
const bundleId = process.env.E2E_APP_ID;
if (!appPath || !bundleId) throw new Error('set E2E_APP_PATH and E2E_APP_ID');

export default {
  targets: [
    { name: 'ios', engine: mobile({ platform: 'ios', device: process.env.E2E_IOS_DEVICE }), app: { bundleId, appPath } },
    { name: 'android', engine: mobile({ platform: 'android', device: process.env.E2E_ANDROID_DEVICE }), app: { bundleId, appPath } },
  ],
  workers: 1,
  timeout: 120_000,
} satisfies E2EConfig;
