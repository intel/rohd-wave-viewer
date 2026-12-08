// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

const assert = require('node:assert/strict');
const { test } = require('node:test');
const verify = require('../gh_actions/verify_release_gate.cjs');

function fixture() {
  const sha = 'a'.repeat(40);
  const calls = [];
  const runs = [{ head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' }];
  const github = {
    rest: { actions: { listWorkflowRuns() {} } },
    async paginate(method, options) {
      assert.equal(method, github.rest.actions.listWorkflowRuns);
      calls.push(options);
      return runs;
    },
  };
  return {
    options: {
      github, context: { eventName: 'workflow_dispatch', ref: 'refs/heads/main', sha, repo: { owner: 'example', repo: 'viewer' } },
      packageName: 'dart_wellen', publishBundle: true, replaceAssets: false,
    },
    runs, calls,
  };
}

test('requires a successful push General for the exact main commit', async () => {
  const f = fixture();
  await verify(f.options);
  assert.deepEqual(f.calls[0], {
    owner: 'example', repo: 'viewer', workflow_id: 'general.yml', branch: 'main',
    event: 'push', head_sha: f.options.context.sha, per_page: 100,
  });
  for (const change of [
    { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { event: 'pull_request' },
    { status: 'in_progress' }, { conclusion: 'failure' },
  ]) {
    const original = { ...f.runs[0] };
    Object.assign(f.runs[0], change);
    await assert.rejects(verify(f.options), /No successful General/);
    Object.assign(f.runs[0], original);
  }
});

test('rejects non-main dispatch and invalid or unsafe options before API access', async () => {
  for (const change of [
    { context: { eventName: 'push', ref: 'refs/heads/main', sha: 'a'.repeat(40) } },
    { context: { eventName: 'workflow_dispatch', ref: 'refs/heads/feature', sha: 'a'.repeat(40) } },
    { context: { eventName: 'workflow_dispatch', ref: 'refs/heads/main', sha: 'invalid' } },
    { replaceAssets: true, publishBundle: false },
    { packageName: 'rohd_wave_viewer', publishBundle: true },
    { packageName: 'unknown' },
    { replaceAssets: 'false' },
  ]) {
    const f = fixture();
    Object.assign(f.options, change);
    await assert.rejects(verify(f.options));
    assert.deepEqual(f.calls, []);
  }
});

test('propagates General lookup errors and accepts explicit test-only publication', async () => {
  const f = fixture();
  f.options.replaceAssets = true;
  await verify(f.options);
  f.options.github.paginate = async () => { throw new Error('permission denied'); };
  await assert.rejects(verify(f.options), /permission denied/);
});
