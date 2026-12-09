#!/usr/bin/env python3
"""Starts the launcher that was just built, the way a player would, and checks its window really
shows the desktop view: the system the page goes by is this one, nothing made for Android is in the
page, the desktop view is laid out and visible, and no script stopped with an error on the way.

Unit tests read the code; this runs the real program in the real web view, so a mistake that only
shows once everything is put together (Linux handhelds' blank window, #708: WebKitGTK calls itself
"like Android" there, and the page hid its desktop view) fails the pull request instead of reaching
players. It talks to the window through test control (docs/TEST-CONTROL.md).

Usage: start-check.py <launcher program> <windows|linux|macos> [label] [text the web view's name must have]
The last one proves a run really was what it says (a Linux handheld's WebKitGTK says "like Android").
Nothing here goes to recomplauncher.com: RL_API points at a closed port, so the launcher starts as
it would offline, from a fresh data folder of its own."""
import json, os, secrets, subprocess, sys, tempfile, time, urllib.request

PROGRAM, OS = sys.argv[1], sys.argv[2]
LABEL = sys.argv[3] if len(sys.argv) > 3 else OS
UA_HAS = sys.argv[4] if len(sys.argv) > 4 else ''
PORT = 47811
TOKEN = secrets.token_hex(16)
START_WAIT = 120  # a cold start on a hosted runner, software drawing on Linux

# What the window answers. Every line is one thing a player would see go wrong.
CHECK = r"""
const app = document.getElementById('app'), phone = document.getElementById('phone');
const shown = (el) => { if (!el) return false; const s = getComputedStyle(el), r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0; };
await new Promise((ok) => setTimeout(ok, 1500));
return {
  os: window.__RL_OS__ || '',
  stateOs: (typeof S === 'object' && S && S.os) || '',
  droid: document.documentElement.classList.contains('droid'),
  desktopShown: shown(app) && shown(document.getElementById('main')),
  // render() marks #main with the page it drew; index.html's "Loading…" has no mark, so a page
  // that failed to draw (its error is only logged) doesn't pass for a working window.
  drawn: (document.getElementById('main') || {dataset: {}}).dataset.v || '',
  sideShown: shown(document.getElementById('side')),
  phoneShown: !!phone && !phone.hidden && shown(phone),
  ua: navigator.userAgent,
  detail: ['app', 'main', 'side'].map((id) => { const el = document.getElementById(id); if (!el) return id + ': missing'; const s = getComputedStyle(el), r = el.getBoundingClientRect(); return `${id}: ${s.display} ${s.visibility} ${s.opacity} ${Math.round(r.width)}x${Math.round(r.height)}`; }).concat([`window ${innerWidth}x${innerHeight}`, `body ${document.body.className}`]),
};
"""


def call(tool, args, sid=None, timeout=60):
    """One MCP call over test control's HTTP; answers (result text, session id)."""
    def post(body, sid):
        req = urllib.request.Request(f'http://127.0.0.1:{PORT}/mcp', data=json.dumps(body).encode(), method='POST')
        req.add_header('Content-Type', 'application/json')
        req.add_header('Accept', 'application/json, text/event-stream')
        req.add_header('Authorization', 'Bearer ' + TOKEN)
        if sid:
            req.add_header('Mcp-Session-Id', sid)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode()
            got = r.headers.get('Mcp-Session-Id') or sid
        if raw.startswith(('event:', 'data:')):
            raw = '\n'.join(l[5:].strip() for l in raw.splitlines() if l.startswith('data:'))
        return (json.loads(raw) if raw.strip() else None), got
    if not sid:
        _, sid = post({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'start-check', 'version': '1'}}}, None)
        try:
            post({'jsonrpc': '2.0', 'method': 'notifications/initialized'}, sid)
        except Exception:
            pass
    res, sid = post({'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': tool, 'arguments': args}}, sid)
    if 'error' in res:
        raise RuntimeError(json.dumps(res['error']))
    text = ''.join(c.get('text', '') for c in res['result'].get('content', []) if c.get('type') == 'text')
    if res['result'].get('isError'):
        raise RuntimeError(text)
    return text, sid


def looks_wrong(got):
    """What a player would see go wrong in one answer from the window."""
    wrong = []
    if got['os'] != OS:
        wrong.append(f"the page was told it's on {got['os'] or 'nothing'}, not {OS}")
    if got['stateOs'] != OS:
        wrong.append(f"the window's state says {got['stateOs'] or 'nothing'}, not {OS}")
    if UA_HAS and UA_HAS not in got['ua']:
        wrong.append(f"the web view didn't call itself \"{UA_HAS}\", so this wasn't the case it checks")
    if got['droid']:
        wrong.append('the page is marked as Android')
    if not got['desktopShown'] or not got['sideShown']:
        wrong.append('the desktop view is hidden or has no size (a blank window)')
    if not got.get('drawn'):
        wrong.append('no page was drawn in the desktop view (it stayed on "Loading…")')
    if got['phoneShown']:
        wrong.append('the Android phone layout is showing')
    return wrong


def main():
    home = tempfile.mkdtemp(prefix='rl-start-check-')
    env = dict(os.environ, RECOMPLAUNCHER_TEST_CONTROL=TOKEN, RECOMPLAUNCHER_TEST_CONTROL_PORT=str(PORT), RL_API='http://127.0.0.1:9')
    # A data folder of its own: what an earlier step left can't make it pass or fail.
    env.update(HOME=home, XDG_CONFIG_HOME=f'{home}/.config', XDG_DATA_HOME=f'{home}/.local/share', XDG_CACHE_HOME=f'{home}/.cache')
    # Past first-time setup, as a player's second start: the welcome steps cover the desktop view
    # on purpose. The data folder is the one dirs::data_dir gives (lib.rs data_dir_early); Windows
    # asks the system for it, so there it's the runner's own (a fresh machine every run).
    data = {'linux': f'{home}/.local/share', 'macos': f'{home}/Library/Application Support', 'windows': os.environ.get('APPDATA', '')}[OS]
    library = os.path.join(data, 'com.recomplauncher.app', 'library.json')
    # On a PC that has the launcher, that's a player's own library: never write over it.
    if os.path.exists(library):
        print(f'::error title=Start check ({LABEL})::{library} already exists; this check only runs on a machine without the launcher\'s data (a fresh CI runner)')
        sys.exit(1)
    os.makedirs(os.path.dirname(library), exist_ok=True)
    with open(library, 'w') as f:
        # A whole, valid library (library_dir has no default: without it the launcher would take the
        # file as damaged and recover it, and every run would check recovery, not a plain start).
        games = os.path.join(home, 'Games')
        os.makedirs(games, exist_ok=True)
        json.dump({'format': 4, 'installed': {}, 'settings': {'library_dir': games, 'setup_done': True, 'asked_location': True, 'data_asked': True}}, f)
    log = open(os.path.join(home, 'launcher-output.txt'), 'w')
    proc = subprocess.Popen([PROGRAM], env=env, stdout=log, stderr=subprocess.STDOUT)
    failures, answer, sid = [], None, None
    try:
        deadline = time.time() + START_WAIT
        # The first answers can come before the window has its state (S.os is filled in once
        # get_state answers), so keep asking until everything looks right or the time is up, and
        # judge the last answer.
        while time.time() < deadline and proc.poll() is None:
            try:
                answer, sid = call('ui_eval', {'code': CHECK, 'timeout_ms': 20000}, sid)
            except Exception:
                time.sleep(2)
                continue
            if not looks_wrong(json.loads(answer)):
                break
            time.sleep(2)
        if proc.poll() is not None:
            failures.append(f'the launcher closed by itself (code {proc.returncode})')
        elif answer is None:
            failures.append(f'the window never answered in {START_WAIT} s')
        else:
            got = json.loads(answer)
            print(json.dumps(got, indent=2))
            failures += looks_wrong(got)
            # The page can be laid out inside a window that never came up: the window itself has
            # to be shown too (it starts hidden, tauri.conf.json, and is shown once the page is ready).
            while True:
                status, _ = call('launcher_status', {}, sid)
                shown = bool((json.loads(status).get('window') or {}).get('visible'))
                if shown or time.time() >= deadline:
                    break
                time.sleep(1)
            if not shown:
                failures.append('the window never came up on the screen')
            # From the page's first script on (test control's early.js), not only from the first call.
            errors, _ = call('read_logs', {'log': 'console', 'lines': 200}, sid)
            stopped = [e for e in json.loads(errors).get('console', []) if e.get('level') in ('uncaught', 'unhandled-rejection')]
            for e in stopped:
                print('window error:', e.get('text'))
            if stopped:
                failures.append(f'{len(stopped)} script error(s) in the window while it started')
            # The prepared library is a whole one: the launcher mustn't have read it as damaged.
            if os.path.exists(os.path.join(os.path.dirname(library), 'library.recovered.json')):
                failures.append('the launcher read the prepared library as damaged and recovered it')
    finally:
        proc.terminate()
        try:
            proc.wait(15)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()
    if failures:
        print(f'--- launcher output ({LABEL}) ---')
        print(open(os.path.join(home, 'launcher-output.txt'), errors='replace').read()[-6000:])
        for f in failures:
            print(f'::error title=Start check ({LABEL})::{f}')
        sys.exit(1)
    print(f'Start check ({LABEL}): the desktop view shows.')


main()
