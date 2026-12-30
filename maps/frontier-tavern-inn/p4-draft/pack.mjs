import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
const p=fileURLToPath(new URL('./',import.meta.url));
const source=()=>sharp(p+'master.png');
for(const [name,width,height] of [['hearth',550,300],['entry',360,240],['booth',450,280]]){
 await source().resize(width,height,{fit:'fill'}).webp({quality:92}).toFile(p+name+'.webp');
}
const mid=await source().extract({left:634,top:0,width:509,height:887}).resize(75,130,{fit:'fill'}).png().toBuffer();
const parts=[];
for(const [left,x] of [[0,0],[1143,730]])parts.push({left:x,top:0,input:await source().extract({left,top:0,width:631,height:887}).resize(90,130,{fit:'fill'}).png().toBuffer()});
for(let i=0;i<8;i++)parts.push({input:mid,top:0,left:90+i*80});
const tile=await source().extract({left:634,top:0,width:509,height:887}).resize(80,130,{fit:'fill'}).png().toBuffer();
for(const entry of parts.slice(2))entry.input=tile;
const unit=await sharp({create:{width:820,height:130,channels:4,background:'#00000000'}}).composite(parts).png().toBuffer();
await sharp({create:{width:1640,height:130,channels:4,background:'#00000000'}}).composite([{input:unit,left:0,top:0},{input:unit,left:820,top:0}]).webp({quality:93}).toFile(p+'runner.webp');