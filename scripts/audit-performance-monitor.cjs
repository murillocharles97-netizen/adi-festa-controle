'use strict';

const assert = require('node:assert/strict');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');
const { assetServer, launch, listen, setup } = require('./performance-lab-helpers.cjs');

const route = '/tests/performance-monitor.html';
const server = assetServer(file => file === route ? routeFixture : null);

async function main() {
  const origin = await listen(server), browser = await launch();
  try {
    for (const width of [360, 390, 412, 768, 1366]) for (const theme of ['light', 'dark']) {
      const context = await browser.createBrowserContext(), page = await context.newPage();
      const errors = [], remote = [];
      try {
        await setup(page, { mobile: width < 768, theme, allowed: [origin] });
        await page.setViewport({ ...page.viewport(), width });
        await page.evaluateOnNewDocument(theme => localStorage.setItem('veconi-theme', theme), theme);
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => {
          if (!request.url().startsWith(origin + '/') && /^https?:/.test(request.url()))
            remote.push(request.resourceType());
        });
        await page.goto(origin + route + '?visual=inicio&volume=small', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio');
        const initial = await page.evaluate(() => ({
          inactive: !VeconiPerformance.active(), denied: !TeamAccess.canRoute('performance'),
        }));
        assert.deepEqual(initial, { inactive: true, denied: true });
        await page.evaluate(() => {
          window.DeviceManagement = { ...window.DeviceManagement, canAdmin: () => true };
          Router.ir('performance');
        });
        await page.waitForSelector('#app [data-perf-start]');
        assert.equal(await page.$eval('#app', app => app.scrollWidth <= app.clientWidth + 1), true);
        const before = remote.length;
        await page.click('[data-perf-start]');
        await page.evaluate(() => Router.ir('clientes'));
        await page.waitForSelector('#app[data-route="clientes"]');
        await page.setOfflineMode(true);
        await page.evaluate(() => Router.ir('vender'));
        await page.waitForSelector('#app[data-route="vender"]');
        await page.evaluate(() => Router.ir('performance'));
        await page.waitForSelector('#app [data-perf-stop]');
        await page.click('[data-perf-stop]');
        const report = await page.evaluate(() => JSON.parse(VeconiPerformance.exportReport()));
        assert.equal(report.connection.online, 1);
        assert.equal(report.connection.offline, 1);
        assert.equal(report.series['route.useful:clientes'].count, 1);
        assert.equal(report.series['view.render:vender'].count, 1);
        assert.equal(remote.length, before);
        assert.deepEqual(errors, []);
        console.log(width, theme, 'OK');
      } finally { await context.close(); }
    }
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
