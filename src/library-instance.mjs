// Electron scopes its native single-instance lock to the userData directory.
// Claim it before any library IO; retain it through the complete quit/flush.
export function claimLibraryInstance(app,{activate,onError=error=>console.error('[second-instance]',error)}={}) {
  if(!app.requestSingleInstanceLock())return {owned:false};
  let ready=false,pending=false,closing=false,running;
  const drain=()=>{
    if(!ready||!pending||closing||running)return;
    pending=false;
    running=Promise.resolve().then(activate).catch(onError).finally(()=>{running=null;drain();});
  };
  const requestActivation=()=>{if(!closing){pending=true;drain();}};
  app.on('second-instance',requestActivation);
  app.once('before-quit',()=>{closing=true;pending=false;});
  return {
    owned:true,
    requestActivation,
    ready(){ready=true;drain();},
    get idle(){return running||Promise.resolve();},
  };
}
