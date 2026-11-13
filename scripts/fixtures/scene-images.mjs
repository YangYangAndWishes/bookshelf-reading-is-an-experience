import {createCanvas} from '@napi-rs/canvas';
export function sceneTestImages(){
  const decoration=createCanvas(260,620),d=decoration.getContext('2d');
  d.fillStyle='#41766d';d.fillRect(0,60,260,120);d.fillRect(105,180,50,440);
  const foreground=createCanvas(360,500),f=foreground.getContext('2d');
  f.fillStyle='#ab7753';f.fillRect(60,160,240,260);f.fillRect(80,410,35,90);f.fillRect(245,410,35,90);
  return {decoration:decoration.toDataURL(),foreground:foreground.toDataURL()};
}
