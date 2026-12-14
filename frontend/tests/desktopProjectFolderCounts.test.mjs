import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/pages/SiteDetailPage.tsx', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const panel = source.slice(source.indexOf('function ProjectFoldersPanel('), source.indexOf('function ProjectFolderDocumentBrowser('));
const compiled = await build({stdin:{contents:`
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
export function tree(counts,props={}) {
  const useProjectFolderFileCounts=(siteId,folders)=>counts;
  const useAuth=()=>({user:null});
  const canEditMainPage=()=>Boolean(props.canManageAccess);
  const useState=initial=>[initial,value=>props.onMenuChange?.(value)];
  const useProjectDocumentDrag=()=>({targetProps:()=>({}),isHighlighted:()=>false,isInternal:()=>false});
  const containsDraggedFiles=types=>Array.from(types).includes('Files');
  const ProjectFolderDocumentBrowser=()=> <div>Dokumente</div>;
  ${panel}
  return ProjectFoldersPanel({site:{id:42},folders:[{id:1,folder_key:'a',sort_order:1,name:'Angebote'},{id:2,folder_key:'b',sort_order:11,name:'Lieferantenbestellungen'}],selectedFolder:null,...props});
}
export const render=(counts,props)=>renderToStaticMarkup(tree(counts,props));
`,resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic'});
const module = {exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const collect = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(collect) : [node,...collect(node.props?.children)];
const v2Folders = [
  {id:1,folder_key:'angebote',sort_order:1,name:'Angebote',visible_for_monteurs:false},
  {id:2,folder_key:'auftraege',sort_order:2,name:'Aufträge',visible_for_monteurs:false},
  {id:3,folder_key:'leistungsverzeichnis',sort_order:3,name:'Leistungsverzeichnis',visible_for_monteurs:false},
  {id:4,folder_key:'terminplan',sort_order:4,name:'Terminplan',visible_for_monteurs:true},
  {id:5,folder_key:'rechnungen',sort_order:5,name:'Rechnungen',visible_for_monteurs:false},
  {id:6,folder_key:'aufmass',sort_order:6,name:'Aufmaß',visible_for_monteurs:true},
  {id:7,folder_key:'dokumentation',sort_order:7,name:'Dokumentation',visible_for_monteurs:true},
  {id:8,folder_key:'zeichnungen',sort_order:8,name:'Zeichnungen',visible_for_monteurs:true},
  {id:9,folder_key:'lieferantenbestellungen',sort_order:9,name:'Lieferantenbestellungen',visible_for_monteurs:false},
  {id:10,folder_key:'fremdangebote',sort_order:10,name:'Fremdangebote',visible_for_monteurs:false},
  {id:11,folder_key:'lagerbestellungen',sort_order:11,name:'Lagerbestellungen',visible_for_monteurs:false},
  {id:12,folder_key:'fotos',sort_order:12,name:'Fotos',visible_for_monteurs:true},
  {id:13,folder_key:'mails',sort_order:13,name:'Mails',visible_for_monteurs:false},
];

function folderButtonLabel(button) {
  return collect(button).find(node => node.type === 'strong')?.props.children;
}

test('desktop preserves the version-2 API root order and server-provided monteur hints', () => {
  const buttons = collect(module.exports.tree({}, {folders:v2Folders})).filter(node => node.type === 'button');
  assert.deepEqual(buttons.map(folderButtonLabel), v2Folders.map(folder => folder.name));
  assert.deepEqual(buttons.map(button => button.props.children[0].props.children.join('')), v2Folders.map(folder => `${folder.sort_order}.`));
  assert.deepEqual(
    buttons.filter(button => button.props.className.includes('is-monteur-visible')).map(folderButtonLabel),
    ['Terminplan', 'Aufmaß', 'Dokumentation', 'Zeichnungen', 'Fotos'],
  );
});

test('desktop folders show exact positive counts with accessible labels, including large totals', () => {
  const html = module.exports.render({a:1,b:12345});
  assert.match(html,/aria-label="1 Datei einschließlich Unterordner"/);
  assert.match(html,/aria-label="12345 Dateien einschließlich Unterordner"/);
  assert.match(html,/>12345<\/span>/);
  assert.equal((html.match(/class="project-folder-file-count"/g)||[]).length,2);
});

test('zero, unknown and failed counts leave an empty reserved slot without a badge or placeholder', () => {
  for (const counts of [{a:0,b:0},{a:null},{}]) {
    const html = module.exports.render(counts);
    assert.doesNotMatch(html,/project-folder-file-count|Dateianzahl nicht verfügbar|>–<|>0<\/span>/);
    assert.equal((html.match(/class="project-folder-count-slot"><\/span>/g)||[]).length,2);
  }
});

test('count badges preserve selection and file-drop handlers', () => {
  let selected, uploaded, dragOver;
  const node = module.exports.tree({a:4},{onSelectFolder:folder=>{selected=folder;},onUploadFiles:(folder,files)=>{uploaded={folder,files};},onDragOverFolder:key=>{dragOver=key;}});
  const button = collect(node).find(item=>item.type==='button');
  button.props.onClick();
  assert.equal(selected.folder_key,'a');
  button.props.onDrop({preventDefault(){},stopPropagation(){},dataTransfer:{types:['Files'],files:['test.pdf']}});
  assert.equal(uploaded.folder.folder_key,'a');
  assert.deepEqual(uploaded.files,['test.pdf']);
  assert.equal(dragOver,null);
});

test('desktop reuses the existing seeded background count cache without counting document rows', () => {
  assert.match(source,/import \{ useProjectFolderFileCounts \} from "\.\/useProjectFolderFileCounts"/);
  assert.match(panel,/useProjectFolderFileCounts\(site.id, folders\)/);
  assert.ok(panel.indexOf('useProjectFolderFileCounts(')<panel.indexOf('if (isLoading)'));
  assert.doesNotMatch(panel,/documents\.items\.length|projectFolderFileCount\(/);
});

test('wider desktop navigation keeps a responsive fallback and muted count styling', () => {
  assert.match(css,/\.project-folder-workspace \{[^}]*grid-template-columns: minmax\(240px, 280px\) minmax\(0, 1fr\)/);
  assert.match(css,/@media \(max-width: 760px\) \{[^]*?\.project-folder-workspace \{\s*grid-template-columns: 1fr;/);
  const badge = css.slice(css.indexOf('.site-detail-page.is-project-file-workspace .project-folder-card .project-folder-file-count {')).split('}')[0];
  assert.match(badge,/background: #e5ebf2;/);
  assert.match(badge,/color: #52657c;/);
  assert.match(badge,/font-variant-numeric: tabular-nums;/);
});

test('monteur visibility is a quiet server-driven hint independent of selection and counts', () => {
  const folders = [
    {id:1,folder_key:'terminplan',sort_order:5,name:'Terminplan',visible_for_monteurs:true},
    {id:2,folder_key:'angebote',sort_order:1,name:'Angebote',visible_for_monteurs:false},
    {id:3,folder_key:'unknown',sort_order:16,name:'Unbekannt'},
  ];
  const buttons = collect(module.exports.tree({terminplan:2},{folders,selectedFolder:folders[0]})).filter(node=>node.type==='button');
  assert.match(buttons[0].props.className,/is-monteur-visible is-selected/);
  assert.match(buttons[0].props.title,/Für Monteure sichtbar/);
  assert.doesNotMatch(buttons[1].props.className,/is-monteur-visible/);
  assert.doesNotMatch(buttons[2].props.className,/is-monteur-visible/);
  assert.match(css,/\.project-folder-card strong \{[^}]*font-weight: 400;/);
  assert.match(css,/\.project-folder-card\.is-monteur-visible strong,[^}]*font-weight: 830;/);
  assert.doesNotMatch(css,/\.project-folder-card\.is-monteur-visible(?:\.is-selected)? \{[^}]*background:/);
  assert.doesNotMatch(css, /#edf4f1/);
  assert.doesNotMatch(module.exports.render({}, { folders: [{ id:1, folder_key:'a', sort_order:1, name:'Fotos', visible_for_monteurs:true }] }),/role="alert"|animation/);
});

test('right click and keyboard menu preserve selection and require edit access', () => {
  let menu, selected, prevented = 0;
  const props = {canManageAccess:true,onMenuChange:value=>{menu=value;},onSelectFolder:()=>{selected=true;}};
  const button = collect(module.exports.tree({},props)).find(item=>item.type==='button');
  const trigger = {getBoundingClientRect:()=>({left:10,bottom:42})};
  button.props.onContextMenu({preventDefault(){prevented++;},clientX:50,clientY:60,currentTarget:trigger});
  assert.equal(menu.folder.name,'Angebote');
  assert.equal(menu.x,50);
  assert.equal(menu.y,60);
  assert.equal(selected,undefined);
  button.props.onKeyDown({key:'F10',shiftKey:true,preventDefault(){prevented++;},currentTarget:trigger});
  assert.equal(menu.x,30);
  assert.equal(menu.y,42);
  menu=null;
  const blocked = collect(module.exports.tree({},{...props,canManageAccess:false})).find(item=>item.type==='button');
  blocked.props.onContextMenu({preventDefault(){prevented++;}});
  assert.equal(menu,null);
  assert.equal(prevented,2);
  assert.equal(blocked.props['aria-haspopup'],undefined);
});
