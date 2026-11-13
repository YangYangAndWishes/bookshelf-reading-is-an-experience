const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function edgeGeometry(window,screen,side,ratio=.1,trigger=null){
  const vertical=side==='left'||side==='right';
  const width=Math.min(screen.width,vertical?Math.max(1,Math.round(window.width*ratio)):window.width);
  const height=Math.min(screen.height,vertical?window.height:Math.max(1,Math.round(window.height*ratio)));
  const peek={width,height,
    x:side==='left'?screen.x:side==='right'?screen.x+screen.width-width:clamp(window.x,screen.x,screen.x+screen.width-width),
    y:side==='top'?screen.y:side==='bottom'?screen.y+screen.height-height:clamp(window.y,screen.y,screen.y+screen.height-height),
  };
  // The whole edge bar is actionable. If triggered beyond the window's old
  // extent, keep the preview under the pointer so it does not immediately retract.
  if(trigger){
    if(vertical&&(trigger.y<peek.y||trigger.y>=peek.y+height))peek.y=clamp(trigger.y-height/2,screen.y,screen.y+screen.height-height);
    if(!vertical&&(trigger.x<peek.x||trigger.x>=peek.x+width))peek.x=clamp(trigger.x-width/2,screen.x,screen.x+screen.width-width);
    peek.x=Math.round(peek.x);peek.y=Math.round(peek.y);
  }
  const hidden={x:window.x,y:window.y};
  if(side==='left')hidden.x=screen.x-window.width;
  if(side==='right')hidden.x=screen.x+screen.width;
  if(side==='top')hidden.y=screen.y-window.height;
  if(side==='bottom')hidden.y=screen.y+screen.height;
  if(trigger){if(vertical)hidden.y=peek.y;else hidden.x=peek.x;}
  const partial={x:vertical?(side==='left'?peek.x+width-window.width:peek.x):peek.x,
    y:vertical?peek.y:(side==='top'?peek.y+height-window.height:peek.y)};
  return {peek,hidden,partial,screen:{...screen},window:{...window}};
}
