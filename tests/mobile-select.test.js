import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server, browser;
before(async () => {
	server = await createServer({
		configFile: false,
		plugins: [svelte()],
		resolve: { alias: { $lib: resolve('packages/nunui/src/lib') } },
		server: { host: '127.0.0.1' },
		optimizeDeps: { entries: ['tests/mobile-select.html'] },
		logLevel: 'error'
	});
	await server.listen();
	browser = await chromium.launch();
});

after(async () => {
	await browser?.close();
	await server?.close();
});

async function openSelect(t, params = '', viewport = { width: 390, height: 844 }) {
	const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport });
	t.after(() => page.close());
	await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
	await page.goto(server.resolvedUrls.local[0] + 'tests/mobile-select.html?' + params, {
		waitUntil: 'domcontentloaded',
		timeout: 90000
	});
	await page.locator('.field').tap();
	const sheet = page.locator('main:has([role="listbox"])');
	await sheet.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished)));
	const cdp = await page.context().newCDPSession(page);

	// Use browser touch input so Chromium performs native scrolling.
	async function swipe(target, offset, distance, end = 'touchEnd') {
		const { x, y, width } = await target.boundingBox();
		const touch = (type, dy) =>
			cdp.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: dy == null ? [] : [{ x: x + width / 2, y: y + offset + dy }]
			});
		const start = await sheet.boundingBox();
		await touch('touchStart', 0);
		for (let step = 1; step <= 6; step++) await touch('touchMove', (distance * step) / 6);
		const during = await sheet.boundingBox();
		await touch(end);
		return during.y - start.y;
	}

	return { page, sheet, options: page.locator('.options'), swipe };
}

test('a swipe scrolls the options without scrolling the sheet', async (t) => {
	const { page, sheet, options, swipe } = await openSelect(t, 'search');
	const search = page.getByRole('listbox').locator('input');
	const before = await search.boundingBox();
	assert.ok(await options.evaluate((node) => node.scrollHeight > node.clientHeight));
	assert.equal(await swipe(options, 220, -160), 0);
	await page.waitForFunction(() => document.querySelector('.options').scrollTop > 0);
	assert.equal(await sheet.evaluate((node) => node.scrollTop), 0);
	assert.deepEqual(await search.boundingBox(), before);
});

test('the last option fits above the bottom edge in landscape', async (t) => {
	const { page, sheet, options } = await openSelect(t, 'search&block', { width: 640, height: 320 });
	assert.ok(await sheet.evaluate((node) => node.scrollWidth === node.clientWidth));
	await options.evaluate((node) => (node.scrollTop = node.scrollHeight));
	const last = await page.getByRole('option').last().boundingBox();
	const bounds = await sheet.boundingBox();
	assert.ok(last.y + last.height <= bounds.y + bounds.height);
});

for (const params of ['count=3', 'count=40', 'search&remap']) {
	test('pulling down inside the list keeps Select open for ' + params, async (t) => {
		const { page, options, swipe } = await openSelect(t, params);
		assert.equal(await swipe(options, 20, 110), 0);
		await page.getByRole('option').first().tap();
		await page.getByRole('listbox').waitFor({ state: 'detached' });
		assert.equal(await page.locator('[name=choice]').inputValue(), '0');
	});
}

test('a canceled handle drag resets the sheet and the next drag can dismiss it', async (t) => {
	const { sheet, swipe } = await openSelect(t, 'remap');
	const handle = sheet.locator('.handle');
	const before = await sheet.boundingBox();
	assert.ok((await swipe(handle, 2, 145, 'touchCancel')) > 100);
	assert.deepEqual(await sheet.boundingBox(), before);
	assert.ok((await swipe(handle, 2, 145)) > 100);
	await sheet.waitFor({ state: 'detached' });
});
