import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
export function resolveDom(){
  if(process.env.INSPECT_JSDOM)return require.resolve(process.env.INSPECT_JSDOM);
  try{return require.resolve('jsdom')}
  catch(error){if(error.code==='MODULE_NOT_FOUND')return null;throw error}
}
export const domPath=resolveDom();
export const JSDOM=domPath?require(domPath).JSDOM:null;
