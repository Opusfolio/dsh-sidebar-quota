import assert from 'node:assert/strict';
import test from 'node:test';
import { createQwenSession, verificationUrl } from '../lib/qwen-auth.js';
import { runQwen } from '../lib/qwen.js';
import { apply } from '../lib/index.js';

const signal = new AbortController().signal;
const url = 'https://account.qianwenai.com/device/verify?app_type=test&lang=zh&auth_token=fixture&oauth_callback=mock';
const begin = {data:{events:[{event:'device_code',verification_url:url,expires_in_seconds:120,token:'never-export'}]}};
const success = {data:{events:[{event:'success',authenticated:true,user:{email:'private'}}]}};
const windows = [{period:'monthly',percent:11,resetsAt:null}];
const tick = () => new Promise(r => setImmediate(r));

test('OAuth commands accept no arbitrary arguments, use CLI only, with bounded time and filtered environment', async () => {
  const calls=[];
  const opts={find:async()=>({entry:'official.js'}),electron:false,env:{HOME:'home',DSH_TOKEN:'never-export'},
    run:async(_,args,options)=>{calls.push({args,options});return {stdout:'{}'};}};
  for(const op of ['begin','complete','auth logout']) await runQwen(op,signal,opts);
  assert.deepEqual(calls.map(c=>c.args.slice(1)),[['auth','login','--init-only','--format','json'],['auth','login','--complete','--timeout','300','--format','json']]);
  for(const {options} of calls){assert.deepEqual(options.env,{HOME:'home'});assert(!options.shell);assert(options.timeout<=310000);assert.equal(options.signal,signal);}
});

test('rejects external lookalikes and non-HTTPS sign-in URLs',()=>{
  assert.equal(verificationUrl(url),url);
  for(const value of [false,'javascript:alert(1)','http://platform.qianwenai.com','https://attacker.qianwenai.com','https://platform.qianwenai.com.fake.org',
    'https://platform.qianwenai.com@fake.org','https://u:p@www.qianwen.com','https://www.qianwen.com:442/','https://www.qianwen.com/\\evil']) assert.equal(verificationUrl(value),null);
});

test('manual retry accepts the official account host but never opens or forwards lookalikes',async()=>{
  const bad={data:{events:[{event:'device_code',verification_url:url.replace('account.qianwenai.com','account.qianwenai.com.example.org')}]}};
  let count=0;const session=createQwenSession({read:async()=>({status:'expired'}),run:async op=>op==='begin'?(++count===1?bad:begin):success});
  await session.quota(signal);
  assert.deepEqual(await session.start(false),{phase:'blocked-link'});
  const retry=await session.start(false);
  assert.equal(retry.phase,'waiting');assert.equal(retry.url,url);await tick();assert.equal(session.check().phase,'success');
  session.dispose();
});

test('one flow across tabs; stale quota labelled on expiry; success clears old quota and private data',async()=>{
  let status='ready',finish;
  const calls=[];
  const session=createQwenSession({now:()=>5000,read:async()=>({status,windows:status==='ready'?windows:[]}),
    run:async op=>{calls.push(op);return op==='begin'?begin:new Promise(r=>{finish=r;});}});
  await session.quota(signal);
  assert.equal((await session.start(true)).phase,'idle');
  status='expired'; const q=await session.quota(signal);
  assert.deepEqual(q.previous,{at:5000,windows});assert(q.canAuto);
  const [a,b]=await Promise.all([session.start(true),session.start(true)]);
  assert.deepEqual(a,{phase:'waiting',url,expiresAt:125000,initiated:true});assert(!b.initiated);
  assert.equal((await session.quota(signal)).pending,true);
  assert.deepEqual(calls,['begin','complete']);finish(success);await tick();
  assert.deepEqual(session.check(),{phase:'success'});
  status='network';assert.equal((await session.quota(signal)).previous,undefined);
  session.dispose();
});

test('sign-out drops cache, cancellation aborts CLI; only fresh login resets auto-start guard',async()=>{
  let status='ready',stop; const calls=[];
  const session=createQwenSession({read:async()=>({status,windows:status==='ready'?windows:[]}),run:async(op,s)=>{
    calls.push(op);if(op==='begin')return begin;stop=s;return new Promise(resolve=>s.addEventListener('abort',()=>resolve(success)));}});
  await session.quota(signal);
  for(const issue of ['network','signed-out','timeout']){
    status=issue;const q=await session.quota(signal);assert.equal(!!q.previous,issue==='network');assert(!q.canAuto);await session.start(true);
  }
  assert.deepEqual(calls,[]);status='expired';await session.quota(signal);await session.start(true);
  session.cancel();assert(stop.aborted);await tick();assert.deepEqual(session.check(),{phase:'cancelled'});
  await session.quota(signal);await session.start(true);assert.equal(calls.length,2);
  status='ready';await session.quota(signal);status='expired';assert((await session.quota(signal)).canAuto);
  await session.start(true);session.dispose();assert(stop.aborted);assert.equal(calls.length,4);
});

test('failed, expired and already authenticated login results are sanitized; no looping',async()=>{
  for(const [initial,terminal,phase] of [[begin,{data:{events:[{event:'expired'}]}},'timeout'],[begin,{data:{events:[{event:'error',message:'private'}]}},'failed'],
    [{data:{events:[{event:'already_authenticated',authenticated:true,user:'private'}]}},null,'success'],[{data:{events:[{event:'device_code',verification_url:'file:///x'}]}},null,'blocked-link'],
    [{status:'network'},null,'network-error'],[{data:{events:[]}},null,'init-failed']]){
    const session=createQwenSession({read:async()=>({status:'expired'}),run:async op=>op==='begin'?initial:terminal});
    await session.quota(signal);await session.start(true);await tick();assert.deepEqual(session.check(),{phase});
    assert.equal((await session.start(true)).phase,'idle');session.dispose();
  }
});

test('owner-only auth endpoints reject custom payloads; disposal closes each route',async()=>{
  const routes=[],off=[];const ctx={inject:(_,install)=>install(ctx),connection:{fetch:{register:r=>routes.push(r)}},effect:fn=>off.push(fn())};apply(ctx);
  const auth=routes.filter(r=>r.path.includes('/qwen-login-'));assert.equal(auth.length,4);
  const request=(r,payload)=>r.fetch(new Request('http://localhost'+r.path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',method:r.path.slice(5),rpcId:crypto.randomUUID(),payload})}));
  for(const r of auth){assert.equal((await request(r,{url:'https://invalid'})).status,400);const res=await request(r,{});assert.equal(res.headers.get('cache-control'),'no-store');assert.equal((await res.json()).result.value.phase,'idle');}
  off.reverse().forEach(f=>f());for(const r of auth)assert.equal((await request(r,{})).status,503);
});
