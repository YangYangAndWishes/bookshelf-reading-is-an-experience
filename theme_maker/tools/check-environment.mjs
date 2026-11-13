import {loadRuntime,cli,parseArgs,ensure} from './lib/common.mjs';
import {runApplication} from './lib/launcher.mjs';
cli(async()=>{
  const usage='node tools/check-environment.mjs [--app <App executable>]';
  const args=parseArgs(process.argv.slice(2),usage);
  if(args.help){console.log(usage);return}
  ensure(!args.positional.length&&!args.options.report,usage);
  if(!args.options.standalone){await runApplication('info',[],args.options);return}
  const {canvas,compatibility}=await loadRuntime();const probe=canvas.createCanvas(2,2);await canvas.loadImage(probe.toBuffer('image/png'));
  console.log(JSON.stringify({passed:true,mode:'maintainer-standalone',node:process.versions.node,toolkitVersion:compatibility.toolkitVersion,themeFormatVersion:compatibility.themeFormatVersion,runtimeFiles:compatibility.runtime.files.length,nativeImageLibrary:true},null,2));
});
