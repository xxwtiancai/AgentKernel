// Run with the same @playwright/test installation as the CLI under test.
const { test, expect } = require(process.env.AK_PW_MODULE);
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

test.describe.configure({ mode: 'parallel' });
if (process.env.AK_BROWSER) {
  test.use({ launchOptions: { executablePath: process.env.AK_BROWSER } });
}

async function record(i, info, work) {
  const start = process.hrtime.bigint();
  await work();
  await new Promise(resolve => setTimeout(resolve, 250));
  const end = process.hrtime.bigint();
  writeFileSync(join(process.env.AK_SAMPLES, i + '.json'), JSON.stringify({
    start: Number(start), end: Number(end), pid: process.pid,
    workers: info.config.workers, run: Number(process.env.RIPSAW_RUN)
  }));
}

for (let i = 0; i < 6; i++) {
  if (process.env.AK_BROWSER) {
    test('local document ' + i, async ({ page }, info) => {
      await record(i, info, async () => {
        await page.setContent('<main>ready ' + i + '</main>');
        await expect(page.locator('main')).toHaveText('ready ' + i);
      });
    });
  } else {
    test('worker ' + i, async ({}, info) => {
      await record(i, info, async () => {
        expect(new URL('https://example.invalid/' + i).pathname).toBe('/' + i);
      });
    });
  }
}
