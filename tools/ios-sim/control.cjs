// Talks to the launcher's test control (docs/TEST-CONTROL.md) from the Mac the simulator runs on.
// The simulator shares the Mac's network, so the app's 127.0.0.1 is this machine's.
'use strict';

const http = require('node:http');

// One JSON-RPC message. A new connection each time: test control answers one request per connection.
function post(port, token, body, timeoutMs) {
  const data = Buffer.from(JSON.stringify(body));
  const headers = { 'Content-Type': 'application/json', 'Content-Length': data.length, Authorization: 'Bearer ' + token, Accept: 'application/json' };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', agent: false, headers }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        try { resolve(text.trim() ? JSON.parse(text) : null); } catch (e) { reject(new Error(`test control answered ${res.statusCode} with something that isn't JSON: ${text.slice(0, 200)}`)); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`test control didn't answer in ${Math.round(timeoutMs / 1000)} s`)));
    req.on('error', reject);
    req.end(data);
  });
}

// What test control says to a request that didn't arrive whole in time (src-tauri/src/test_control/http.rs).
const TOO_LATE = 'The request took too long to arrive.';

// One of test control's tools. Answers with what the tool gave; throws what it said went wrong.
async function call(at, tool, args, timeoutMs = 30000) {
  const message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args || {} } };
  let res = await post(at.port, at.token, message, timeoutMs);
  // A Mac still busy starting its simulator can bring a request too late. It was turned away before
  // the tool ran, so asking again is safe.
  for (let i = 0; i < 3 && res && res.error && res.error.message === TOO_LATE; i++) res = await post(at.port, at.token, message, timeoutMs);
  if (!res) throw new Error('test control gave no answer');
  // A request it turned away before the tool ran (a wrong token, say).
  if (res.error) throw new Error(res.error.message || JSON.stringify(res.error));
  const result = res.result || {};
  const given = result.structuredContent;
  if (result.isError) throw new Error((given && given.error) || 'the step failed');
  return given;
}

// JavaScript run in the launcher's window, as the body of an async function that gets `args`.
function evalIn(at, code, args, timeoutMs = 20000) {
  return call(at, 'ui_eval', { code, args: args || {}, timeout_ms: timeoutMs }, timeoutMs + 8000);
}

module.exports = { call, evalIn };
