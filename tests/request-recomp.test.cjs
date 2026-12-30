// The desktop's Request a Recomp form: what its Send Request button does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = app.indexOf('function requestModal() {');
const requestModal = app.slice(start, app.indexOf('\n}', start) + 2);

// app.js's own form with a link typed in it. send(): a click on Send Request, which a disabled
// button doesn't take. sent: what went to the website.
function form(invoke) {
  const sent = [];
  const parts = { '#rq-url': { value: 'https://github.com/someone/project', focus() {}, addEventListener() {} }, '#rq-note': { value: '' }, '#rq-err': { hidden: true, textContent: '' } };
  const button = { dataset: { x: 'yes' }, disabled: false, textContent: 'Send Request' };
  let act;
  const env = {
    t: (s) => s, tf: (s) => s, esc: (s) => s, toast() {}, go() {},
    $: (sel) => parts[sel],
    modal: (html, onAct) => { act = onAct; return {}; },
    listedFor: async () => null,
    invoke: async (cmd, args) => { sent.push(args.url); return invoke(); },
  };
  new Function(...Object.keys(env), `${requestModal}\nrequestModal();`)(...Object.values(env));
  const send = async () => (button.disabled ? null : act(button, () => {}));
  return { send, sent, button, error: parts['#rq-err'] };
}

test('two quick clicks on Send Request send one request', async () => {
  const f = form(async () => ({}));
  await Promise.all([f.send(), f.send()]);
  assert.deepEqual(f.sent, ['https://github.com/someone/project']);
});

test('Send Request can be pressed again after a request that failed', async () => {
  const f = form(async () => { throw new Error('No connection.'); });
  await f.send();
  assert.deepEqual([f.error.textContent, f.error.hidden], ['No connection.', false]);
  assert.deepEqual([f.button.disabled, f.button.textContent], [false, 'Send Request']);
});
