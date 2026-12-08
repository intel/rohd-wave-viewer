// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const publish = require('../gh_actions/publish_bridge_artifacts.cjs');

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-publication-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const workspace = path.join(directory, 'source');
  const artifactDirectory = path.join(directory, 'artifact');
  const contractPath = 'packages/dart_wellen/tool/bridge_artifacts.json';
  const manifestPath = 'packages/dart_wellen/tool/bridge_artifacts.build.json';
  const archive = Buffer.from('fixture compressed bundle');
  const manifest = {
    version: '0.1.2',
    bridge_version: '2.8.0',
    profile: 'release',
    archive_url: 'https://github.com/example/viewer/releases/download/dart-wellen-0.1.2/dart_wellen-0.1.2-web.tar.gz',
    archive_sha256: createHash('sha256').update(archive).digest('hex'),
    source_commit: 'a'.repeat(40),
    files: { 'web/pkg/wellen_bridge_bg.wasm': createHash('sha256').update(archive).digest('hex') },
  };
  const calls = [];
  const pubDevCalls = [];
  const state = {
    release: undefined,
    assets: [],
    existingBytes: archive,
    lookupError: undefined,
  };
  const asset = {
    id: 2,
    name: 'dart_wellen-0.1.2-web.tar.gz',
    browser_download_url: manifest.archive_url,
  };
  const metadataAsset = {
    id: 3,
    name: `${asset.name}.json`,
    browser_download_url: `${asset.browser_download_url}.json`,
  };
  const github = {
    rest: {
      repos: {
        async getReleaseByTag(options) {
          calls.push(['lookup', options]);
          if (state.lookupError) throw state.lookupError;
          if (!state.release) throw Object.assign(new Error('Not Found'), { status: 404 });
          return { data: state.release };
        },
        async createRelease(options) {
          calls.push(['create', options]);
          return { data: { id: 1, html_url: 'https://github.com/example/viewer/releases/tag/dev' } };
        },
        listReleaseAssets() {},
        async getReleaseAsset(options) {
          calls.push(['download', options]);
          return {
            data: options.asset_id === metadataAsset.id
              ? (state.existingMetadata ?? Buffer.from(JSON.stringify(manifest)))
              : state.existingBytes,
          };
        },
        async uploadReleaseAsset(options) {
          calls.push(['upload', options]);
          if (state.uploadError && (!state.failUploadName || state.failUploadName === options.name)) {
            throw state.uploadError;
          }
          const uploaded = options.name === metadataAsset.name ? metadataAsset : asset;
          state.assets.push(uploaded);
          if (uploaded === metadataAsset) state.existingMetadata = options.data;
          else state.existingBytes = options.data;
          return { data: uploaded };
        },
        async deleteReleaseAsset(options) {
          calls.push(['delete', options]);
          if (state.deleteError) throw state.deleteError;
          state.assets = state.assets.filter((item) => item.id !== options.asset_id);
        },
      },
    },
    async paginate(method, options) {
      assert.equal(method, github.rest.repos.listReleaseAssets);
      calls.push(['list', options]);
      return state.assets;
    },
  };
  async function writeManifest() {
    const { archive_sha256, source_commit, files, ...contract } = manifest;
    contract.files = Object.keys(files);
    for (const [root, filename, data] of [
      [workspace, contractPath, contract],
      [artifactDirectory, manifestPath, manifest],
    ]) {
      const target = path.join(root, filename);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, JSON.stringify(data));
    }
  }
  await writeManifest();
  await fs.mkdir(path.join(artifactDirectory, 'build'));
  const archivePath = path.join(artifactDirectory, 'build', asset.name);
  await fs.writeFile(archivePath, archive);
  const options = {
    github,
    context: { repo: { owner: 'example', repo: 'viewer' }, sha: 'a'.repeat(40) },
    workspace,
    artifactDirectory,
    fetchPubDev: async (...args) => {
      pubDevCalls.push(args);
      if (state.pubDevError) throw state.pubDevError;
      return { status: state.pubDevStatus ?? 404 };
    },
  };
  return {
    options, calls, pubDevCalls, manifest, writeManifest, state, asset, metadataAsset, archive, archivePath, manifestPath,
  };
}

test('creates the versioned release and uploads the exact verified bundle', async (t) => {
  const f = await fixture(t);
  const result = await publish(f.options);
  const created = f.calls.find(([name]) => name === 'create')[1];
  assert.equal(created.target_commitish, f.options.context.sha);
  assert.equal(created.tag_name, 'dart-wellen-0.1.2');
  assert.equal(created.prerelease, false);
  assert.equal(created.draft, false);
  assert.equal(created.make_latest, 'false');
  const uploaded = f.calls.find(([name]) => name === 'upload')[1];
  assert.deepEqual(uploaded.data, f.archive);
  assert.equal(uploaded.name, f.asset.name);
  assert.equal(result.assetUrl, f.manifest.archive_url);
  assert.equal(result.alreadyPresent, false);
  const uploads = f.calls.filter(([name]) => name === 'upload').map(([, options]) => options);
  assert.equal(uploads.length, 2);
  assert.equal(uploads[1].name, `${f.asset.name}.json`);
  assert.deepEqual(JSON.parse(uploads[1].data), f.manifest);
});

test('publishes the matching native archive alongside the web release', async (t) => {
  const f = await fixture(t);
  const filename = 'dart_wellen-0.1.2-native.tar.gz';
  const checksum = createHash('sha256').update(f.archive).digest('hex');
  const nativeManifest = {
    ...f.manifest,
    archive_url: f.manifest.archive_url.replace('-web.tar.gz', '-native.tar.gz'),
    files: {
      'native/linux-x64/libwellen_bridge.so': checksum,
      'native/macos-arm64/libwellen_bridge.dylib': checksum,
      'native/macos-x64/libwellen_bridge.dylib': checksum,
    },
  };
  await fs.writeFile(path.join(f.options.artifactDirectory, 'build', filename), f.archive);
  await fs.writeFile(
    path.join(f.options.artifactDirectory, 'packages/dart_wellen/tool/native_artifacts.build.json'),
    JSON.stringify(nativeManifest),
  );
  await publish({ ...f.options, kind: 'native' });
  assert.deepEqual(
    f.calls.filter(([name]) => name === 'upload').map(([, options]) => options.name),
    [filename, `${filename}.json`],
  );
  nativeManifest.files['native/linux-x64/libwellen_bridge.so'] = 'bad';
  await fs.writeFile(
    path.join(f.options.artifactDirectory, 'packages/dart_wellen/tool/native_artifacts.build.json'),
    JSON.stringify(nativeManifest),
  );
  f.calls.length = 0;
  await assert.rejects(publish({ ...f.options, kind: 'native' }), /invalid version, profile, or checksums/);
  assert.deepEqual(f.calls, []);
});

test('extracts a release location only when it belongs to the publishing repository', async (t) => {
  const f = await fixture(t);
  assert.deepEqual(
    publish.publicationLocation(f.manifest.archive_url, f.options.context.repo),
    {
      owner: 'example',
      repo: 'viewer',
      tag: 'dart-wellen-0.1.2',
      name: 'dart_wellen-0.1.2-web.tar.gz',
    },
  );
  assert.throws(
    () => publish.publicationLocation(
      'https://github.com/another/viewer/releases/download/dev/bundle.tar.gz',
      f.options.context.repo,
    ),
    /must belong to this GitHub repository/,
  );
});

test('rejects a release tag that does not match the package version', async (t) => {
  const f = await fixture(t);
  f.manifest.archive_url = f.manifest.archive_url.replace('dart-wellen-0.1.2/', 'dart-wellen-commit/');
  await f.writeManifest();
  await assert.rejects(publish(f.options), /tag does not match the package version/);
  assert.deepEqual(f.calls, []);
});

test('an existing identical asset is verified without uploading or moving its tag', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1, html_url: 'existing-release' };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingBytes = Uint8Array.from(f.archive).buffer;
  const result = await publish(f.options);
  assert.equal(result.alreadyPresent, true);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup', 'list', 'download', 'download']);
});

test('an existing different asset is never replaced', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset];
  f.state.existingBytes = Buffer.from('different bundle');
  await assert.rejects(publish(f.options), /different bytes; choose a new release URL/);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup', 'list', 'download']);
});

test('changed build metadata fails before contacting GitHub', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.options.artifactDirectory, f.manifestPath), '{}');
  await assert.rejects(publish(f.options), /differs from the source contract/);
  assert.deepEqual(f.calls, []);
});

test('a corrupt archive fails before contacting GitHub', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.archivePath, 'corrupt');
  await assert.rejects(publish(f.options), /SHA-256 differs/);
  assert.deepEqual(f.calls, []);
});

test('runner-specific bytes use CI checksums without changing the committed contract', async (t) => {
  const f = await fixture(t);
  const bytes = Buffer.from('valid CI build with different machine-specific bytes');
  f.manifest.archive_sha256 = createHash('sha256').update(bytes).digest('hex');
  f.manifest.files['web/pkg/wellen_bridge_bg.wasm'] = f.manifest.archive_sha256;
  await fs.writeFile(f.archivePath, bytes);
  await fs.writeFile(
    path.join(f.options.artifactDirectory, f.manifestPath), JSON.stringify(f.manifest),
  );
  await publish(f.options);
  const uploads = f.calls.filter(([name]) => name === 'upload');
  assert.deepEqual(uploads[0][1].data, bytes);
  assert.equal(JSON.parse(uploads[1][1].data).archive_sha256, f.manifest.archive_sha256);
});

test('metadata for another commit is rejected before GitHub access', async (t) => {
  const f = await fixture(t);
  f.manifest.source_commit = 'b'.repeat(40);
  await fs.writeFile(
    path.join(f.options.artifactDirectory, f.manifestPath), JSON.stringify(f.manifest),
  );
  await assert.rejects(publish(f.options), /tested source commit/);
  assert.deepEqual(f.calls, []);
});

test('an existing different metadata asset is rejected before uploading a missing archive', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.metadataAsset];
  f.state.existingMetadata = Buffer.from('different metadata');
  await assert.rejects(publish(f.options), /different bytes/);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup', 'list', 'download']);
});

test('test-only replacement removes the sidecar first and uploads the verified pair', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingBytes = Buffer.from('old archive');
  f.state.existingMetadata = Buffer.from('old metadata');
  const result = await publish({ ...f.options, replaceAssetsTestOnly: true });
  assert.equal(result.alreadyPresent, false);
  assert.equal(f.pubDevCalls.length, 1);
  assert.equal(f.pubDevCalls[0][0], 'https://pub.dev/api/packages/dart_wellen/versions/0.1.2');
  assert.equal(f.pubDevCalls[0][1].redirect, 'manual');
  assert.equal(f.pubDevCalls[0][1].cache, 'no-store');
  assert.deepEqual(f.calls.map(([name]) => name), [
    'lookup', 'list', 'download', 'download', 'delete', 'delete', 'upload', 'upload',
  ]);
  assert.deepEqual(f.calls.filter(([name]) => name === 'delete').map(([, o]) => o.asset_id), [3, 2]);
  assert.deepEqual(f.calls.filter(([name]) => name === 'upload').map(([, o]) => o.name),
    [f.asset.name, f.metadataAsset.name]);
  f.calls.length = 0;
  assert.equal((await publish({ ...f.options, replaceAssetsTestOnly: true })).alreadyPresent, true);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup', 'list', 'download', 'download']);
  assert.equal(f.pubDevCalls.length, 1);
});

test('test-only replacement fails closed for published or unconfirmed versions', async (t) => {
  for (const [status, error, expected] of [
    [200, undefined, /already published/],
    [403, undefined, /HTTP 403/],
    [500, undefined, /HTTP 500/],
    [302, undefined, /HTTP 302/],
    [undefined, new Error('network unavailable'), /network unavailable/],
    [undefined, new Error('request timed out'), /request timed out/],
  ]) {
    await t.test(String(status ?? error.message), async (child) => {
      const f = await fixture(child);
      f.state.release = { id: 1 };
      f.state.assets = [f.asset, f.metadataAsset];
      f.state.existingBytes = Buffer.from('old archive');
      f.state.pubDevStatus = status;
      f.state.pubDevError = error;
      await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), expected);
      assert.equal(f.pubDevCalls.length, 1);
      assert.equal(f.calls.some(([name]) => name === 'delete' || name === 'upload'), false);
      assert.deepEqual(f.state.assets, [f.asset, f.metadataAsset]);
    });
  }
});

test('test-only retry with missing assets requires unpublished confirmation', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset];
  f.state.pubDevStatus = 200;
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), /already published/);
  assert.equal(f.calls.some(([name]) => name === 'upload'), false);
});

test('test-only replacement repairs metadata alone and preserves identical archive', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingMetadata = Buffer.from('old metadata');
  await publish({ ...f.options, replaceAssetsTestOnly: true });
  assert.deepEqual(f.calls.filter(([name]) => name === 'delete').map(([, o]) => o.asset_id), [3]);
  assert.deepEqual(f.calls.filter(([name]) => name === 'upload').map(([, o]) => o.name),
    [f.metadataAsset.name]);
});

test('replacement failures propagate and a retry repairs a partially replaced pair', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingBytes = Buffer.from('old archive');
  f.state.existingMetadata = Buffer.from('old metadata');
  f.state.uploadError = new Error('upload failed');
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), /upload failed/);
  assert.deepEqual(f.state.assets, []);
  f.state.uploadError = undefined;
  await publish({ ...f.options, replaceAssetsTestOnly: true });
  assert.deepEqual(f.state.assets.map((item) => item.name), [f.asset.name, f.metadataAsset.name]);
});

test('a failed sidecar upload leaves no stale metadata and retry completes it', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingBytes = Buffer.from('old archive');
  f.state.uploadError = new Error('sidecar upload failed');
  f.state.failUploadName = f.metadataAsset.name;
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), /sidecar upload failed/);
  assert.deepEqual(f.state.assets.map((item) => item.name), [f.asset.name]);
  f.state.uploadError = undefined;
  await publish({ ...f.options, replaceAssetsTestOnly: true });
  assert.deepEqual(f.state.assets.map((item) => item.name), [f.asset.name, f.metadataAsset.name]);
});

test('a failed delete aborts before uploading and propagates the error', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1 };
  f.state.assets = [f.asset, f.metadataAsset];
  f.state.existingBytes = Buffer.from('old archive');
  f.state.deleteError = new Error('delete failed');
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), /delete failed/);
  assert.deepEqual(f.state.assets, [f.asset, f.metadataAsset]);
  assert.equal(f.calls.some(([name]) => name === 'upload'), false);
});

test('invalid replacement option and corrupt artifacts fail before GitHub access', async (t) => {
  const f = await fixture(t);
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: 'true' }), /must be a boolean/);
  await fs.writeFile(f.archivePath, 'corrupt');
  await assert.rejects(publish({ ...f.options, replaceAssetsTestOnly: true }), /SHA-256 differs/);
  assert.deepEqual(f.calls, []);
});

test('publication rejects invalid metadata and URLs before contacting GitHub', async (t) => {
  for (const changes of [
    { profile: 'debug' },
    { version: '../escape' },
    { archive_sha256: 'not-a-hash' },
    { archive_url: 'http://github.com/example/viewer/releases/download/dev/bundle.tar.gz' },
    { archive_url: 'https://github.com/another/viewer/releases/download/dev/bundle.tar.gz' },
    { archive_url: 'https://example.invalid/example/viewer/releases/download/dev/bundle.tar.gz' },
    { archive_url: 'https://github.com/example/viewer/releases/download/dev/wrong.tar.gz' },
  ]) {
    await t.test(JSON.stringify(changes), async (child) => {
      const f = await fixture(child);
      Object.assign(f.manifest, changes);
      await f.writeManifest();
      await assert.rejects(publish(f.options));
      assert.deepEqual(f.calls, []);
    });
  }
});

test('existing drafts fail instead of claiming a publicly installable bundle', async (t) => {
  const f = await fixture(t);
  f.state.release = { id: 1, draft: true };
  await assert.rejects(publish(f.options), /draft/);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup']);
});

test('lookup permission and network errors are not treated as missing releases', async (t) => {
  const f = await fixture(t);
  f.state.lookupError = Object.assign(new Error('Permission denied'), { status: 403 });
  await assert.rejects(publish(f.options), /Permission denied/);
  assert.deepEqual(f.calls.map(([name]) => name), ['lookup']);
});
