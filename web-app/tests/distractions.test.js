import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, initialState, applyDeviceEvent } from '../src/systems/gameLogic.js';
import { TargetingFlicker, randomFlickerDelay } from '../src/systems/targetingEffects.js';
import { progressionForCycle } from '../src/systems/progression.js';

function fixture(draw = 0, cycle = 5) {
  let now = 0;
  const game = new DemoGame({ now: () => now, random: () => 0, distractionRandom: () => draw, frenzyRandom: () => .99 });
  game.start(); Object.assign(game.state, progressionForCycle(cycle));
  game.sequence = Array(game.state.sequenceLength).fill(1);
  now = 3000; game.tick();
  return { game, set(value) { now = value; return game.tick(); }, advance(ms) { now += ms; return game.tick(); },
    player() { for(let i=0;i<30 && game.state.status===STATUS.MEMORY;i++){now=game.memoryPlayback.nextAt;game.tick();} assert.equal(game.state.status,STATUS.PLAYER); } };
}
test('preview shows only genuine steps; random flicker starts only during targeting',()=>{
  for (const cycle of [1, 5]) {
    const f=fixture(0,cycle);const lit=[];
    while(f.game.state.status===STATUS.MEMORY){if(f.game.state.activeTarget!==null)lit.push(f.game.state.activeTarget);f.set(f.game.memoryPlayback.nextAt);}
    assert.deepEqual(lit,Array(f.game.state.sequenceLength).fill(1));assert.equal(f.game.state.status,STATUS.PLAYER);assert.equal(f.game.state.activeTarget,null);
  }
});
test('all five targets can flicker, including the currently active/expected target',()=>{
  for(let target=1;target<=5;target++){
    const f=fixture((target-1)/5);f.player();f.set(f.game.flicker.nextAt);
    assert.equal(f.game.state.activeTarget,target);assert.equal(f.game.state.playerPosition,0);assert.equal(f.game.state.score,0);
  }
  const f=fixture();f.player();f.set(f.game.flicker.nextAt);assert.equal(f.game.state.activeTarget,f.game.sequence[0]);
  assert.equal(f.game.hit(1).status,STATUS.HIT);assert.equal(f.game.state.score,10);
});
test('lights never change scoring; feedback, reset and timeout cancel the flicker',()=>{
  const f=fixture(.8);f.player();f.set(f.game.flicker.nextAt);assert.equal(f.game.state.activeTarget,5);
  assert.equal(f.game.hit(5).status,STATUS.WRONG);assert.equal(f.game.state.lives,2);assert.equal(f.game.state.playerPosition,0);assert.equal(f.game.state.activeTarget,null);assert.equal(f.game.flicker.enabled,false);
  f.advance(450);f.set(f.game.flicker.nextAt);assert.equal(f.game.state.activeTarget,5);
  f.game.reset();assert.deepEqual(f.game.snapshot(),initialState());assert.equal(f.game.flicker.advance(100000),null);
  const g=fixture();g.player();g.set(g.game.flicker.nextAt);g.set(g.game.deadline);
  assert.equal(g.game.state.status,STATUS.OVER);assert.equal(g.game.state.activeTarget,null);assert.equal(g.game.flicker.enabled,false);assert.ok(g.game.state.review);
});
test('bursts have six 180ms flashes and may select the same active target again',()=>{
  const p=new TargetingFlicker();p.wait(0,900);assert.equal(p.advance(899),null);assert.equal(p.advance(900),'start');p.begin(900,3);
  let on=1,off=0;
  for(let i=1;i<=11;i++){const t=900+i*180;assert.equal(p.advance(t-1),null);const event=p.advance(t);if(event==='on')on++;else off++;if(i<11)assert.equal(p.advance(t),null);}
  assert.equal(on,6);assert.equal(off,6);assert.equal(p.on,false);p.wait(3000,900);assert.equal(p.advance(3900),'start');p.begin(3900,3);assert.equal(p.target,3);
  assert.equal(randomFlickerDelay(()=>0),900);assert.equal(randomFlickerDelay(()=>.99999),2600);
});
test('late updates keep flicker visibly separated',()=>{
  const p=new TargetingFlicker();p.begin(0,1);assert.equal(p.advance(1000),'off');assert.equal(p.nextAt,1180);assert.equal(p.advance(1000),null);assert.equal(p.advance(1180),'on');
});
test('device state updates preserve a targeting flicker without changing the answer',()=>{
  let state={...initialState(),status:STATUS.PLAYER,activeTarget:4};state=applyDeviceEvent(state,{type:'state',status:STATUS.PLAYER,time:20});assert.equal(state.activeTarget,4);
  state=applyDeviceEvent(state,{type:'target-active',target:4,active:false});assert.equal(state.activeTarget,null);assert.equal(state.playerPosition,0);
});
