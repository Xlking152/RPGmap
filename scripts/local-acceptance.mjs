// Only standalone checks of a pre-existing build need checkout binding.
// The builder verifies its own fresh stage, including dirty development builds.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

export function selectStage(root, args, ci = process.env.GITHUB_ACTIONS === 'true') {
  const { values } = parseArgs({args, options: {
    stage: {type:'string'}, installed: {type:'string'}, release: {type:'boolean'},
  }});
  for (const option of ['stage','installed']) {
    if (values[option] !== undefined && !values[option].trim()) throw Error('--' + option + ' 不能为空');
  }
  const stable = ci || values.release;
  const stage = values.stage ?? path.join(root, stable ? 'artifact' : 'artifact/dev', 'desktop-stage');
  return {stage:path.resolve(stage), installed:values.installed,
    channel: stable ? 'release' : values.stage ? undefined : 'development'};
}

export function checkoutIdentity(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding:'utf8', windowsHide:true }).trim();
  const commit = git('rev-parse','HEAD');
  if (process.env.GITHUB_ACTIONS === 'true') {
    // Upgrade jobs download untracked fixtures into the checkout.
    assert.equal(commit,process.env.GITHUB_SHA,'候选提交与检出的源码不一致');
  } else {
    assert.ok(!git('status','--porcelain'),'本机预构建验收需要干净提交。未提交的工作区请使用一键MCP测试或 dev:desktop。');
  }
  const { version } = JSON.parse(readFileSync(path.join(root,'package.json'),'utf8'));
  return { version, commit };
}

export function assertCandidate({ version, source }, checkout, {channel, fixtureCommit} = {}) {
  const actual = source.channel === 'development' ? 'development' : 'release';
  if (channel) assert.equal(actual,channel,'开发版与正式版验收路径不匹配');
  assert.equal(source.sourceDirty,false,'验收包必须来自干净提交');
  assert.equal(source.version,version,'安装清单与构建版本不一致');
  if (fixtureCommit !== undefined) {
    assert.match(fixtureCommit,/^[a-f0-9]{40}$/i);
    assert.equal(source.commit,fixtureCommit,'历史升级输入与指定提交不符');
    return;
  }
  assert.equal(version,checkout.version,'验收包与当前版本不符');
  assert.equal(source.commit,checkout.commit,'验收包与当前提交不符，请重新构建。');
}
