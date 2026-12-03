const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// A stand-in for gh: the tag lookup only knows published releases, and the release list answers
// from lists.json, one answer per call (the last one repeats), like a list that catches up late.
function run(tag, { published = {}, lists = [[]], tries = '3' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-id-'));
  fs.writeFileSync(path.join(dir, 'lists.json'), JSON.stringify(lists));
  fs.writeFileSync(path.join(dir, 'published.json'), JSON.stringify(published));
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env bash
dir="${dir}"
url="$2"; jqf="$4"
case "$url" in
  */releases/tags/*)
    t="\${url##*/}"
    id=$(jq -r --arg t "$t" '.[$t] // empty' "$dir/published.json")
    if [ -n "$id" ]; then echo "$id"; else echo '{"message":"Not Found","status":"404"}'; exit 1; fi ;;
  */releases\\?per_page=*)
    n=$(cat "$dir/calls" 2>/dev/null || echo 0); echo $((n + 1)) > "$dir/calls"
    jq -c --argjson n "$n" '.[[$n, length - 1] | min]' "$dir/lists.json" | jq -r "$jqf" ;;
esac
`, { mode: 0o755 });
  const result = spawnSync('bash', [path.join(__dirname, '../tools/release-id.sh'), tag, tries], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', RELEASE_ID_WAIT: '0' },
  });
  result.calls = Number(fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : 0);
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

const draft = (id, created) => ({ id, tag_name: 'v0.95.0-beta.1', draft: true, created_at: created });
const linux = process.platform !== 'linux';

test('a published release is found by its tag, without the list', { skip: linux }, () => {
  const r = run('v0.90.0-beta.70', { published: { 'v0.90.0-beta.70': 461524564 } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '461524564');
  assert.equal(r.calls, 0);
});

test('a draft the list only shows late is still found', { skip: linux }, () => {
  const r = run('v0.95.0-beta.1', { lists: [[], [], [draft(466629382, '2026-12-02T16:39:35Z')]] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '466629382');
  assert.equal(r.calls, 3);
});

test('with two drafts for the tag the newest is used', { skip: linux }, () => {
  const r = run('v0.95.0-beta.1', { lists: [[draft(2, '2026-12-02T18:00:00Z'), draft(1, '2026-12-02T16:00:00Z')]] });
  assert.equal(r.stdout.trim(), '2');
});

test('no release prints nothing and fails, after its tries', { skip: linux }, () => {
  const r = run('v9.9.9', { tries: '2' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.equal(r.calls, 2);
});
