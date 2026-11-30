// Fail before creating a release whose external toolkit cannot use this App.
module.exports = async function beforePack(context) {
  const {pathToFileURL}=require('node:url');
  const path=require('node:path');
  const {checkThemeMaker}=await import(pathToFileURL(path.join(__dirname,'check-theme-maker.mjs')).href);
  const {checkRuntime}=await import(pathToFileURL(path.join(__dirname,'check-runtime.mjs')).href);
  const {checkGenerated}=await import(pathToFileURL(path.join(__dirname,'check-generated.mjs')).href);
  const {checkEditorSource}=await import(pathToFileURL(path.join(__dirname,'check-editor-source.mjs')).href);
  const {checkLicenses}=await import(pathToFileURL(path.join(__dirname,'check-licenses.mjs')).href);
  const {checkSecurity}=await import(pathToFileURL(path.join(__dirname,'check-security.mjs')).href);
  await checkSecurity();
  await checkLicenses();
  await checkGenerated();
  await checkEditorSource();
  await checkRuntime({online:true,targetVersion:context?.packager?.info?.framework?.version});
  await checkThemeMaker();
  if (context.electronPlatformName === 'darwin') {
    // On POSIX, extraResources excludes matching source paths from app.asar.
    // Keep the command engine in the app; afterPack copies the external kit.
    const config = context.packager.config;
    config.extraResources = config.extraResources.filter(entry => entry.to !== 'theme_maker');
  }
};
