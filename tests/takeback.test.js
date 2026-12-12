import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {stat} from 'node:fs/promises';
import {desk} from '../desk/orders.js';
import {app} from '../desk/http.js';
import {takeback} from '../quote/takeback.js';

const when=()=>new Date('2026-12-12T08:00:00Z');
const plan={items:[{room:'kitchen',device:'table'}],recycling:['pine-c']};
const fail=(code,fn)=>assert.throws(fn,error=>error.code===code);
function model(t) {
  const work=desk(':memory:',when);
  t.after(()=>work.close());
  return work;
}
function arrive(work) {
  let n=0;
  const act=(kind,input={},key='key-'+kind+'-'+(++n))=>
    work.operate('pine',kind,key,{revision:work.survey('pine').revision,...input});
  act('survey',plan);
  act('quote');
  act('schedule',{day:'2026-12-14'});
  return act;
}

test('handover evaluation offers site choices and judges redeemability by category and place',t=>{
  const work=model(t);
  arrive(work);
  const options=work.handover('pine',{});
  assert.deepEqual(options.rooms,[{id:'kitchen',title:'厨房'}]);
  assert.deepEqual(options.categories.map(row=>row.id),['fridge','washer','dryer','cooker']);
  assert.equal(work.handover('pine',{room:'kitchen',category:'fridge'}).redeemable,false);
  const found=work.handover('pine',{room:'kitchen',category:'cooker'});
  assert.equal(found.redeemable,true);
  assert.equal(found.surveyed.credit,7500);
  assert.equal(found.actual.title,'现场旧电灶');
  assert.equal(found.actual.credit,takeback.cooker.credit);
  assert.equal(found.difference,2500);
  assert.equal(found.total,202100);
  assert.equal(work.survey('pine').revision,3);
});

test('accepted difference adopts the physical item in quote, removal task and certificate',t=>{
  const work=model(t);
  const act=arrive(work);
  assert.equal(act('handover',{room:'kitchen',category:'cooker',accept:true}).revision,4);
  const estimate=work.pricing('pine').estimate;
  assert.equal(estimate.takeback[0].title,'现场旧电灶');
  assert.equal(estimate.takeback[0].credit,5000);
  assert.equal(estimate.total,202100);
  assert.equal(work.roster('pine').visits.steps[0].verb,'回收 现场旧电灶');
  const event=work.history('pine').at(-1);
  assert.equal(event.operation,'handover');
  assert.equal(event.accept,true);
  assert.equal(event.difference,2500);
  for(const row of work.roster('pine').visits.steps) act('visit',{id:row.id});
  const proof=work.proof('pine');
  assert.equal(proof.amount,202100);
  assert.deepEqual(proof.recycled,['现场旧电灶']);
  assert.equal(proof.work[0].title,'回收 现场旧电灶');
  assert.match(work.printable('pine'),/应付（分） 202100/);
  assert.match(work.printable('pine'),/旧机回收 现场旧电灶/);
});

test('declined difference keeps the trip record and shows what still waits on removal',t=>{
  const work=model(t);
  const act=arrive(work);
  const estimate=work.pricing('pine').estimate;
  act('handover',{room:'kitchen',category:'cooker',accept:false});
  assert.equal(work.survey('pine').revision,4);
  assert.equal(work.roster('pine').visits.steps[0].verb,'回收 旧电灶');
  assert.deepEqual(work.pricing('pine').estimate,estimate);
  assert.equal(work.history('pine').at(-1).accept,false);
  const room=work.progress('pine').rooms[0];
  assert.deepEqual(room.ready.map(row=>row.id),['kitchen-cooker-remove']);
  assert.deepEqual(room.waiting.map(row=>row.id),['kitchen-cooker-setup','kitchen-cooker-test']);
  const options=work.handover('pine',{});
  assert.equal(options.decision.accept,false);
  assert.equal(options.decision.title,'现场旧电灶');
  fail('handover_done',()=>act('handover',{room:'kitchen',category:'cooker',accept:true}));
  assert.equal(work.history('pine').filter(row=>row.operation==='handover').length,1);
});

test('repeated confirmation on unstable signal neither re-records nor double signs',t=>{
  const work=model(t);
  arrive(work);
  const input={revision:3,room:'kitchen',category:'cooker',accept:true};
  const first=work.operate('pine','handover','flaky-key',input);
  assert.deepEqual(work.operate('pine','handover','flaky-key',input),{...first,reused:true});
  assert.equal(work.history('pine').filter(row=>row.operation==='handover').length,1);
  assert.equal(work.survey('pine').revision,4);
  fail('different_request',()=>work.operate('pine','handover','flaky-key',{...input,accept:false}));
});

test('physical check is only possible while the crew is on site and before collection',t=>{
  const work=model(t);
  let n=0;
  const act=(kind,input={})=>work.operate('pine',kind,'guard-'+kind+'-'+(++n),
    {revision:work.survey('pine').revision,...input});
  act('survey',plan);
  act('quote');
  fail('handover_state',()=>act('handover',{room:'kitchen',category:'cooker',accept:true}));
  act('schedule',{day:'2026-12-14'});
  fail('redeem',()=>act('handover',{room:'kitchen',category:'fridge',accept:true}));
  const [first,...rest]=work.roster('pine').visits.steps;
  act('visit',{id:first.id});
  fail('collected',()=>act('handover',{room:'kitchen',category:'cooker',accept:true}));
  for(const row of rest) act('visit',{id:row.id});
  fail('handover_state',()=>act('handover',{room:'kitchen',category:'cooker',accept:true}));
});

test('handover routes evaluate on site selection and record one decision',async t=>{
  const work=model(t);
  const server=app(work,'dist/split');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(path,key,value)=>fetch(origin+'/api/home/pine/'+path,{
    method:'POST',headers:{'content-type':'application/json','x-operation':key},
    body:JSON.stringify(value),
  }).then(async response=>({status:response.status,data:await response.json()}));
  assert.equal((await post('actions/survey','http-survey',{...plan,revision:0})).status,201);
  const early=await post('handover','http-early',{room:'kitchen',category:'cooker'});
  assert.equal(early.status,409);
  assert.equal(early.data.code,'unquoted');
  assert.equal((await post('actions/quote','http-quote',{revision:1})).status,201);
  assert.equal((await post('actions/schedule','http-schedule',{revision:2,day:'2026-12-14'})).status,201);
  const options=await post('handover','http-options',{});
  assert.equal(options.data.categories.length,4);
  const found=await post('handover','http-found',{room:'kitchen',category:'cooker'});
  assert.equal(found.data.difference,2500);
  assert.equal(work.survey('pine').revision,3);
  const body={revision:3,room:'kitchen',category:'cooker',accept:true};
  assert.equal((await post('actions/handover','http-decide',body)).status,201);
  const repeat=await post('actions/handover','http-decide',body);
  assert.equal(repeat.status,200);
  assert.equal(repeat.data.reused,true);
  const conflict=await post('actions/handover','http-again',{...body,revision:4,accept:false});
  assert.equal(conflict.data.code,'handover_done');
  assert.equal(work.history('pine').filter(row=>row.operation==='handover').length,1);
});

test('added scripts and business data stay within the 12000 byte budget',async()=>{
  const files=['quote/takeback.js','web/handover.js'];
  const sizes=await Promise.all(files.map(async file=>(await stat(file)).size));
  const total=sizes.reduce((sum,size)=>sum+size,0);
  assert.ok(total<=12000,'新增脚本与业务数据 '+total+' 字节超预算');
});
