// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

async function verifyReleaseGate({ github, context, packageName, publishBundle, replaceAssets }) {
  if (context.eventName !== 'workflow_dispatch' || context.ref !== 'refs/heads/main'
      || !/^[a-f0-9]{40}$/.test(context.sha)) {
    throw new Error('Release Checks must be dispatched from main for a valid commit.');
  }
  if (!['dart_wellen', 'rohd_wave_viewer', 'both'].includes(packageName)
      || typeof publishBundle !== 'boolean' || typeof replaceAssets !== 'boolean') {
    throw new Error('Invalid release options.');
  }
  if ((replaceAssets && !publishBundle)
      || (publishBundle && packageName === 'rohd_wave_viewer')) {
    throw new Error('Asset replacement requires publication, which requires dart_wellen selection.');
  }
  const runs = await github.paginate(github.rest.actions.listWorkflowRuns, {
    ...context.repo,
    workflow_id: 'general.yml',
    branch: 'main',
    event: 'push',
    head_sha: context.sha,
    per_page: 100,
  });
  if (!runs.some((run) => run.head_sha === context.sha && run.head_branch === 'main'
      && run.event === 'push' && run.status === 'completed' && run.conclusion === 'success')) {
    throw new Error('No successful General push run on main for the exact release commit.');
  }
}

module.exports = verifyReleaseGate;
