// Runs one line of JavaScript in the launcher's page on the emulator: node page.mjs 'expression'.
const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
const late = setTimeout(() => { console.log('NO ANSWER'); process.exit(1); }, 30000);
ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: process.argv[2], awaitPromise: true, returnByValue: true } }));
ws.onmessage = (m) => {
  const a = JSON.parse(m.data);
  if (a.id !== 1) return;
  clearTimeout(late);
  console.log(a.result.exceptionDetails ? 'ERROR ' + a.result.exceptionDetails.exception?.description : JSON.stringify(a.result.result.value));
  process.exit(0);
};
