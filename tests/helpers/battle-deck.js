import { defaultExtractItemsBySource, resolvePrimaryWeaponAction } from '../../src/ui/combat-hud.js';
import { battleModel, shortcutDisplay } from '../../src/ui/battle/model.js';
import { describeLearnedSpell, isSupportedSpell, spellAutomation } from '../../src/actions/spell-cast.js';

export function battleRows(actor,ruleset,worldSettings={}) {
  const api={ruleset,getState:()=>({preferences:{worldV2:{settings:worldSettings}}}),
    actions:{quickSpell:(item,casting)=>isSupportedSpell(item,ruleset)
      ? (casting?describeLearnedSpell(item,casting,ruleset):spellAutomation(item.id,ruleset)) : null}};
  const derived=ruleset.actor.derive(actor,{includeStandardSkills:true});
  const groups=defaultExtractItemsBySource(actor,derived,[{source:'actions',filter:{splitWeapons:true}},{source:'spells'}],null,ruleset);
  const primary=resolvePrimaryWeaponAction(actor,{ruleset,itemsBySource:groups,worldSettings});
  const model=battleModel({actor,derived},api,{groups,primary});
  return model.rows.map(row=>shortcutDisplay(api,model,row));
}
