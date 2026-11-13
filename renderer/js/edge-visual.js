/* This surface only shows the current App image and one confirmation control. */
(async()=>{
  const state=await window.edgeVisual.state(),frame=document.getElementById('frame'),image=document.getElementById('snapshot');
  Object.assign(frame.style,{width:state.size.width+'px',height:state.size.height+'px',transform:`translate(${state.start.x}px,${state.start.y}px)`});
  Object.assign(image.style,{left:state.content.x+'px',top:state.content.y+'px',width:state.content.width+'px',height:state.content.height+'px'});
  document.getElementById('caption').textContent=state.content.y>15?state.title:'';
  image.src=state.image;await image.decode();
  const button=document.getElementById('confirm');button.hidden=state.kind!=='peek';
  const buttonTransform=point=>`translate(${point.x-state.end.x}px,${point.y-state.end.y}px)`;
  if(state.kind==='peek')button.style.transform=buttonTransform(state.start);
  const angle={left:0,right:180,top:90,bottom:270}[state.side];
  button.querySelector('svg').style.transform=`rotate(${angle}deg)`;
  button.onclick=()=>window.edgeVisual.confirm();
  let animation;
  window.edgeVisualSlide=async(to,duration)=>{
    const from=getComputedStyle(frame).transform;
    animation?.cancel();frame.style.transform=from;
    animation=frame.animate([{transform:from},{transform:`translate(${to.x}px,${to.y}px)`}],{duration,easing:'cubic-bezier(.22,.7,.28,1)',fill:'forwards'});
    const buttonAnimation=state.kind==='peek'?button.animate([{transform:getComputedStyle(button).transform},{transform:buttonTransform(to)}],{duration,easing:'cubic-bezier(.22,.7,.28,1)',fill:'forwards'}):null;
    try{await animation.finished;frame.style.transform=`translate(${to.x}px,${to.y}px)`;animation.cancel();if(buttonAnimation){button.style.transform=buttonTransform(to);buttonAnimation.cancel();}return true;}catch{return false;}
  };
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  await window.edgeVisual.ready();
})();
