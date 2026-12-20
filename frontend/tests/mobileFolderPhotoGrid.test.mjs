import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {transform} from 'esbuild';

const source = await readFile(new URL('../src/components/useProjectFolderThumbnail.ts', import.meta.url), 'utf8');
const hook = source.slice(source.indexOf('export function')).replace('export function', 'function');
const {code} = await transform(hook, {loader:'ts'});

function thumbnail(load) {
  const calls = [], updates = [], released = [];
  let effect, observe, disconnected = false;
  const setup = new Function('useEffect','useRef','useState','api','IntersectionObserver','URL',code+
    'return useProjectFolderThumbnail(42,"zeichnungen",{id:"plan",last_modified_date_time:"v2"})');
  class Observer {
    constructor(fn){observe=fn;}
    observe(){}
    disconnect(){disconnected=true;}
  }
  setup(fn=>{effect=fn;},()=>({current:{}}),value=>[value,next=>updates.push(next)],{
    projectFolderDocumentThumbnail:(...args)=>{calls.push(args);return load();},
  },Observer,{createObjectURL:()=>'blob:preview',revokeObjectURL:url=>released.push(url)});
  const cleanup=effect();
  return {calls,updates,released,cleanup,get disconnected(){return disconnected;},
    visible:flag=>observe([{isIntersecting:flag}])};
}

test('photo and PDF thumbnails only load near the viewport and release their blob on exit',async()=>{
  const t=thumbnail(async()=>new Blob());
  t.visible(false);
  assert.equal(t.calls.length,0);
  t.visible(true);
  t.visible(true);
  await Promise.resolve();
  assert.deepEqual(t.calls,[[42,'zeichnungen','plan','v2']]);
  assert.equal(t.disconnected,true);
  assert.equal(t.updates.at(-1),'blob:preview');
  t.cleanup();
  assert.deepEqual(t.released,['blob:preview']);
});

test('unavailable previews and late responses never trigger original file downloads',async()=>{
  const t=thumbnail(async()=>{throw Error('offline');});
  t.visible(true);
  await Promise.resolve();
  assert.equal(t.updates.at(-1),true);
  t.cleanup();
  const late=thumbnail(async()=>new Blob());
  late.visible(true);
  late.cleanup();
  await Promise.resolve();
  assert.ok(!late.updates.includes('blob:preview'));
  assert.doesNotMatch(source,/projectFolderDocumentContent/);
});
