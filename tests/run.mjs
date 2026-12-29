// Run from a clean checkout after restoring the pinned browser dependencies.
import {spawnSync} from 'node:child_process';
import {existsSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as module from 'node:module';
import {native} from './native-helpers.mjs';
import {domPath} from './optional-dom.mjs';

if(!module.registerHooks){
  console.error('Use Node.js 22.15+ or a newer LTS version with module.registerHooks().');
  process.exit(1);
}
const root=new URL('../',import.meta.url);
const required=['assets/drive.step','vendor/occt/occt-import-js.js','vendor/occt/occt-import-js.wasm'];
for(const file of required){
  if(!existsSync(new URL(file,root))){
    console.error('Missing '+file+'. Run python3 tools/prepare.py from the repository root first.');
    process.exit(1);
  }
}
const env={...process.env};
if(domPath)env.INSPECT_JSDOM=domPath;
else console.log('Skipping DOM tests. Install jsdom to exercise browser controls.');
if(!native)console.log('Skipping native STEP integration tests. See native/BUILD.md to build the helpers.');
if(!env.CLEARANCE_OCP_PYTHON)console.log('Skipping optional Python geometry checks unless an OCP interpreter is configured.');
const files=readdirSync(new URL('tests/',root)).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>'tests/'+f);
const result=spawnSync(process.execPath,['--test','--test-concurrency=4',...files],{
  cwd:fileURLToPath(root),env,stdio:'inherit'
});
if(result.error)throw result.error;
process.exitCode=result.status??1;
