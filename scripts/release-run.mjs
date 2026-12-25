import { readFile } from 'node:fs/promises';

// Only the most recent push build of the requested main commit can supply release assets.
export function selectBuild(response, commit) {
  const run = response.workflow_runs?.[0];
  if (!/^[a-f0-9]{40}$/.test(commit) || !Number.isSafeInteger(run?.id) || run.id < 1 ||
    run.path !== '.github/workflows/desktop-build.yml' || run.event !== 'push' ||
    run.head_branch !== 'main' || run.head_sha !== commit || run.status !== 'completed' || run.conclusion !== 'success') {
    throw new Error('当前 main 提交尚未通过完整的桌面构建与测试。');
  }
  return run.id;
}

export function verifyTestedInstaller(report, receipt, version, commit) {
  const installer = receipt.build?.installer;
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[34]\.\d+\.\d+$/.test(version) ||
    receipt.sourceCommit !== commit || receipt.version !== version || receipt.sourceDirty !== false ||
    !/^[a-f0-9]{64}$/.test(installer?.sha256) || !Number.isSafeInteger(installer.bytes) || installer.bytes <= 0 ||
    installer.file !== 'RPGmap-Setup-' + version + '.exe' ||
    report.mode !== 'release' || report.passed !== true || report.dirty !== false ||
    report.commit !== commit || report.version !== version || !Array.isArray(report.missing) || report.missing.length !== 0 ||
    !Array.isArray(report.steps) || !report.steps.length || report.steps.some(step => step.passed !== true) ||
    report.installer?.commit !== commit || report.installer.file !== installer.file ||
    report.installer.bytes !== installer.bytes || report.installer.sha256 !== installer.sha256) {
    throw new Error('安装器、源码提交或 MCP 验收报告不匹配。');
  }
  return installer.sha256;
}

if (import.meta.main) {
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  const [command, first, second, version] = process.argv.slice(2);
  const commit = process.env.RELEASE_COMMIT;
  if (command === 'select') console.log(selectBuild(await json(first), commit));
  else if (command === 'verify') console.log(verifyTestedInstaller(await json(first), await json(second), version, commit));
  else throw new Error('Expected select or verify');
}
