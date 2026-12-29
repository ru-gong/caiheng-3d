import test from 'node:test';
import assert from 'node:assert/strict';
import {matchedRimEnd} from '../rim-panel.js';

const circle=(x,y,z,normal=[0,1,0])=>({center:[x,y,z],normal});
test('A fixed datum chooses the real matching rim, independent of face orientation and order',()=>{
 const a=circle(101,-1100.75,-107.25),near=circle(-101,-1102.75,-107.25),match=circle(-101,-1100.75,-107.25,[0,-1,0]);
 for(const pair of [[near,match],[match,near]])assert.equal(matchedRimEnd(pair,a),match);
 assert.equal(matchedRimEnd([near],a),null);
 assert.equal(matchedRimEnd([],a),null);
});
test('Selecting by datum does not flatten the measured coordinates',()=>{
 const a=circle(7,2,-10),b=circle(5,2.005,-10),c=circle(9,2.001,-10);
 assert.equal(matchedRimEnd([b,c],a),c);
 assert.equal(c.center[1],2.001);
 assert.equal(matchedRimEnd([circle(9,2.011,-10)],a),null);
 assert.equal(matchedRimEnd([circle(9,2,-10,[0,0,1])],a),null);
});
test('Axial coordinates are evaluated along oblique normals',()=>{
 const n=[.8,.6,0],a=circle(1,2,3,n),b=circle(-5,10,9,n);
 assert.equal(matchedRimEnd([circle(3,2,3,n),b],a),b);
});
