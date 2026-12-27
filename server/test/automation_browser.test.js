/** Browser manager against a fake Playwright context, so no window is ever opened. */
import '../test-helpers/testEnv.js';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { chromium } from 'playwright';
import { closeBrowser, getBrowserPage } from '../automation/browser.js';
import { env } from '../config/env.js';

const CLOSED = 'Target page, context or browser has been closed';

class FakeContext extends EventEmitter {
  constructor(name, { closing } = {}) {
    super();
    this.name = name;
    this.closing = closing;
    this.dead = false;
    this.openPages = [this.makePage()];
  }

  makePage() {
    return {
      context: this.name,
      closed: false,
      isClosed() {
        return this.closed;
      },
    };
  }

  pages() {
    return this.openPages.filter((p) => !p.closed);
  }

  async newPage() {
    if (this.dead) throw new Error(CLOSED);
    const page = this.makePage();
    this.openPages.push(page);
    return page;
  }

  /** The user closes the window; `event: false` is the moment before Playwright has heard of it. */
  die({ event = true } = {}) {
    this.dead = true;
    this.openPages.forEach((p) => {
      p.closed = true;
    });
    if (event) this.emit('close');
  }

  async close() {
    await this.closing;
    this.die();
  }
}

let launched;
let launchOptions;
/** What the next launches wait for or how they behave, by index. */
let plans;

beforeEach(() => {
  launched = [];
  launchOptions = [];
  plans = [];
  mock.method(chromium, 'executablePath', () => process.execPath);
  mock.method(chromium, 'launchPersistentContext', async (_dir, options) => {
    const plan = plans[launchOptions.length] || {};
    launchOptions.push(options);
    const running = launched.filter((c) => !c.dead);
    // Chromium locks its profile folder, so a second browser on it cannot start.
    if (running.length > 0) throw new Error('ProcessSingleton: profile is already in use');
    await plan.launching;
    if (plan.fail) throw new Error(plan.fail);
    const context = new FakeContext(`context ${launched.length + 1}`, plan);
    launched.push(context);
    if (plan.diesOnStart) context.die({ event: false });
    return context;
  });
});
afterEach(async () => {
  await closeBrowser();
  mock.restoreAll();
});

describe('one visible browser at a time', () => {
  test('it is always visible, and is reused while it is open', async () => {
    const first = await getBrowserPage();
    const second = await getBrowserPage();
    assert.equal(launchOptions.length, 1);
    assert.equal(launchOptions[0].headless, false);
    assert.equal(second.page, first.page);
  });

  test('Ctrl+C is left to the server, which stops the job before it closes the browser', async () => {
    await getBrowserPage();
    const { handleSIGINT, handleSIGTERM, handleSIGHUP } = launchOptions[0];
    assert.deepEqual(
      { handleSIGINT, handleSIGTERM, handleSIGHUP },
      { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
    );
  });

  test('two requests at the same time share one browser', async () => {
    const gate = deferred();
    plans[0] = { launching: gate.promise };
    const both = Promise.all([getBrowserPage(), getBrowserPage()]);
    await tick();
    gate.resolve();
    const [a, b] = await both;
    assert.equal(launchOptions.length, 1);
    assert.equal(a.page, b.page);
  });

  test('a new tab is opened when only the tab was closed', async () => {
    const { page } = await getBrowserPage();
    page.closed = true;
    const next = await getBrowserPage();
    assert.equal(launchOptions.length, 1);
    assert.equal(next.page.isClosed(), false);
  });
});

describe('closing and reopening', () => {
  test('a new browser starts after the user closes the window', async () => {
    await getBrowserPage();
    launched[0].die();
    const { page } = await getBrowserPage();
    assert.equal(page.context, 'context 2');
  });

  test('a window closed a moment ago does not fail the next job', async () => {
    await getBrowserPage();
    launched[0].die({ event: false });
    const { page } = await getBrowserPage();
    assert.equal(page.context, 'context 2');
  });

  test('a late close event from an old browser does not drop the current one', async () => {
    await getBrowserPage();
    launched[0].die({ event: false });
    const { page } = await getBrowserPage();
    launched[0].emit('close');
    assert.equal((await getBrowserPage()).page, page);
    assert.equal(launchOptions.length, 2);
  });

  test('closing during a launch closes the browser that was starting', async () => {
    const gate = deferred();
    plans[0] = { launching: gate.promise };
    const opening = getBrowserPage();
    await tick();
    const closed = closeBrowser();
    gate.resolve();
    await Promise.all([opening, closed]);
    assert.equal(launched[0].dead, true);
  });

  test('opening while the old browser is still closing waits for it', async () => {
    const gate = deferred();
    plans[0] = { closing: gate.promise };
    await getBrowserPage();
    const closed = closeBrowser();
    const opening = getBrowserPage();
    await tick();
    gate.resolve();
    await closed;
    assert.equal((await opening).page.context, 'context 2');
  });

  test('REQ-NF06: a failed launch is reported in plain words and does not block the next one', async () => {
    plans[0] = { fail: 'launchPersistentContext: could not start' };
    await assert.rejects(getBrowserPage(), isLaunchFailure);
    assert.equal((await getBrowserPage()).page.context, 'context 1');
  });

  test('REQ-NF06: a browser that closes while opening is a launch failure, and its details go to the log', async () => {
    plans[0] = { diesOnStart: true };
    await assert.rejects(getBrowserPage(), isLaunchFailure);
    assert.match(fs.readFileSync(env.logFile, 'utf8'), /Could not open Chromium.*has been closed/s);
    assert.ok(fs.existsSync(env.userDataDir), 'the profile folder is never removed or renamed');
    assert.equal((await getBrowserPage()).page.context, 'context 2');
  });
});

function isLaunchFailure(err) {
  assert.equal(err.code, 'BROWSER_LAUNCH_FAILED');
  assert.equal(err.status, 500);
  assert.match(err.message, /try again/i);
  assert.match(err.message, /rename the "playwright-profile" folder/);
  assert.match(err.message, /log in to LinkedIn again/);
  assert.doesNotMatch(err.message, /could not start|launchPersistentContext|has been closed/);
  return true;
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
