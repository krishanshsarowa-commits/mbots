// Offline desktop walkthrough for Bucket B.07.5 (Nothing OS, custom model/effort picker,
// 3-tab Usage & Limits redesign, and six mini-flow Schedule starter templates).
import assert from 'node:assert/strict';
import {
  button,
  closeBrowser,
  errors,
  fixture,
  openPage,
  paint,
  seed,
} from '../desktop-fixture.mjs';

const run = async () => {
  const p = await openPage(1100, 720, 'dark');
  try {
    if (!fixture) {
      await seed(p, 50, false, false);
    }

    // 1. Custom chat header model/account picker button (replacing native <select> combobox).
    const accountTrigger = p.getByRole('button', { name: 'AI account for Bramble' });
    assert.equal(
      await accountTrigger.count(),
      1,
      'Expected custom button "AI account for Bramble" instead of native <select> combobox',
    );

    // 2. Clean 3-tab Usage view (Cost | Tokens | Limits) with no Usage-only left rail.
    await button(p, 'Usage').click();
    await paint(p);
    const usageTabs = p.getByRole('tablist', { name: /Usage view/i }).getByRole('tab');
    assert.equal(await usageTabs.count(), 3, 'Expected exactly three Usage tabs (Cost | Tokens | Limits)');
    const tabLabels = (await usageTabs.allTextContents()).map((t) => t.trim());
    assert.deepEqual(tabLabels, ['Cost', 'Tokens', 'Limits']);

    // 3. Schedules view exposes six mini-flow starter buttons.
    await button(p, 'Schedules').click();
    await paint(p);
    const starterButtons = p.locator('[data-starter-card]');
    assert.equal(await starterButtons.count(), 6, 'Expected six starter template buttons in Schedules');

    assert.equal(errors.length, 0, 'Unexpected console/network errors: ' + errors.join('; '));
    console.log('B.07.5 baseline check passed.');
  } finally {
    await p.close();
  }
};

try {
  await run();
} finally {
  await closeBrowser();
}
