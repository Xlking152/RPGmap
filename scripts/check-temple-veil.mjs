// Reuse the v4.4.0 campaign from the iron lamp check. Two lamps are off.
import { checkGuidedDoor } from './check-guided-door.mjs';
import sheet from '../素材库/神殿嵌石屏.json' with {type:'json'};

await checkGuidedDoor({
  sheet, seedDir:'output/v441-p2-iron-1230/probe-seed-1244/seed-temple',
  receipt:{files:46,sha256:'78a77683152fcb498029dbed151ac7932a1c84e3e2b5bd7780768d7914bcb36c'},
  archive:'5369182eebd9c88e05ca0e5c38b917bd7739372073f4914c0b2b63708d6d5e7d',
  svg:'2f6077efffa51b965fd59a2978c1b190a5c7a5e9d161a1d88d2d5dcb2d2e3485',
  observers:{north:[26.25,11.25,0],south:[26.25,14.25,0],steps:[26.25,9,-1.5],
    northDark:[26.25,11.25,0,true],southDark:[26.25,14.25,0,true],stepsDark:[26.25,9,-1.5,true]},
  standby:[26.25,18.75,0], inspect:[25,12.75],
  neighbors:[sheet.hostFeatureId,'sanctum-east','arch-3','rosette-5','votive-3','votive-10'],
  lights:[
    ...Array.from({length:13},(_,i)=>['auto-light-votive-'+(i+1),'lit']),
    ...Array.from({length:5},(_,i)=>['auto-light-holder-'+(i+1),[0,3].includes(i)?'extinguished':'lit']),
  ],
  linkedLights:18, initial:{},
});
