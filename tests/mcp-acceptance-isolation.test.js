import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withScratch, withTestWorld } from '../scripts/mcp-test-runtime.mjs';

test('MCP acceptance ignores existing profile settings and removes the session after a failed check', async () => {
  await withScratch(tmpdir(), 'rpgmap-test-profile-', async profile => {
    const discovery = path.join(profile, 'runtime-endpoint.json');
    await writeFile(discovery, 'existing profile');
    const previous = process.env;
    let session;
    try {
      process.env = { ...previous, RPGMAP_DATA_DIR: profile, RPGMAP_DISCOVERY_DIR: profile,
        RPGMAP_MCP_URL: 'http://127.0.0.1:1/mcp', RPGMAP_MCP_ENABLED: '0', RPGMAP_MCP_READONLY: '1' };
      await assert.rejects(withTestWorld(null, async ({ start, rpc }) => {
        const catalog = await start();
        session = path.dirname(catalog.connection.dataDirectory);
        assert.notEqual(session, profile);
        assert.equal(catalog.connection.mcpReadOnly, false);
        assert.equal(catalog.worlds.length, 0);
        assert.ok((await rpc('tools/list', {}, 'stdio')).tools.some(t => t.name === 'move_token'));
        throw new Error('planned interruption');
      }), /planned interruption/);
    } finally {
      process.env = previous;
    }
    await assert.rejects(access(session), { code: 'ENOENT' });
    assert.equal(await readFile(discovery, 'utf8'), 'existing profile');
  });
});

test('MCP scratch cleanup refuses a directory with a changed ownership marker', async () => {
  await withScratch(tmpdir(), 'rpgmap-test-guard-', async parent => {
    let marker;
    await assert.rejects(withScratch(parent, 'child-', async dir => {
      marker = path.join(dir, '.mcp-test');
      await writeFile(marker, 'different owner');
    }), { code: 'ERR_ASSERTION' });
    assert.equal(await readFile(marker, 'utf8'), 'different owner');
  });
});
