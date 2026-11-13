import {join,resolve} from 'node:path';

export function initializeAppIdentity(app) {
  // “书架” is the product name. The existing profile directory below is a stable
  // compatibility key, not branding; preserve it and explicit CLI/test profiles.
  const defaultProfile=join(app.getPath('appData'),app.getName());
  if(resolve(app.getPath('userData'))===resolve(defaultProfile)&&!app.commandLine.hasSwitch('user-data-dir')){
    app.setPath('userData',join(app.getPath('appData'),'bookshelf-lite'));
  }
  app.setName('书架');
}
