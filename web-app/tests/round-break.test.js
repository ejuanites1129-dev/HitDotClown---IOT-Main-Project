import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, initialState, applyDeviceEvent, canStart } from '../src/systems/gameLogic.js';
import { successLightsOn } from '../src/systems/targetingEffects.js';
import { parseSerialLine } from '../src/systems/hardwareInterface.js';
function fixture(chance=.99){
  let now=0,rolls=0;
  const game=new DemoGame({now:()=>now,random:()=>0,distractionRandom:()=>0,frenzyRandom:()=>{rolls++;return chance;}});
  game.start();for(let i=0;i<1000&&game.state.status!==STATUS.PLAYER;i++){now+=50;game.tick();}
  return {game,rolls:()=>rolls,advance(ms){now+=ms;return game.tick();},remaining:()=>game.deadline-now,
    complete(){for(const target of game.sequence.slice(0,game.state.sequenceLength)){game.hit(target);if(game.state.status===STATUS.HIT){now+=450;game.tick();}}}};
}
test('three success blinks and four seconds of dark countdown total exactly seven seconds',()=>{
  const f=fixture();f.complete();const time=f.game.state.time;assert.equal(f.game.state.status,STATUS.BREAK);assert.equal(f.game.state.breakPhase,'success');
  let offset=0;for(const at of [0,499,500,999,1000,1499,1500,1999,2000,2499,2500,2999]){f.advance(at-offset);offset=at;assert.equal(f.game.state.allTargetsOn,successLightsOn(at));}
  f.advance(1);assert.equal(f.game.state.breakPhase,'countdown');assert.equal(f.game.state.countdown,4);assert.equal(f.game.state.allTargetsOn,false);
  for(const expected of [3,2,1]){f.advance(1000);assert.equal(f.game.state.countdown,expected);assert.equal(f.game.state.time,time);}
  f.advance(999);assert.equal(f.game.state.status,STATUS.BREAK);f.advance(1);assert.equal(f.game.state.status,STATUS.MEMORY);assert.equal(f.game.state.time,30);assert.equal(f.game.state.level,2);assert.equal(f.game.state.levelCycle,1);assert.equal(f.game.state.score,30);
});
test('frenzy sits between success and countdown, making seventeen seconds before the next memory phase',()=>{
  const f=fixture(0);f.complete();assert.equal(f.rolls(),1);f.advance(2999);assert.equal(f.game.state.status,STATUS.BREAK);
  f.advance(1);assert.equal(f.game.state.status,STATUS.FRENZY);f.game.hit(5);assert.equal(f.game.state.score,40);
  f.advance(9999);assert.equal(f.game.state.status,STATUS.FRENZY);f.advance(1);assert.equal(f.game.state.breakPhase,'countdown');
  f.advance(3999);assert.equal(f.game.state.status,STATUS.BREAK);f.advance(1);assert.equal(f.game.state.status,STATUS.MEMORY);assert.equal(f.game.state.score,40);assert.equal(f.rolls(),1);
});
test('both transition phases ignore hits and remain cancellable',()=>{
  for(const offset of [500,3500]){const f=fixture();f.complete();f.advance(offset);for(const target of [1,2,3,4,5])f.game.hit(target);assert.equal(f.game.state.score,30);assert.equal(f.game.state.lives,3);assert.equal(canStart(f.game.state.status),false);assert.throws(()=>f.game.setRoundSeconds(60));f.game.reset();assert.deepEqual(f.advance(30000),initialState());}
});
test('a final correct hit before timeout starts celebration immediately without 450ms extra feedback',()=>{
  const f=fixture();for(let i=0;i<2;i++){f.game.hit(1);f.advance(450);}f.advance(f.remaining()-100);assert.equal(f.game.hit(1).status,STATUS.BREAK);f.advance(7000);assert.equal(f.game.state.status,STATUS.MEMORY);assert.equal(f.game.state.time,30);
});
test('late transitions start a fresh round timer rather than consuming it while stalled',()=>{
  const f=fixture();f.complete();f.advance(40000);assert.equal(f.game.state.status,STATUS.MEMORY);assert.equal(f.game.state.time,30);
});
test('phase fields and countdowns validate while score stays device-authoritative',()=>{
  const event={...initialState(),type:'state',status:STATUS.BREAK,countdown:4,breakPhase:'countdown',phaseMs:100,allTargetsOn:false};
  const parsed=parseSerialLine(JSON.stringify(event));assert.equal(parsed.breakPhase,'countdown');assert.equal(parsed.phaseMs,100);
  for(const patch of [{countdown:8},{phaseMs:4001},{allTargetsOn:1},{breakPhase:'other'}])assert.equal(parseSerialLine(JSON.stringify({...event,...patch})),null);
  const state=applyDeviceEvent(initialState(),parsed);assert.equal(state.score,0);assert.equal(state.lives,3);
});
