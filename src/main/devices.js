'use strict';
// Device types a profile can use. This works like "device mode" in browser developer
// tools: user agent, client hints, screen size and touch. It does not alter hardware
// signals such as canvas, WebGL, audio or fonts.
const major = (process.versions.chrome || '140.0.0.0').split('.')[0];
const chrome = (os, mobile = '') =>
  `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 ${mobile}Safari/537.36`;
const hints = (platform, platformVersion, mobile, model = '') => ({
  brands: [{ brand: 'Chromium', version: major }, { brand: 'Not_A Brand', version: '99' }],
  fullVersion: `${major}.0.0.0`,
  platform, platformVersion, mobile, model,
  architecture: mobile ? '' : 'x86', bitness: mobile ? '' : '64', wow64: false,
});

const DEVICES = {
  mac: { kind: 'mac', skin: 'mac', label: 'Mac', ua: chrome('Macintosh; Intel Mac OS X 10_15_7') },
  windows: {
    kind: 'windows', skin: 'windows', label: 'Windows PC',
    ua: chrome('Windows NT 10.0; Win64; x64'), hints: hints('Windows', '15.0.0', false),
  },
  iphone: {
    kind: 'phone', skin: 'ios', label: 'iPhone',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
    screen: [393, 852], top: 54, bottom: 98, dpr: 3,
  },
  pixel: {
    kind: 'phone', skin: 'android', label: 'Google Pixel',
    ua: chrome('Linux; Android 10; K', 'Mobile '), hints: hints('Android', '15.0.0', true, 'Pixel 9'),
    screen: [412, 915], top: 92, bottom: 24, dpr: 2.625,
  },
  galaxy: {
    kind: 'phone', skin: 'android', label: 'Samsung Galaxy',
    ua: chrome('Linux; Android 10; K', 'Mobile '), hints: hints('Android', '15.0.0', true, 'SM-S931B'),
    screen: [360, 780], top: 92, bottom: 24, dpr: 3,
  },
};
const getDevice = (id) => DEVICES[id] || DEVICES.mac;

async function applyDevice(wc, device, scale = 1) {
  if (!device.hints && !device.screen && !wc.debugger.isAttached()) return; // a Mac profile needs nothing beyond the session user agent
  const dbg = wc.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');
  const send = (m, p) => dbg.sendCommand(m, p);
  await send('Emulation.setUserAgentOverride', {
    userAgent: device.ua, ...(device.hints ? { userAgentMetadata: device.hints } : {}),
  });
  if (!device.screen) {
    await send('Emulation.clearDeviceMetricsOverride');
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.setEmitTouchEventsForMouse', { enabled: false });
  } else {
    const [width] = device.screen, height = device.screen[1] - device.top - device.bottom; // the rest is the phone browser's own bars
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: device.dpr, mobile: true, scale,
      screenWidth: device.screen[0], screenHeight: device.screen[1],
      screenOrientation: { type: 'portraitPrimary', angle: 0 },
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  }
}
module.exports = { DEVICES, getDevice, applyDevice };
