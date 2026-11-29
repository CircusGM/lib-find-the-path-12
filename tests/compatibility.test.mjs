import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.Hooks = {on() {}, once() {}};
globalThis.game = {system: {id: 'pf2e'}, settings: {get: () => false}};
globalThis.canvas = {ready: true, grid: {size: 100}, dimensions: {width: 2000, height: 2000, size: 100}, tokens: {placeables: []}, interface: {}};
globalThis.CONFIG = {Canvas: {polygonBackends: {move: {testCollision: () => false}, sight: {testCollision: () => false}}}};
const {Point, PointFactory, MinkowskiParameter} = await import('../scripts/point.js');
const {PathManager, Path} = await import('../scripts/pathManager.js');
const {FTPUtility} = await import('../scripts/utility.js');
const pf = new PointFactory(MinkowskiParameter.PF2E);
test('ready utility tolerates no canvas and highlights on the interface layer after drawing', () => {
 const utility = new FTPUtility();
 utility.clearHighlights();
 const calls = [];
 canvas.interface.grid = {addHighlightLayer: name => calls.push(name), clearHighlightLayer() {}, highlightPosition: (name, point) => calls.push(point)};
 utility.highlightPoints([pf.fromCoord(1,2)]);
 assert.equal(calls[1].x,100);
 assert.equal(calls[1].y,200);
});
test('TokenDocument dimensions and moved segment center stay correct', () => {
 const segment = pf.segmentFromToken({x:100,y:200,width:2,height:3});
 assert.equal(segment.width,2);
 assert.equal(segment.height,3);
 segment.update({x:300});
 assert.equal(segment.center.px,400);
 assert.equal(new Point({x: Infinity,y:0}).isValid,false);
});
test('path cost alternates diagonals and stops at first point in attack reach', async () => {
 const p = await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(3,3),10);
 assert.equal(p.valid,true);
 assert.equal(p.terminus.distTraveled,3);
 assert.equal(p.nodesWithin(1).at(-1).distTraveled,1);
 assert.equal(p.within(5).length,1);
});
test('zero-distance path does not dereference a missing predecessor', async () => {
 const seg = pf.segmentFromCoord(1,1);
 const p = await PathManager.pathToSegment(seg,seg,0);
 assert.equal(p.valid,true);
 assert.equal(p.length,1);
});
test('movement wall checks use move instead of sight, including fractional tokens', () => {
 const calls=[];
 const utility = new FTPUtility({token: {document:{id:'a'},checkCollision: (dest,opts) => {calls.push(opts.type); return opts.type === 'move';}}});
 assert.equal(utility.isTraversable(pf.segmentFromCoord(1,1,.5,.5),pf.segmentFromCoord(2,1,.5,.5)),false);
 assert.deepEqual(calls,['move']);
});
test('movement uses the document move API and preserves interruption', async () => {
 const moves=[];
 const doc={id:'a',x:100,y:100,width:1,height:1,lockRotation:true,move: async (dest,opts)=>{moves.push({dest,opts});return false;}};
 const utility=new FTPUtility({token:{document:doc}});
 assert.equal(await utility.moveTokenToSegment(pf.segmentFromCoord(2,1)),false);
 assert.deepEqual(moves[0].dest,{x:200,y:100});
});
test('invalid traversal input and invalid range return safely', async () => {
 assert.equal(await new FTPUtility({path:{valid:true}}).traverse(),false);
 assert.deepEqual(await PathManager.pointsWithinRange(null,2),[]);
});
test('a goal beyond the movement budget is not marked valid', async () => {
 const path = await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(3,3),2);
 assert.equal(path.valid,false);
 assert.ok(path.terminus.distTraveled<=2);
});
test('a blocked approach does not prevent revisiting the same square from a clear direction', async () => {
 const previous=CONFIG.Canvas.polygonBackends.move.testCollision;
 CONFIG.Canvas.polygonBackends.move.testCollision=(a,b)=>a.x===150 && a.y===150 && b.x===250 && b.y===150;
 try {
  const path=await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(2,1),10);
  assert.equal(path.valid,true);
  assert.ok(path.length>2);
 } finally {CONFIG.Canvas.polygonBackends.move.testCollision=previous;}
});
test('a distant enemy returns a straight budget-limited approach instead of a facing step', async () => {
 const p=await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(15,1),6);
 assert.equal(p.valid,false);
 assert.deepEqual(p.path.map(n=>[n.origin.x,n.origin.y]),Array.from({length:7},(_,i)=>[i+1,1]));
 assert.equal(p.terminus.distTraveled,6);
});
test('partial routes follow a wall detour without exceeding their diagonal budget', async () => {
 const old=CONFIG.Canvas.polygonBackends.move.testCollision;
 CONFIG.Canvas.polygonBackends.move.testCollision=(a,b)=>(a.x<400)!==(b.x<400) && Math.min(a.y,b.y)<650;
 try {
  const p=await PathManager.pathToSegment(pf.segmentFromCoord(2,2),pf.segmentFromCoord(6,2),4);
  assert.equal(p.valid,false);
  assert.ok(p.terminus.distTraveled<=4);
  assert.ok(p.terminus.origin.y>2,'follow the detour toward the opening');
  for(let i=1;i<p.length;i++) assert.equal(CONFIG.Canvas.polygonBackends.move.testCollision({x:p.path[i-1].originSeg.center.px,y:p.path[i-1].originSeg.center.py},{x:p.path[i].originSeg.center.px,y:p.path[i].originSeg.center.py}),false);
 } finally {CONFIG.Canvas.polygonBackends.move.testCollision=old;}
});
test('an enclosed enemy never returns an unvalidated blocked endpoint', async () => {
 const old=CONFIG.Canvas.polygonBackends.move.testCollision;
 CONFIG.Canvas.polygonBackends.move.testCollision=()=>true;
 try {
  const p=await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(5,1),3);
  assert.equal(p.valid,false);
  assert.equal(p.length,1);
  assert.equal(p.terminus.distTraveled,0);
 } finally {CONFIG.Canvas.polygonBackends.move.testCollision=old;}
});
test('approach traversal follows every planned node even when a detour first goes farther away', async()=>{
 const path=await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(5,1),3);
 const doc={id:'approach',x:100,y:100,width:1,height:1,lockRotation:true};
 const token={document:doc,x:100,y:100};
 path.token=token;
 // A partial detour endpoint is farther away than the start; range truncation would stop immediately.
 path.path.forEach((n,i)=>n.distToDest=4+i);
 const old=canvas.tokens.get;
 canvas.tokens.get=()=>token;
 const utility=new FTPUtility({token,path});
 const positions=[];
 utility.moveTokenToSegment=async seg=>{positions.push([seg.point.x,seg.point.y]);return true;};
 try {
  assert.equal(await utility.traverse(path.terminalDistanceToDest,0,0,true),true);
  assert.deepEqual(positions,[[2,1],[3,1],[4,1]]);
 } finally {canvas.tokens.get=old;}
});
test('planning and collision use document coordinates while the token animation is in transit',()=>{
 const token={x:973.0111769995077,y:457.941754788206,w:100,h:100,document:{x:200,y:200,width:1,height:1}};
 const point=pf.fromToken(token),center=pf.centerFromToken(token),segment=pf.segmentFromToken(token);
 assert.deepEqual([point.x,point.y],[2,2]);
 assert.deepEqual([center.px,center.py],[250,250]);
 assert.deepEqual([segment.point.x,segment.point.y],[2,2]);
});
test('half-square Viper checks its actual center against the reported wall corner',()=>{
 const oldGrid=canvas.grid.size,oldDims={...canvas.dimensions};
 canvas.grid.size=200;Object.assign(canvas.dimensions,{size:200,width:22000,height:16000});
 const calls=[];
 const utility=new FTPUtility({token:{document:{id:'viper'},checkCollision:(b,{origin:a})=>{
  calls.push({a,b});
  const fraction=(16225-a.x)/(b.x-a.x),y=a.y+fraction*(b.y-a.y);
  return fraction>=0&&fraction<=1&&y>=7387&&y<=7675;
 }}});
 try {
  assert.equal(utility.los(pf.segmentFromCoord(81.5,37.25,.5,.5),pf.segmentFromCoord(80.5,38.25,.5,.5),'move'),false);
  assert.deepEqual(calls[0],{a:{x:16350,y:7500},b:{x:16150,y:7700}});
 } finally {canvas.grid.size=oldGrid;Object.assign(canvas.dimensions,oldDims);}
});
for(const [name,width,height] of [['Tiny',.5,.5],['Medium',1,1],['Large',2,2],['Huge',3,3],['Gargantuan',4,4],['rectangular',2,3],['fractional rectangle',1.5,.5]]) {
 test(`${name}: samples stay inside its footprint and detect a wall across its cells`,()=>{
  const points=[];
  const utility=new FTPUtility({token:{document:{id:'size'},checkCollision:(b,{origin:a})=>{points.push(a,b);return false;}}});
  const from=pf.segmentFromCoord(1,1,width,height),to=pf.segmentFromCoord(2,1,width,height);
  assert.equal(utility.los(from,to,'move'),true);
  for(const point of points) {
   assert.ok(point.x>100&&point.x<(2+width)*100);
   assert.ok(point.y>100&&point.y<(1+height)*100);
  }
  // All of a multi-cell footprint must fit, even if its leftmost cell clears the wall.
  utility.token.checkCollision=(b,{origin:a})=>(a.x<325)!==(b.x<325);
  assert.equal(utility.los(from,to,'move'),width<=1);
 });
}
test('Foundry movement constraints reject an edge before any token movement is requested',async()=>{
 let moved=false;
 const doc={id:'blocked',x:100,y:100,width:1,height:1,lockRotation:true,move:async()=>{moved=true;return true;}};
 const token={document:doc,constrainMovementPath:(_waypoints, {preview = false})=>[[],!preview]};
 const utility=new FTPUtility({token});
 assert.equal(await utility.moveTokenToSegment(pf.segmentFromCoord(2,1)),false);
 assert.equal(moved,false);assert.equal(utility.lastFailure.code,'movement-constrained');
 assert.deepEqual(utility.lastFailure.reached,{x:100,y:100});
});
test('interrupted movement reports its reached position and does not roll back',async()=>{
 const doc={id:'interrupted',x:100,y:100,width:1,height:1,lockRotation:true,move:async()=>{doc.x=151;return false;}};
 const utility=new FTPUtility({token:{document:doc}});
 assert.equal(await utility.moveTokenToSegment(pf.segmentFromCoord(2,1)),false);
 assert.equal(doc.x,151);assert.equal(utility.lastFailure.code,'movement-interrupted');
 assert.deepEqual(utility.lastFailure.reached,{x:151,y:100});
});
test('v14 prepared document position and dimensions can animate independently of committed source',()=>{
 const token={x:973.3,y:457.9,document:{x:973.3,y:457.9,width:1.7,height:1.7,_source:{x:200,y:200,width:.5,height:.5}}};
 const seg=pf.segmentFromToken(token);
 assert.deepEqual([seg.point.x,seg.point.y,seg.width,seg.height],[2,2,.5,.5]);
 assert.deepEqual([pf.centerFromToken(token).px,pf.centerFromToken(token).py],[225,225]);
});
test('a stale path refuses to move a token that was repositioned after planning',async()=>{
 const doc={id:'stale',x:100,y:100,width:1,height:1};const token={document:doc};
 const path=await PathManager.pathToSegment(pf.segmentFromCoord(1,1),pf.segmentFromCoord(3,1),4);path.token=token;
 const old=canvas.tokens.get;canvas.tokens.get=()=>token;
 doc.x=200;let moved=false;
 const utility=new FTPUtility({token,path});utility.moveTokenToSegment=async()=>{moved=true;return true;};
 try {assert.equal(await utility.traverse(),false);assert.equal(moved,false);assert.equal(utility.lastFailure.code,'stale-path');}
 finally {canvas.tokens.get=old;}
});
test('movement API rejection is contained and reports a recoverable failure',async()=>{
 const doc={id:'error',x:100,y:100,width:1,height:1,lockRotation:true,move:async()=>{throw Error('Disconnected');}};
 const utility=new FTPUtility({token:{document:doc}});
 assert.equal(await utility.moveTokenToSegment(pf.segmentFromCoord(2,1)),false);
 assert.equal(utility.lastFailure.code,'movement-error');assert.equal(utility.lastFailure.error,'Disconnected');assert.equal(doc.x,100);
});
