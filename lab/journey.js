import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page,lab,model,origin) {
  const loc=selector=>page.locator(selector);
  const click=selector=>loc(selector).click();
  const wait=selector=>loc(selector).waitFor({state:'visible'});
  const option=(name,value)=>loc('[name="'+name+'"]').selectOption(value);
  const id='pine';
  await page.goto(origin);
  await wait('[data-home="pine"]');
  await page.waitForLoadState('networkidle');
  const initial=await lab.metrics();

  lab.boundary('survey');
  await click('[data-home="pine"]');
  await wait('[data-survey="pine"]');
  await option('kitchen-fridge','tall');
  lab.boundary('inspection');
  await click('[data-preview-open]');
  await wait('[data-preview-result="false"]');
  assert.equal(model.survey(id).revision,0);
  lab.boundary('alternatives');
  await click('[data-variants-open]');
  await wait('[data-replacements="pine"]');
  assert.equal(model.variants(id,{items:[{room:'kitchen',device:'tall'}],recycling:[]}).suitable.length,0);
  await option('kitchen-fridge','');
  await option('kitchen-cooker','table');
  await loc('[name="pine-c"]').check();
  await click('[data-preview-open]');
  await wait('[data-preview-result="true"]');
  await click('[data-save]');
  await wait('[data-survey="pine"][data-revision="1"]');

  lab.boundary('quote');
  await click('[data-tab="pricing"]');
  await wait('[data-pricing="pine"]');
  await click('[data-quote]');
  await wait('[data-pricing="pine"][data-revision="2"]');
  const pricing=model.pricing(id).estimate;
  assert.equal(pricing.takeback[0].credit,7500);
  assert.equal(pricing.floor,19600);
  assert.equal(pricing.total,199600);

  lab.boundary('roster');
  await click('[data-tab="roster"]');
  await wait('[data-roster="pine"]');
  const endpoint=origin+'/api/home/pine/actions/schedule';
  let total=0;
  await page.route(endpoint,async route=>{
    if(total++) return route.continue();
    const response=await route.fetch();
    assert.equal(response.status(),201);
    await route.abort('failed');
  });
  await option('day','2026-12-14');
  await click('[data-schedule]');
  await page.getByText('未收到办理回执。').waitFor();
  assert.equal(model.roster(id).revision,3);
  await page.getByRole('button',{name:'确认原操作'}).click();
  await wait('[data-day="2026-12-14"]');
  await page.unroute(endpoint);
  assert.equal(model.history(id).filter(row=>row.operation==='schedule').length,1);

  lab.boundary('reschedule');
  await option('day','2026-12-15');
  await click('[data-schedule]');
  await page.getByText('所选日期不能排全所有安装与验收任务').waitFor();
  assert.equal(model.roster(id).visits.day,'2026-12-14');
  assert.equal(model.roster(id).revision,3);
  const before=model.workload('2026-12-14').flatMap(row=>row.entries);
  assert.equal(before.length,3);
  await option('day','2026-12-16');
  await click('[data-schedule]');
  await wait('[data-day="2026-12-16"]');
  assert.equal(model.workload('2026-12-14').flatMap(row=>row.entries).length,0);
  const selected=model.roster(id).visits;
  assert.deepEqual(selected.steps.map(row=>row.slot),[2,3,4]);

  lab.boundary('handover');
  const opened=Date.now();
  await click('[data-handover-open]');
  await wait('[data-handover="pine"]');
  await wait('[data-redeemable="false"]');
  await option('handover-category','cooker');
  await wait('[data-difference]');
  const handoverMs=Date.now()-opened;
  await click('[data-handover-accept]');
  await wait('[data-roster="pine"][data-revision="5"]');
  const adjusted=model.pricing(id).estimate;
  assert.equal(adjusted.takeback[0].title,'现场旧电灶');
  assert.equal(adjusted.takeback[0].credit,5000);
  assert.equal(adjusted.total,202100);
  assert.equal(model.roster(id).visits.steps[0].verb,'回收 现场旧电灶');
  const accepted=model.history(id).find(row=>row.operation==='handover');
  assert.equal(accepted.accept,true);
  assert.equal(accepted.difference,2500);
  assert.equal(accepted.task,'现场旧电灶');

  lab.boundary('progress');
  await click('[data-progress-open]');
  await wait('[data-progress="pine"]');
  assert.equal(model.progress(id).rooms[0].waiting.length,2);

  for(const [index,row] of selected.steps.entries()) {
    if(index===selected.steps.length-1) lab.boundary('proof');
    await click('[data-visit="'+row.id+'"]');
    const n=index+6;
    if(index<selected.steps.length-1) await wait('[data-roster="pine"][data-revision="'+n+'"]');
  }
  await wait('[data-proof="pine"]');
  const signed=model.proof(id);
  assert.equal(signed.work.length,3);
  assert.equal(signed.recycled[0],'现场旧电灶');
  assert.equal(signed.amount,202100);
  assert.ok(signed.work.every(task=>task.finished));
  const [download]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('link',{name:'下载完工凭据'}).click(),
  ]);
  const slip=await readFile(await download.path(),'utf8');
  assert.match(slip,/上门日期 2026-12-16/);
  assert.match(slip,/旧机回收 现场旧电灶/);
  assert.match(slip,/应付（分） 202100/);

  lab.boundary('history');
  await click('[data-tab="history"]');
  await wait('[data-history="pine"]');
  await page.getByText('2026-12-14 → 2026-12-16').waitFor();
  await page.getByText('采用实物 · 补差（分） 2500').waitFor();
  assert.equal(model.history(id).filter(row=>row.operation==='move').length,1);

  lab.boundary('crew');
  await click('#crew-board');
  await click('[data-crew-date="2026-12-16"]');
  await wait('[data-crew-day="2026-12-16"]');
  await click('[data-brief-open="2026-12-16"]');
  await wait('[data-crew-brief="2026-12-16"]');
  assert.equal(model.workloadBrief('2026-12-16').complete,3);

  lab.boundary('decline');
  await click('[data-home="lotus"]');
  await wait('[data-survey="lotus"]');
  await option('laundry-washer','wash');
  await option('kitchen-fridge','compact');
  await loc('[name="lotus-w"]').check();
  await click('[data-save]');
  await wait('[data-survey="lotus"][data-revision="1"]');
  await click('[data-tab="pricing"]');
  await wait('[data-pricing="lotus"]');
  await click('[data-quote]');
  await wait('[data-pricing="lotus"][data-revision="2"]');
  await click('[data-tab="roster"]');
  await wait('[data-roster="lotus"]');
  await option('day','2026-12-14');
  await click('[data-schedule]');
  await wait('[data-day="2026-12-14"]');
  await click('[data-handover-open]');
  await wait('[data-handover="lotus"]');
  await wait('[data-redeemable="false"]');
  await option('handover-room','laundry');
  await option('handover-category','washer');
  await wait('[data-difference]');
  await click('[data-handover-decline]');
  await wait('[data-roster="lotus"][data-revision="4"]');
  await click('[data-handover-open]');
  await wait('[data-decision="declined"]');
  const declined=model.history('lotus').find(row=>row.operation==='handover');
  assert.equal(declined.accept,false);
  assert.equal(declined.difference,1500);
  assert.equal(declined.task,'现场旧洗衣机');
  assert.equal(model.pricing('lotus').estimate.total,598900);
  const removal=model.roster('lotus').visits.steps.find(row=>row.id==='laundry-washer-remove');
  assert.equal(removal.verb,'回收 旧洗衣机');
  const rooms=new Map(model.progress('lotus').rooms.map(row=>[row.room,row]));
  assert.deepEqual(rooms.get('生活阳台').ready.map(row=>row.id),['laundry-washer-remove']);
  assert.deepEqual(rooms.get('生活阳台').waiting.map(row=>row.id),['laundry-washer-setup','laundry-washer-test']);
  assert.deepEqual(rooms.get('厨房').ready.map(row=>row.id),['kitchen-fridge-setup']);
  assert.deepEqual(rooms.get('厨房').waiting.map(row=>row.id),['kitchen-fridge-test']);
  await page.waitForLoadState('networkidle');
  return {initial,end:await lab.metrics(),requests:lab.rows(),handover:{ms:handoverMs},result:{
    proof:signed,pricing,slip,crew:model.workload('2026-12-16'),history:model.history(id),
    adjusted,declined:model.history('lotus'),
  }};
}
