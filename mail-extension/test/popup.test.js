import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deleteSelectedEmails } from '../src/popup/mail-selection.js';

test('uses a wider popup and exposes bulk-selection controls', async () => {
  const [css, html] = await Promise.all([
    readFile(new URL('../src/popup/popup.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/popup/popup.html', import.meta.url), 'utf8')
  ]);

  assert.match(css, /body\s*\{[^}]*min-width:\s*520px;[^}]*max-width:\s*520px;/s);
  assert.match(html, /id="select-all"/);
  assert.match(html, /id="delete-selected"/);
});

test('deletes unique selected messages with bounded concurrency and isolates failures', async () => {
  let active = 0;
  let peakActive = 0;
  const requestedPaths = [];
  const clearedNotifications = [];

  const result = await deleteSelectedEmails([3, 2, 3, 1, 0, 'bad'], {
    concurrency: 2,
    request: async path => {
      requestedPaths.push(path);
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active -= 1;
      if (path.endsWith('/2')) throw new Error('delete failed');
    },
    clearNotification: async emailId => { clearedNotifications.push(emailId); }
  });

  assert.equal(peakActive, 2);
  assert.deepEqual(new Set(requestedPaths), new Set([
    '/extension/emails/3',
    '/extension/emails/2',
    '/extension/emails/1'
  ]));
  assert.deepEqual(new Set(result.deletedIds), new Set([3, 1]));
  assert.deepEqual(result.failures.map(failure => failure.emailId), [2]);
  assert.deepEqual(new Set(clearedNotifications), new Set([3, 1]));
});
