import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
export function nativePath(command){
  if(!platform)throw new Error('No native target for '+process.platform);
  const dir=fileURLToPath(new URL('../native/'+platform+'/',import.meta.url));
  return join(dir,command+(process.platform==='win32'?'.exe':''));
}
export const native=!!platform&&['chstep','chverify'].every(command=>existsSync(nativePath(command)));
