import {describeFile} from './step-metadata.js';
self.onmessage=async({data})=>{
  try{self.postMessage(await describeFile(data))}
  catch{self.postMessage(null)}
};
