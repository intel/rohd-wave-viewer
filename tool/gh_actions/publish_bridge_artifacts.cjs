// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function parsePublicationLocation(archiveUrl) {
  let url;
  try {
    url = new URL(archiveUrl);
  } catch {
    throw new Error('Artifact publication URL must be a GitHub release asset URL.');
  }
  const location = /^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  if (url.protocol !== 'https:' || url.host !== 'github.com'
      || url.username || url.password || url.search || url.hash || !location
  ) {
    throw new Error('Artifact publication URL must be a GitHub release asset URL.');
  }
  return {
    owner: location[1],
    repo: location[2],
    tag: decodeURIComponent(location[3]),
    name: decodeURIComponent(location[4]),
  };
}

function publicationLocation(archiveUrl, { owner, repo }) {
  const location = parsePublicationLocation(archiveUrl);
  if (location.owner.toLowerCase() !== owner.toLowerCase()
      || location.repo.toLowerCase() !== repo.toLowerCase()) {
    throw new Error('Artifact publication URL must belong to this GitHub repository.');
  }
  return location;
}

async function requireUnpublishedVersion(version, fetchPubDev) {
  let response;
  try {
    response = await fetchPubDev(
      `https://pub.dev/api/packages/dart_wellen/versions/${encodeURIComponent(version)}`,
      {
        redirect: 'manual',
        cache: 'no-store',
        headers: { 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(10000),
      },
    );
  } catch (error) {
    throw new Error(`Unable to confirm dart_wellen ${version} is unpublished on pub.dev: ${error.message}`);
  }
  if (response.status === 200) {
    throw new Error(`dart_wellen ${version} is already published on pub.dev; replacement is forbidden.`);
  }
  if (response.status !== 404) {
    throw new Error(`Unable to confirm dart_wellen ${version} is unpublished on pub.dev (HTTP ${response.status}).`);
  }
}

async function publishBridgeArtifacts({
  github, context, workspace, artifactDirectory, kind = 'web', replaceAssetsTestOnly = false,
  fetchPubDev = globalThis.fetch,
}) {
  if (!['web', 'native'].includes(kind)) {
    throw new Error('Unsupported bridge artifact kind.');
  }
  if (typeof replaceAssetsTestOnly !== 'boolean') {
    throw new Error('The test-only asset replacement option must be a boolean.');
  }
  const manifestPath = 'packages/dart_wellen/tool/bridge_artifacts.json';
  const contract = JSON.parse(await fs.readFile(path.join(workspace, manifestPath), 'utf8'));
  if (kind === 'native') {
    const webName = `dart_wellen-${contract.version}-web.tar.gz`;
    if (!contract.archive_url.endsWith(`/${webName}`)) {
      throw new Error('Web artifact URL does not match the package version.');
    }
    contract.archive_url = contract.archive_url.slice(0, -webName.length)
      + `dart_wellen-${contract.version}-native.tar.gz`;
    contract.files = [
      'native/linux-x64/libwellen_bridge.so',
      'native/macos-arm64/libwellen_bridge.dylib',
      'native/macos-x64/libwellen_bridge.dylib',
    ];
  }
  const prepared = await fs.readFile(path.join(
    artifactDirectory, `packages/dart_wellen/tool/${kind === 'web' ? 'bridge' : 'native'}_artifacts.build.json`,
  ));
  const manifest = JSON.parse(prepared.toString('utf8'));
  for (const key of ['version', 'bridge_version', 'profile', 'archive_url']) {
    if (manifest[key] !== contract[key]) {
      throw new Error(`Prepared artifact metadata differs from the source contract: ${key}`);
    }
  }
  if (!manifest.files || Array.isArray(manifest.files)
      || !Array.isArray(contract.files)
      || JSON.stringify(Object.keys(manifest.files).sort()) !== JSON.stringify([...contract.files].sort())) {
    throw new Error('Prepared artifact inventory differs from the source contract.');
  }
  if (!/^[a-f0-9]{40}$/.test(context.sha) || manifest.source_commit !== context.sha) {
    throw new Error('Prepared artifact metadata does not match the tested source commit.');
  }
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(manifest.version)
      || manifest.profile !== 'release'
      || !/^[a-f0-9]{64}$/.test(manifest.archive_sha256)
      || !Object.values(manifest.files).every((value) => /^[a-f0-9]{64}$/.test(value))) {
    throw new Error('Prepared artifact metadata has invalid version, profile, or checksums.');
  }
  const archiveLocation = parsePublicationLocation(manifest.archive_url);
  const name = archiveLocation.name;
  if (name !== `dart_wellen-${manifest.version}-${kind}.tar.gz`) {
    throw new Error('Artifact publication filename does not match the package version.');
  }
  if (archiveLocation.tag !== `dart-wellen-${manifest.version}`) {
    throw new Error('Artifact publication URL tag does not match the package version.');
  }
  const { owner, repo, tag } = publicationLocation(manifest.archive_url, context.repo);
  const archive = await fs.readFile(path.join(artifactDirectory, 'build', name));
  const sha256 = (data) => createHash('sha256').update(data).digest('hex');
  if (sha256(archive) !== manifest.archive_sha256) {
    throw new Error('Prepared archive SHA-256 differs from the CI build metadata.');
  }

  let release;
  try {
    ({ data: release } = await github.rest.repos.getReleaseByTag({
      owner, repo, tag,
    }));
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  if (!release) {
    ({ data: release } = await github.rest.repos.createRelease({
      owner,
      repo,
      tag_name: tag,
      target_commitish: context.sha,
      name: tag,
      draft: false,
      prerelease: manifest.version.includes('-'),
      make_latest: 'false',
    }));
  }
  if (release.draft) {
    throw new Error('The pinned release is a draft and cannot serve anonymous consumers.');
  }
  const assets = await github.paginate(github.rest.repos.listReleaseAssets, {
    owner, repo, release_id: release.id, per_page: 100,
  });
  const payloads = [
    { name, data: archive, contentType: 'application/gzip' },
    { name: `${name}.json`, data: prepared, contentType: 'application/json' },
  ];
  for (const payload of payloads) {
    payload.asset = assets.find((asset) => asset.name === payload.name);
    if (payload.asset) {
      const response = await github.rest.repos.getReleaseAsset({
        owner,
        repo,
        asset_id: payload.asset.id,
        headers: { accept: 'application/octet-stream' },
      });
      payload.differs = !payload.data.equals(Buffer.from(response.data));
      if (payload.differs && !replaceAssetsTestOnly) {
        throw new Error('Existing release asset has different bytes; choose a new release URL. No asset was replaced.');
      }
    }
  }
  const alreadyPresent = payloads.every((payload) => payload.asset && !payload.differs);
  if (replaceAssetsTestOnly && !alreadyPresent) {
    // Missing assets can be the result of an interrupted replacement.
    await requireUnpublishedVersion(manifest.version, fetchPubDev);
  }
  // Remove the sidecar first whenever its archive changes, so a failed upload
  // cannot leave old metadata claiming to describe a newly uploaded archive.
  if (replaceAssetsTestOnly) {
    for (const payload of [payloads[1], payloads[0]]) {
      if (payload.asset && (payload.differs || (payload === payloads[1] && payloads[0].differs))) {
        await github.rest.repos.deleteReleaseAsset({ owner, repo, asset_id: payload.asset.id });
        payload.asset = undefined;
      }
    }
  }
  for (const payload of payloads) {
    if (!payload.asset) {
      ({ data: payload.asset } = await github.rest.repos.uploadReleaseAsset({
        owner,
        repo,
        release_id: release.id,
        name: payload.name,
        data: payload.data,
        headers: {
          'content-type': payload.contentType,
          'content-length': payload.data.length,
        },
      }));
    }
  }
  return {
    releaseUrl: release.html_url,
    assetUrl: payloads[0].asset.browser_download_url,
    metadataUrl: payloads[1].asset.browser_download_url,
    sha256: manifest.archive_sha256,
    alreadyPresent,
  };
}

module.exports = publishBridgeArtifacts;
module.exports.publicationLocation = publicationLocation;
