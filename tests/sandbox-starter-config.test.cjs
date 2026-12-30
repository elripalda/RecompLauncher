// sandbox/rl-sandbox --init-config starts people off with sandbox.json.example. The real script runs
// here with a home of its own. None of this needs bubblewrap, so it runs on a Mac too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PY = process.platform === 'win32' ? 'python' : 'python3';
const NO_PYTHON = spawnSync(PY, ['--version']).error ? `${PY} not found` : false;
const SCRIPT = path.join(__dirname, '../sandbox/rl-sandbox');
const EXAMPLE = path.join(__dirname, '../sandbox/sandbox.json.example');

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-config-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

const configIn = (home) => path.join(home, '.config/recomplauncher/sandbox.json');

function python(home, args) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') };
  delete env.RL_SANDBOX_CONFIG;
  return spawnSync(PY, args, { encoding: 'utf8', env });
}

const initConfig = (home, script = SCRIPT) => python(home, [script, '--init-config']);

// What the script's own load_config makes of a config file.
function loadConfig(home, file) {
  const code = [
    'import json, pathlib, runpy, sys',
    'script = runpy.run_path(sys.argv[1])',
    'print(json.dumps(script["load_config"](pathlib.Path(sys.argv[2]))))',
  ].join('\n');
  const r = python(home, ['-c', code, SCRIPT, file]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('--init-config lists the folders shortcuts are written to, like the example', { skip: NO_PYTHON }, (t) => {
  const home = tempHome(t);
  const r = initConfig(home);
  assert.equal(r.status, 0, r.stderr);
  const config = loadConfig(home, configIn(home));
  assert.deepEqual(config.read_write, ['~/Games/Recomp Library', '~/.local/share/applications', '~/Desktop']);
});

test('--init-config writes the example as it is', { skip: NO_PYTHON }, (t) => {
  const home = tempHome(t);
  initConfig(home);
  assert.equal(fs.readFileSync(configIn(home), 'utf8'), fs.readFileSync(EXAMPLE, 'utf8'));
});

test('the example\'s notes are not taken for settings', { skip: NO_PYTHON }, (t) => {
  const config = loadConfig(tempHome(t), EXAMPLE);
  assert.deepEqual(Object.keys(config).filter((key) => key.startsWith('_')), []);
});

test('--init-config leaves a config that is already there alone', { skip: NO_PYTHON }, (t) => {
  const home = tempHome(t);
  fs.mkdirSync(path.dirname(configIn(home)), { recursive: true });
  fs.writeFileSync(configIn(home), '{"network": false}');
  const r = initConfig(home);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /already exists; not overwriting it/);
  assert.equal(fs.readFileSync(configIn(home), 'utf8'), '{"network": false}');
});

// Making a link needs extra rights on Windows.
const NO_LINKS = process.platform === 'win32' ? 'no links without extra rights' : NO_PYTHON;

test('--init-config finds the example when the script is started through a link', { skip: NO_LINKS }, (t) => {
  const home = tempHome(t);
  const link = path.join(home, 'rl-sandbox');
  fs.symlinkSync(SCRIPT, link);
  const r = initConfig(home, link);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(configIn(home)), true);
});

test('--init-config says so when the example is not beside the script', { skip: NO_PYTHON }, (t) => {
  const home = tempHome(t);
  const alone = path.join(home, 'rl-sandbox');
  fs.copyFileSync(SCRIPT, alone);
  const r = initConfig(home, alone);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /the starter config is missing: no file at .*sandbox\.json\.example/);
  assert.equal(fs.existsSync(configIn(home)), false);
});

test('a config that names no folders gets no more than before', { skip: NO_PYTHON }, (t) => {
  const home = tempHome(t);
  const file = path.join(home, 'sandbox.json');
  fs.writeFileSync(file, '{}');
  assert.deepEqual(loadConfig(home, file), {
    version: 1,
    binary: '',
    args: [],
    network: true,
    gpu: true,
    input: true,
    hidraw: true,
    sound: true,
    x11: true,
    wayland: true,
    session_bus: true,
    nested_sandbox: true,
    shared_memory_mb: 8192,
    auto_dirs: true,
    webkit_sandbox: false,
    read_only: ['~/Games', '/run/media', '/media', '/mnt'],
    read_write: ['~/Games/Recomp Library'],
    extra_env: {},
  });
});
