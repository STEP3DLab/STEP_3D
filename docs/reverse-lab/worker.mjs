import {analyzeSubmission} from './core.mjs';
self.onmessage=async e=>{try{self.postMessage({report:await analyzeSubmission(e.data)})}catch(err){self.postMessage({error:err.message})}};
