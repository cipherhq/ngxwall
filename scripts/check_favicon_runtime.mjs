import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';

const socket=createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p',String(port),'-H','127.0.0.1'],{stdio:'ignore',env:{...process.env,NODE_ENV:'production'}});
try {
 let response;
 for(let attempt=0;attempt<100;attempt++){
  if(child.exitCode!==null)throw Error('Production server exited before favicon check');
  try{response=await fetch(`http://127.0.0.1:${port}/favicon.ico`);break;}catch{await new Promise(resolve=>setTimeout(resolve,100));}
 }
 assert.ok(response,'Production server did not respond');
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-type')??'',/^image\/(x-icon|vnd\.microsoft\.icon)/i);
 const data=new Uint8Array(await response.arrayBuffer());
 assert.ok(data.length>22);
 assert.deepEqual(Array.from(data.slice(0,4)),[0,0,1,0]);
} finally {
 child.kill('SIGTERM');
 await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,3000))]);
 if(child.exitCode===null)child.kill('SIGKILL');
}
