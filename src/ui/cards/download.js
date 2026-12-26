import { stringifyCardFile as pretty } from '../../rule-cards/data.js';
import { splitLibraryPack } from '../../rule-cards/format.js';
import { bindCardDialog } from './context.js';

export function download(doc, filename, value) {
  const url = URL.createObjectURL(new Blob([pretty(value)], { type: 'application/json' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function downloadCardPack(pack, doc = document, onComplete, api) {
  const separate = Array.isArray(pack) ? pack : splitLibraryPack(pack);
  const base = separate[0].ruleset + '-rule-cards';
  if (separate.length === 1) {
    download(doc, base + '.json', separate[0]);
    onComplete?.();
    return 1;
  }
  const dialog = doc.createElement('dialog');
  dialog.className = 'pf-card-dialog';
  dialog.setAttribute('aria-label', '分包导出');
  dialog.innerHTML = `<section class="rc-body"><div class="rc-row">
    <h2>导出 ${separate.reduce((n,p) => n + p.cards.length, 0)} 张规则卡</h2><button data-close>关闭</button></div>
    <p>已分成 ${separate.length} 份，请分别下载。每份都可以单独导入。</p>
    ${separate.map(({ cards }, i) => `<button data-part-index="${i}">下载第 ${i + 1} 份 · ${cards.length} 张</button>`).join('')}
    </section>`;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  let remaining = separate.length;
  for (const button of dialog.querySelectorAll('[data-part-index]')) {
    const i = Number(button.dataset.partIndex);
    button.onclick = () => {
      download(doc, base + '-' + (i + 1) + '-of-' + separate.length + '.json', separate[i]);
      if (!button.textContent.endsWith(' ✓')) {
        button.textContent += ' ✓';
        if (!--remaining) onComplete?.();
      }
    };
  }
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  bindCardDialog(dialog,api);
  doc.body.append(dialog);
  dialog.showModal();
  return separate.length;
}
