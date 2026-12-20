import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {build} from 'esbuild';
const source=await readFile(new URL('../src/pages/MobileAssignmentDetailPage.tsx',import.meta.url),'utf8');
const hookSource=await readFile(new URL('../src/pages/useProjectFolderFileCounts.ts',import.meta.url),'utf8');
const hook=hookSource.slice(hookSource.indexOf('export function')).replace('export function','function');
const panel=source.slice(source.indexOf('function MobileProjectFoldersPanel('),source.indexOf('function MobileDocumentPreview('));
const header=source.slice(source.indexOf('function MobileProjectFoldersHeader('),source.indexOf('function MobileExtraWorkTab('));
const openFolderHandler=source.slice(source.indexOf('  async function handleOpenFolderItem('),source.indexOf('  async function handleOpenDocument('));
const compiled=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
  import {ArrowLeft,Building2,ChevronRight,ExternalLink,Plus} from 'lucide-react';
  import {MobileFolderIcon,MobileFolderContents} from './src/components/MobileFolderContents';
  const KiloPositionDialog=()=>null;
  export function tree(folders,counts,overrides={}){
    const state={0:folders,4:false,...overrides};
    let index=0;const updates=[];const useState=value=>{const i=index++;return [i in state?state[i]:value,next=>updates.push([i,next])];};
    const useAuth=()=>({user:{role:'monteur'}});const useRef=()=>({current:null});const useCallback=fn=>fn;const useEffect=()=>{};
    const useProjectFolderFileCounts=()=>counts;
    ${panel}
    return {node:MobileProjectFoldersPanel({assignment:{id:27,site:{id:42,name:'Musterbau',site_number:'9999'}},onBack:()=>{}}),updates};
  }
  ${header}
  export const render=(folders,counts,state)=>renderToStaticMarkup(tree(folders,counts,state).node);
  export function lifecycle(seedCount){
    let state={},effect;const listeners=new Map(),requests=[];
    let now=20000;const Date={now:()=>now};const timers=new Map();let timerId=0;
    const setTimeout=(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;};const clearTimeout=id=>timers.delete(id);
    const useState=()=>[state,next=>{state=typeof next==='function'?next(state):next;}];
    const useEffect=fn=>{effect=fn;};
    const window={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
    const document={...window,visibilityState:'visible'};
    const api={projectFolderFileCount:(id,key)=>new Promise((resolve,reject)=>requests.push({id,key,resolve,reject}))};
    ${hook}
    useProjectFolderFileCounts(42,[{folder_key:'a',file_count:seedCount},{folder_key:'b'},{folder_key:'c'}]);const cleanup=effect();
    return {get state(){return state.counts;},listeners,requests,cleanup,timers,advance:()=>{now+=20000;}};
  }
`,resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic',define:{'import.meta.env':'{}'}});
const module={exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const navigationCompiled=await build({stdin:{contents:`
  export function navigationHarness(folderKey,load) {
    const state={calls:[],stack:[],errors:[],openErrors:[],loading:[],previewClears:0};
    const selectedFolder={folder_key:folderKey};
    const childRequest={current:null};
    const assignment={site:{id:42}};
    const api={projectFolderItemChildren:(...args)=>{state.calls.push(args);return load(...args);}};
    const setFolderNavigationError=value=>state.errors.push(value);
    const setOpenError=value=>state.openErrors.push(value);
    const clearDocumentPreview=()=>{state.previewClears++;};
    const setIsLoadingNestedFolder=value=>state.loading.push(value);
    const setFolderStack=update=>{state.stack=typeof update==='function'?update(state.stack):update;};
    const readApiError=(_error,fallback)=>fallback;
    ${openFolderHandler}
    return {state,open:handleOpenFolderItem,cancel:()=>childRequest.current.abort()};
  }
`,loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node'});
const navigationModule={exports:{}};
new Function('module','exports',navigationCompiled.outputFiles[0].text)(navigationModule,navigationModule.exports);
const folders=[{id:1,folder_key:'a',sort_order:5,name:'Terminplan'},{id:2,folder_key:'b',sort_order:8,name:'Aufmaß'}];
const collect=node=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(collect):[node,...collect(node.props?.children)];
const v2Folders = [
  {id:1,folder_key:'angebote',sort_order:1,name:'Angebote'},
  {id:2,folder_key:'auftraege',sort_order:2,name:'Aufträge'},
  {id:3,folder_key:'leistungsverzeichnis',sort_order:3,name:'Leistungsverzeichnis'},
  {id:4,folder_key:'terminplan',sort_order:4,name:'Terminplan'},
  {id:5,folder_key:'rechnungen',sort_order:5,name:'Rechnungen'},
  {id:6,folder_key:'aufmass',sort_order:6,name:'Aufmaß'},
  {id:7,folder_key:'dokumentation',sort_order:7,name:'Dokumentation'},
  {id:8,folder_key:'zeichnungen',sort_order:8,name:'Zeichnungen'},
  {id:9,folder_key:'lieferantenbestellungen',sort_order:9,name:'Lieferantenbestellungen'},
  {id:10,folder_key:'fremdangebote',sort_order:10,name:'Fremdangebote'},
  {id:11,folder_key:'lagerbestellungen',sort_order:11,name:'Lagerbestellungen'},
  {id:12,folder_key:'fotos',sort_order:12,name:'Fotos'},
  {id:13,folder_key:'mails',sort_order:13,name:'Mails'},
];

test('mobile preserves all version-2 roots in the API order',()=>{
  const cards=collect(module.exports.tree(v2Folders,{}).node).filter(node=>node.props?.className==='mobile-folder-card');
  assert.deepEqual(cards.map(card=>collect(card).find(node=>node.type==='strong')?.props.children),v2Folders.map(folder=>folder.name));
  assert.deepEqual(cards.map(card=>collect(card).find(node=>node.props?.className==='mobile-folder-number')?.props.children.join('')),v2Folders.map(folder=>`${folder.sort_order}.`));
});

test('mobile opens every version-2 standard child through its owning root',async()=>{
  const children=[
    ['angebote','nachtragsangebote','1. Nachtragsangebote'],
    ['aufmass','zusatzauftraege','1. Zusatzaufträge'],
    ['aufmass','kilopositionen','2. Kilopositionen'],
    ['aufmass','lieferscheine','3. Lieferscheine'],
    ['dokumentation','zeitenlisten','1. Zeitenlisten'],
  ];
  for(const [folderKey,itemId,name] of children){
    const h=navigationModule.exports.navigationHarness(folderKey,async()=>({items:[]}));
    await h.open({id:itemId,name,is_folder:true,standard_folder_key:itemId});
    assert.deepEqual(h.state.calls.map(args=>args.slice(0,3)),[[42,folderKey,itemId]]);
    assert.ok(h.state.calls[0][3] instanceof AbortSignal);
    assert.deepEqual(h.state.stack.map(level=>[level.itemId,level.name]),[[itemId,name]]);
    assert.equal(h.state.stack[0].standardFolderKey,itemId);
    assert.deepEqual(h.state.loading,[true,false]);
  }
});

test('mobile kilo entry only appears in the direct standard child and inserts the saved PDF in that folder',()=>{
  const root=v2Folders.find(folder=>folder.folder_key==='aufmass');
  const level={itemId:'graph-id',name:'2. Kilopositionen',standardFolderKey:'kilopositionen',documents:{items:[]}};
  const entry=node=>collect(node).find(n=>n.props?.['aria-label']==='Kilopositionen erfassen');
  for(const [folder,stack] of [[root,[]],[root,[{...level,standardFolderKey:null}]],[root,[level,level]],[v2Folders[0],[level]]]){
    assert.equal(entry(module.exports.tree([],{}, {1:folder,3:stack}).node),undefined);
  }
  const state={1:root,3:[level]};
  const folder=module.exports.tree([],{},state);
  entry(folder.node).props.onClick();
  const open=module.exports.tree([],{}, {...state,...Object.fromEntries(folder.updates)});
  const dialog=collect(open.node).find(n=>n.props?.folderItemId==='graph-id');
  assert.equal(dialog.props.assignmentId,27);
  assert.equal(dialog.props.projectLabel,'Musterbau');
  assert.equal(dialog.props.siteId,undefined);
  const pdf={id:'saved',name:'Kilopositionen_1.pdf'};
  dialog.props.onCompleted(pdf);
  const update=open.updates.find(([index])=>index===3)[1];
  assert.deepEqual(update([level])[0].documents.items,[pdf]);
  assert.deepEqual(update([]),[]);
});

test('folder overview has one back action, project context and exact file counts',()=>{
  const html=module.exports.render(folders,{a:0,b:123});
  assert.match(html,/mobile-folder-overview/);
  assert.match(html,/aria-label="0 Dateien einschließlich Unterordner"/);
  assert.match(html,/aria-label="123 Dateien einschließlich Unterordner"/);
  assert.equal((html.match(/mobile-folder-chevron/g)||[]).length,2);
  assert.match(html,/Terminplan/);
  assert.match(html,/Zurück zur Projektakte/);
  assert.equal((html.match(/mobile-folder-project-back/g)||[]).length,1);
  assert.match(html,/<h1>Projektordner<\/h1>/);
  assert.match(html,/9999 · Musterbau/);
  assert.doesNotMatch(html,/mobile-detail-summary/);
  const result=module.exports.tree(folders,{});
  collect(result.node).find(n=>n.props?.className==='mobile-folder-card').props.onClick();
  assert.deepEqual(result.updates,[[1,folders[0]]]);
});

test('unknown and failed counts never masquerade as empty folders',()=>{
  assert.doesNotMatch(module.exports.render(folders,{}),/class="mobile-folder-file-count"/);
  assert.match(module.exports.render(folders,{a:null}),/Dateianzahl nicht verfügbar/);
  assert.match(module.exports.render([],{}),/Keine Ordner vorhanden/);
});

test('count requests are bounded, refreshable and ignore unmounted responses',async()=>{
  const f=module.exports.lifecycle();
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[0].id,42);
  f.requests[0].resolve({file_count:0});await Promise.resolve();
  assert.equal(f.state.a,0);assert.equal(f.requests.length,3);
  f.requests[1].reject(Error('offline'));await Promise.resolve();assert.equal(f.state.b,null);
  f.requests[2].resolve({file_count:17});
  for(let i=0;i<5;i++)await Promise.resolve();
  assert.equal(f.state.c,17);
  f.advance();f.listeners.get('focus')();assert.deepEqual(f.state,{a:0,b:null,c:17});assert.equal(f.requests.length,5);
  f.cleanup();f.requests[3].resolve({file_count:999});await Promise.resolve();
  assert.deepEqual(f.state,{a:0,b:null,c:17});assert.equal(f.listeners.size,0);assert.equal(f.requests.length,5);assert.equal(f.timers.size,0);
});

test('cached counts render immediately and survive background refresh failures',async()=>{
  const f=module.exports.lifecycle(25);
  assert.equal(f.state.a,25);
  f.requests[0].reject(Error('offline'));await Promise.resolve();
  assert.equal(f.state.a,25);
  f.requests[1].resolve({file_count:null,refreshing:true});await Promise.resolve();
  f.requests[2].resolve({file_count:7});for(let i=0;i<5;i++)await Promise.resolve();
  assert.equal([...f.timers.values()][0].delay,3000);
  f.advance();f.listeners.get('focus')();
  f.requests[3].reject({status:403});await Promise.resolve();
  assert.equal(f.state.a,null);
  f.cleanup();
});

test('file changes during a pending request schedule another refresh instead of waiting five minutes',async()=>{
  const f=module.exports.lifecycle(25);
  f.listeners.get('project-files-changed')();
  f.requests[0].resolve({file_count:25});await Promise.resolve();
  f.requests[1].resolve({file_count:1});await Promise.resolve();
  f.requests[2].resolve({file_count:7});for(let i=0;i<5;i++)await Promise.resolve();
  assert.equal([...f.timers.values()][0].delay,0);
  f.cleanup();
});

test('folder header points to the immediate parent, including legacy numbers and custom subfolders',()=>{
  const root={...folders[1],folder_key:'aufmass',external_web_url:'https://example.test'};
  const level={name:'1. Montage',documents:{items:[]}};
  const nested={name:'Ein sehr langer Unterordner',documents:{items:[]}};
  for(const [stack,parent,title] of [
    [[], 'Projektordner', '8. Aufmaß'],
    [[level], '8. Aufmaß',level.name],
    [[level,nested],level.name,nested.name],
  ]){
    const html=module.exports.render([],{}, {1:root,2:{items:[]},3:stack});
    assert.equal((html.match(/mobile-folder-project-back/g)||[]).length,1);
    assert.ok(html.includes('<span>'+parent+'</span>'));
    assert.ok(html.includes('<h1>'+title+'</h1>'));
    assert.doesNotMatch(html,/SharePoint|Kilopositionen erfassen/);
    assert.match(html,/Noch keine Dateien/);
  }
});

test('returning during subfolder loading discards a late response',async()=>{
  let resolve;
  const h=navigationModule.exports.navigationHarness('aufmass',()=>new Promise(done=>{resolve=done;}));
  const pending=h.open({id:'stale',name:'Montage',is_folder:true});
  h.cancel();
  resolve({items:[]});
  await pending;
  assert.deepEqual(h.state.stack,[]);
  assert.deepEqual(h.state.errors,[null]);
});

test('mobile contents group folders before files and preview only photos and drawings at every level',()=>{
  const items=[
    {id:'pdf',name:'Plan_EG.pdf',mime_type:'application/pdf',size:1024,last_modified_date_time:'2026-12-18T10:00:00Z'},
    {id:'sub',name:'1. Montage',is_folder:true},
    {id:'img',name:'Verteilung.jpg',file_extension:'JPG'},
    {id:'file',name:'Materialliste.xlsx',file_extension:'xlsx'},
    {id:'custom',name:'Schaltschrank',is_folder:true},
  ];
  for(const folder_key of ['fotos','zeichnungen','aufmass','dokumentation','terminplan']){
    const root={name:'Beispiel',folder_key,sort_order:8};
    for(const nested of [false,true]){
      const stack=nested?[{name:'Bauabschnitt',documents:{items}}]:[];
      const html=module.exports.render([],{}, {1:root,2:{items:nested?[]:items},3:stack});
      assert.match(html,/Unterordner <small>2/);
      assert.match(html,/Dateien <small>3/);
      assert.ok(html.indexOf('Montage')<html.indexOf('Schaltschrank'));
      assert.ok(html.indexOf('Schaltschrank')<html.indexOf('Plan_<wbr/>EG.pdf'));
      assert.match(html,/18.12.2026 · 1.0 KB/);
      assert.match(html,/Materialliste.xlsx/);
      const previews=folder_key==='fotos'||folder_key==='zeichnungen';
      assert.equal((html.match(/mobile-folder-preview-tile/g)||[]).length,previews?2:0);
      assert.equal((html.match(/mobile-folder-card mobile-folder-file"/g)||[]).length,previews?1:3);
      if(previews){
        assert.match(html,/PDF öffnen: Plan_EG.pdf/);
        assert.match(html,/Foto öffnen: Verteilung.jpg/);
        assert.equal((html.match(/data-fit="contain"/g)||[]).length,folder_key==='zeichnungen'?2:1);
        assert.match(html,/Plan_<wbr\/>EG.pdf/);
      }
    }
  }
});
