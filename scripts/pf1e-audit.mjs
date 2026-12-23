// The ledger lives alongside the private packs. It contains source titles
// and attributions; only aggregate counts belong in a public build report.
export function auditBook(scan, groups, reports={}) {
  const pages=scan.pages.map(page=>({...page, count:0, categories:{}}));
  const byFile=new Map(pages.map(page=>[page.file.toLowerCase(),page]));
  const seen=new Map(), unresolved=[], collisions=[], missing=[], application=[];
  for (const [category,items] of Object.entries(groups)) {
    for (const item of items) {
      if (!item.id || !item.name) { unresolved.push({category,file:item.sourceFile,reason:'缺少名称或标识'}); continue; }
      const ref={id:item.id,category,file:item.sourceFile,anchor:item.sourceAnchor};
      if (seen.has(item.id)) collisions.push([seen.get(item.id),ref]);
      else seen.set(item.id,ref);
      const page=byFile.get(item.sourceFile?.toLowerCase());
      if (!page) {
        if (/^(gear-|preset-|chm-combat-)/.test(item.id) || item.sourceFile==='archetypes.json') application.push(ref);
        else missing.push(ref);
        continue;
      }
      page.categories[category]=(page.categories[category]||0)+1;
      page.count++;
    }
  }
  const identified=new Set(scan.duplicates.map(d=>d.file));
  const tables=new Set(scan.spellLists.lists.map(list=>list.file));
  const pending=new Set(scan.pending.map(row=>row.file));
  for (const page of pages) {
    if (page.count) page.status='parsed';
    else if (tables.has(page.file)) page.status='spell-list';
    else if (pending.has(page.file)) page.status='pending';
    else if (identified.has(page.file)) page.status='duplicate';
    else if (page.status==='unindexed') page.status='unindexed';
    else if (page.status!=='metadata') page.status='reference';
  }
  const byStatus={};
  for (const page of pages) byStatus[page.status]=(byStatus[page.status]||0)+1;
  const summary={pages:pages.length,byStatus,pending:scan.pending.length+unresolved.length,
    duplicates:scan.duplicates.length,collisions:collisions.length,missingSource:missing.length,application:application.length,
    levelConflicts:scan.spellLists.conflicts.length,listUnmatched:scan.spellLists.unmatched.length};
  return {summary,pages,pending:[...scan.pending,...unresolved],duplicates:scan.duplicates,spellLists:scan.spellLists,
    collisions,missing,application,...reports};
}
