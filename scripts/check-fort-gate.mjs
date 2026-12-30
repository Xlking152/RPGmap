// Sampled at the low bridge, the high ledge, and inside the fort.
import { checkGuidedDoor } from './check-guided-door.mjs';
import sheet from '../素材库/山隘升降闸.json' with {type:'json'};

await checkGuidedDoor({
  sheet, seedDir:'output/v441-p2-gate-1230/gm/seed',
  receipt:{files:54,sha256:'f9e8c394f06b5a91eb8b1764c389356282868aad5dc4d79b48e13976bbcc4602'},
  archive:'45da5138f3bfbe49e162046405852b2faf994e93815dfddb3eb2577de74e674f',
  svg:'b239628d9c5eaaa2fdcc6f0fb06134ad673c24220f3e6dee6f841008fedb6747',
  observers:{bridge:[36.75,15.75,0],ledge:[38.25,15.75,3],fort:[41.25,15.75,3]},
  standby:[48.75,15.75,3], inspect:[39.75,14.65],
  neighbors:[sheet.hostFeatureId,'west-bastion','bridge-1','signal-1','signal-2','arsenal-left'],
  lights:Array.from({length:8},(_,i)=>['auto-light-signal-'+(i+1),'lit']),
  linkedLights:8, initial:{[sheet.objectId]:{open:false}},
});
