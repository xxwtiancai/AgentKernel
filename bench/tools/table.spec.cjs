// A real browser fixture with only in-memory content and no artificial waits.
const { test, expect } = require(process.env.AK_PW_MODULE);
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

test.describe.configure({ mode: 'parallel' });
test.use({ launchOptions: { executablePath: process.env.AK_BROWSER } });

for (let i = 0; i < 6; i++) {
  test('filter and select batch ' + i, async ({ page }, info) => {
    await page.setContent(`
      <label>Batch <input type="search"></label>
      <ul></ul><output></output>
      <script>
        const input = document.querySelector('input');
        const list = document.querySelector('ul');
        for (let n = 0; n < 120; n++) {
          const li = document.createElement('li');
          const button = document.createElement('button');
          button.textContent = 'Item ' + n;
          button.onclick = () => document.querySelector('output').textContent = button.textContent;
          li.append(button);
          li.dataset.batch = String(n % 6);
          list.append(li);
        }
        input.oninput = () => {
          for (const row of list.children) row.hidden = input.value && row.dataset.batch !== input.value;
        };
      </script>
    `);
    const input = page.getByRole('searchbox', { name: 'Batch' });
    await input.fill(String(i));
    await expect(page.getByRole('button')).toHaveCount(20);
    await page.getByRole('button').nth(3).click();
    await expect(page.locator('output')).toHaveText('Item ' + (18 + i));
    await input.clear();
    await expect(page.getByRole('button')).toHaveCount(120);
    writeFileSync(join(process.env.AK_SAMPLES, i + '.json'), JSON.stringify({
      run: Number(process.env.RIPSAW_RUN || 0), workers: info.config.workers, worker: info.workerIndex,
    }));
  });
}
