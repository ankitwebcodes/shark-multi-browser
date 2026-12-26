// Builds the desktop app. Run it on (or for) any platform:
//   node build/package.mjs mac   arm64|x64     -> dist/Shark Browser-darwin-<arch>/Shark Browser.app
//   node build/package.mjs win   x64|arm64     -> dist/Shark Browser-win32-<arch>/   (contains Shark Browser.exe)
//   node build/package.mjs linux x64|arm64     -> dist/Shark Browser-linux-<arch>/
// For a Mac build, set RCODESIGN to the path of `rcodesign` so the app gets the local
// ("ad hoc") signature Apple Silicon needs. On a real Mac with Xcode you can instead
// sign with Apple's `codesign`; see README.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const TARGETS = {
  mac:   { platform: 'darwin', icon: 'build/icon.icns' },
  win:   { platform: 'win32',  icon: 'build/icon.ico'  },
  linux: { platform: 'linux',  icon: 'build/icon.icns' },
};
const which = process.argv[2] || 'mac';
const target = TARGETS[which] || TARGETS[{ darwin: 'mac', win32: 'win' }[which] || which] || TARGETS.mac;
const arch = process.argv[3] || (process.arch === 'arm64' ? 'arm64' : 'x64');

const [dir] = await packager({
  dir: '.', out: 'dist', overwrite: true,
  platform: target.platform, arch, icon: target.icon, asar: true, prune: true,
  appBundleId: 'com.sharkbrowser.app', appCategoryType: 'public.app-category.productivity',
  ignore: [/^\/(dist|test|build)($|\/)/],
  extendInfo: {
    NSCameraUsageDescription: 'Websites you allow can use the camera.',
    NSMicrophoneUsageDescription: 'Websites you allow can use the microphone.',
  },
});

if (target.platform === 'darwin') {
  if (process.env.RCODESIGN) {
    execFileSync(process.env.RCODESIGN, ['sign', path.join(dir, 'Shark Browser.app')], { stdio: ['ignore', 'ignore', 'inherit'] });
  } else {
    console.log('No RCODESIGN set: skipping ad-hoc signing. On a real Mac run:');
    console.log(`  codesign --force --deep -s - "${path.join(dir, 'Shark Browser.app')}"`);
  }
}
console.log(dir);
