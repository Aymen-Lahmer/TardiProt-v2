/* TardiProt: JSON-backed volcano plot and heatmap, native SVG and CSV append. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';
  const colors = {down:'#336daf',up:'#c35825',neutral:'#a6afb8'};
  const labels = {down:'Higher in normal (assumed)',up:'Higher in cryptobiosis (assumed)',neutral:'Below thresholds'};
  const text = v => v == null ? '' : String(v).trim();
  const key = v => text(v).toLowerCase();
  const num = n => n == null ? '—' : n.toLocaleString('en-US',{maximumFractionDigits:2});
  const prob = n => n == null ? '—' : n === 0 ? '0 (underflow)' : n < .001 ? n.toExponential(2) : n.toPrecision(4);
  const signed = n => n == null ? '—' : (n>0?'+':'')+n.toFixed(2);
  // A reported zero is plotted at the smallest positive JS number, not silently changed in the data.
  const significance = n => -Math.log10(Math.max(Number.MIN_VALUE,n));
  let original = [], proteins = [], selected = null, ready = false, batch = 0;
  const number = (v, name) => {
    if(v == null || text(v)==='')return null;
    if(typeof v!=='number' && typeof v!=='string')throw Error('Invalid '+name);
    const s=text(v).replace(',','.');
    if(!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s)||!Number.isFinite(Number(s)))throw Error('Invalid '+name);
    return Number(s);
  };
  function normalize(d, origin, adjustment='') {
    const id=text(d.name ?? d.gene_id ?? d.id),family=text(d.family ?? d.famille);
    if(!id||!family)throw Error('Missing protein name or family');
    const normal=number(d.normal_ua ?? d.normal,'normal abundance');
    const crypto=number(d.cryptobiosis_ua ?? d.crypto,'cryptobiosis abundance');
    if((normal!==null&&normal<=0)||(crypto!==null&&crypto<=0))throw Error('Abundances must be positive');
    if((normal===null)!==(crypto===null))throw Error('Provide both abundances or neither');
    const suppliedFC=number(d.log2_fc ?? d.log2_fold_change ?? d.fc,'log2FC');
    const fc=suppliedFC ?? (normal!==null?Math.log2(crypto)-Math.log2(normal):null);
    if(fc===null || Math.abs(fc)>10000)throw Error('Missing or out-of-range log2FC');
    if(suppliedFC!==null&&normal!==null&&Math.abs(fc-(Math.log2(crypto)-Math.log2(normal)))>.02)throw Error('log2FC disagrees with supplied abundances');
    const p=number(d.p_value ?? d.p,'raw p-value'),q=number(d.adj_p_value ?? d.adjusted_p_value ?? d.q,'adjusted p-value');
    for(const v of [p,q])if(v!==null&&(v<0||v>1))throw Error('p-values must be between 0 and 1');
    if(p===null&&q===null)throw Error('Missing raw or adjusted p-value');
    const active=Array.isArray(d.active_conditions)?d.active_conditions: text(d.active_conditions).split('|');
    return {id,family,fc,p,q,normal,crypto,conditions:[...new Set(active.map(text).filter(Boolean))],full_name:text(d.full_name),description:text(d.description),uniprot:text(d.uniprot_id),pdb:text(d.pdb_id),location:text(d.localization),origin,source:text(d.source)||(origin==='json'?'JSON database':'CSV import'),adjustment:q!==null?(text(d.adjustment)||adjustment||'Supplied adjusted p'):'Pending BH'};
  }
  function adjustBatch(rows, label) {
    const raw=rows.filter(d=>d.p!==null).sort((a,b)=>a.p-b.p);let prev=1;
    for(let i=raw.length-1;i>=0;i--){prev=Math.min(prev,raw[i].p*raw.length/(i+1));if(raw[i].q===null){raw[i].q=prev;raw[i].adjustment=label+' (n='+raw.length+')';}}
  }
  function status(d){const v=d[$('metric').value];return v==null||v>+$('alpha').value||Math.abs(d.fc)<+$('fc').value||d.fc===0?'neutral':d.fc>0?'up':'down';}
  function filtered(){
    const query=key($('query').value);
    return proteins.filter(d=>key(d.id).includes(query)&&(!$('family').value||d.family===$('family').value)&&(!$('condition').value||($('condition').value==='__unknown__'?!d.conditions.length:d.conditions.includes($('condition').value))));}
  function el(name,attrs={},content){const e=document.createElementNS(ns,name);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));if(content!==undefined)e.textContent=content;return e;}
  // Linked selection. Map each protein to the three elements representing it.
  let current = [], order = 0, highlighted = null;
  const nodes = new Map();
  const element = (tag, content, cls) => {
    const node = document.createElement(tag);
    if (content != null) node.textContent = content;
    if (cls) node.className = cls;
    return node;
  };
  function details(d) {
    $('selected-name').textContent = d ? d.id+' · '+d.family : 'No protein selected';
    $('selected-status').textContent = d ? labels[status(d)] : '';
    $('description').textContent = d ? [d.full_name,d.description].filter(Boolean).join(' — ') : '';
    $('readout').textContent=d
      ? d.id+'   ·   log₂FC '+signed(d.fc)+'   ·   '+($('metric').value==='q'?'Adj. p ':'Raw p ')+prob(d[$('metric').value])
      : 'No protein selected';
    const fields = d ? [
      ['Log₂FC', signed(d.fc)], ['Adjusted p', prob(d.q)], ['Raw p', prob(d.p)],
      ['Normal (AU)', num(d.normal)], ['Cryptobiosis (AU)', num(d.crypto)],
      ['UniProt',d.uniprot], ['PDB',d.pdb], ['Location',d.location],
      ['Conditions',d.conditions.join(', ')], ['Source',d.source], ['Adjustment',d.adjustment]
    ] : [];
    $('values').replaceChildren(...fields.map(([title,value])=>{
      const group = element('div');
      group.append(element('dt',title),element('dd',value||'—'));
      return group;
    }));
  }
  function mark(d) {
    if (highlighted===d && d) return;
    nodes.get(highlighted)?.forEach(node=>node.classList.remove('chosen'));
    highlighted=d;
    nodes.get(d)?.forEach(node=>node.classList.add('chosen'));
    details(d);
  }
  function link(node,d) {
    node.dataset.id=d.id;
    nodes.get(d).push(node);
    const choose = () => {
      selected=d;
      mark(d);
      const row = nodes.get(d).find(n=>n.classList.contains('hm'));
      if (row && row!==node) {
        const pane=$('heat').parentElement;
        pane.scrollTop=row.getBoundingClientRect().top-pane.getBoundingClientRect().top+
          pane.scrollTop-pane.clientHeight/2+row.clientHeight/2;
      }
    };
    node.addEventListener('mouseenter',()=>mark(d));
    node.addEventListener('mouseleave',()=>mark(selected));
    node.addEventListener('focusin',()=>mark(d));
    node.addEventListener('focusout',()=>mark(selected));
    node.addEventListener('click',choose);
    if(node.namespaceURI===ns) node.addEventListener('keydown',e=>{
      if(e.key===' '||e.key==='Enter'){e.preventDefault();choose();}
    });
  }
  function volcano(data) {
    const metric=$('metric').value, alpha=+$('alpha').value, cut=+$('fc').value;
    const compact=$('plot').clientWidth<480;
    const w=compact?355:630, h=compact?308:374;
    const L=compact?43:53,R=w-16,T=18,B=h-46;
    const xMax=Math.max(2,Math.ceil(data.reduce((max,d)=>Math.max(max,Math.abs(d.fc)),cut)+.25));
    const ceiling=data.reduce((max,d)=>Math.max(max,significance(d[metric])),significance(alpha));
    const yStep=Math.max(1,Math.ceil(ceiling/7));
    const yMax=Math.ceil((ceiling+.24)/yStep)*yStep;
    const X=v=>L+(R-L)*(v/xMax+1)/2, Y=v=>B-(B-T)*v/yMax;
    const svg=el('svg',{viewBox:'0 0 '+w+' '+h,role:'group','aria-label':'Volcano plot'});
    const line=(x1,y1,x2,y2,stroke='#e1e7eb',dash='')=>
      svg.append(el('line',{x1,y1,x2,y2,stroke,'stroke-dasharray':dash}));
    const title=(x,y,str,attributes={})=>
      svg.append(el('text',{x,y,'text-anchor':'middle',...attributes},str));
    const boundary=Y(significance(alpha));
    for (const [left,right,color] of [[L,X(-cut),colors.down],[X(cut),R,colors.up]]) {
      svg.append(el('rect',{x:left,y:T,width:right-left,height:boundary-T,fill:color,opacity:.055}));
    }
    for (let i=0;i<=yMax;i+=yStep) {
      line(L,Y(i),R,Y(i));
      title(L-8,Y(i)+4,i,{'text-anchor':'end'});
    }
    const step=Math.ceil(xMax/(compact?3:5));
    for(let i=-Math.floor(xMax/step);i<=Math.floor(xMax/step);i++){
      const v=step*i;
      line(X(v),T,X(v),B,v?'#e1e7eb':'#acb8c2');
      title(X(v),B+19,v);
    }
    for (const k of new Set([-cut,cut])) line(X(k),T,X(k),B,'#81919e','4 4');
    line(L,boundary,R,boundary,'#81919e','4 4');
    title((L+R)/2,h-5,'Log₂ fold change');
    title(0,0,metric==='p'?'−log₁₀(raw p)':'−log₁₀(adjusted p)',{transform:'translate(13 '+(B+T)/2+') rotate(-90)'});
    const coords=data.map(d=>({d,x:X(d.fc),y:Y(significance(d[metric]))}));
    const used=[];
    for (const {d,x,y} of coords) {
      const hint=d.id+' · log₂FC '+signed(d.fc)+' · '+(metric==='p'?'p ':'adj. p ')+prob(d[metric]);
      const c=el('circle',{cx:x,cy:y,r:data.length>100?4:6.5,fill:colors[status(d)],
        class:'point'+(d.origin==='csv'?' imported':''),role:'button',tabindex:0,'aria-label':hint});
      c.append(el('title',{},hint));
      link(c,d);
      svg.append(c);
      if (data.length>24||compact||d.id.length>22) continue;
      // Try both sides of each point, omitting labels that would overlap.
      const width=d.id.length*7.1+4;
      for(const [a,b] of [[x+11,y],[x-width-11,y],[x-width/2,y-17],[x-width/2,y+18]]){
        if(a<L||a+width>R||b<T+7||b>B-8)continue;
        if(coords.some(p=>Math.abs(p.y-b)<14 && p.x>a-9 && p.x<a+width+9))continue;
        if(used.some(p=>Math.abs(p.b-b)<17 && p.a<a+width && p.end>a))continue;
        used.push({a,b,end:a+width});
        title(a+width/2,b+4,d.id,{class:'tag'});
        break;
      }
    }
    $('plot').replaceChildren(svg);
  }
  function heatmap(data) {
    const absolute=$('mode').value==='abs';
    const max=proteins.reduce((m,d)=>Math.max(m,absolute?Math.max(d.normal||0,d.crypto||0):Math.abs(d.fc)/2),0);
    const bound=max||1;
    const cold=[51,109,175],warm=[195,81,31],light=[246,248,249],dark=[20,104,97];
    const color=(end,t)=>light.map((v,i)=>Math.round(v+(end[i]-v)*t));
    const css=rgb=>'rgb('+rgb.join(',')+')';
    $('gradient').style.background='linear-gradient(to right,'+
      (absolute?[light,dark]:[cold,light,warm]).map(css).join(',')+')';
    $('low').textContent=absolute?'0':signed(-bound);
    $('high').textContent=absolute?num(bound):signed(bound);
    const absent=data.filter(d=>d.normal==null).length;
    $('heat-note').textContent=absolute?
      'Shared scale in AU. '+absent+' rows lack abundances (hatched).':
      'Centered log₂ values per protein (−log₂FC/2, +log₂FC/2). White marks the midpoint.';
    const sorted=[...data].sort([(a,b)=>b.fc-a.fc,(a,b)=>a.fc-b.fc,
      (a,b)=>a.id.localeCompare(b.id),(a,b)=>a.family.localeCompare(b.family)||b.fc-a.fc][order]);
    const rows=sorted.map(d=>{
      const row=element('button',null,'hm');
      const values=absolute?[d.normal,d.crypto]:[-d.fc/2,d.fc/2];
      row.append(element('span',d.id));
      for(const v of values) {
        const cell=element('span',absolute?num(v):signed(v),'cell');
        if (v==null) cell.classList.add('missing');
        else {
          const rgb=color(absolute?dark:v<0?cold:warm,Math.abs(v)/bound);
          cell.style.backgroundColor=css(rgb);
          const lum=rgb.map(k=>k/255).map(k=>k<=.04045?k/12.92:((k+.055)/1.055)**2.4);
          cell.style.color=lum[0]*.2126+lum[1]*.7152+lum[2]*.0722<.18?'white':'#101b25';
        }
        row.append(cell);
      }
      row.title=d.id+' · '+d.family+' · log₂FC '+signed(d.fc);
      row.setAttribute('aria-label',row.title+' · Normal '+row.children[1].textContent+' · Cryptobiosis '+row.children[2].textContent);
      link(row,d);
      return row;
    });
    $('heat').replaceChildren(...rows);
    if (!rows.length) $('heat').append(element('div','No matching proteins','empty'));
  }
  function draw() {
    const metric=$('metric').value, subset=filtered();
    const available=subset.filter(d=>d[metric]!=null);
    current=available.filter(d=>!$('only').checked||status(d)!=='neutral');
    if(!current.includes(selected))selected=current[0]||null;
    nodes.clear();
    highlighted=null;
    const counts={up:0,down:0,neutral:0};
    for(const d of current){nodes.set(d,[]);counts[status(d)]++;}
    for(const [s,n] of Object.entries(counts))$('count-'+s).textContent=n;
    $('dataset-count').textContent=current.length+' / '+proteins.length+' proteins';
    $('fc-value').textContent=(+$('fc').value).toFixed(2);
    if(current.length)volcano(current);
    else $('plot').replaceChildren(element('div',!ready?'Loading…':
      subset.length&&!available.length?'No raw p-values here. Select adjusted p-values.':'No proteins match the filters.','empty'));
    heatmap(current);
    $('plot-note').textContent=[
      subset.length>available.length?(subset.length-available.length)+' without the selected p-value omitted from both charts.':'',
      current.some(d=>d[metric]===0)?'Zero p-values are drawn at the smallest positive JS number.':'',
      'Hover to inspect a protein or click to keep it selected.'
    ].join(' ');
    $('protein-rows').replaceChildren(...current.map(d=>{
      const tr=element('tr'),first=element('td');
      first.append(element('button',d.id));tr.append(first);
      for(const value of [d.family,num(d.normal),num(d.crypto),signed(d.fc),prob(d.p),prob(d.q),d.source]){
        tr.append(element('td',value));
      }
      link(tr,d);
      return tr;
    }));
    mark(selected);
  }
  function resetFilters(){
    $('query').value='';
    $('family').value='';$('condition').value='';$('metric').value='q';
    $('only').checked=false;$('alpha').selectedIndex=0;$('fc').value='.5';
  }
  $('sort').onclick=()=>{
    order=(order+1)%4;
    $('sort').textContent=['Log₂FC ↓','Log₂FC ↑','Name A–Z','Family A–Z'][order];
    draw();
  };
  $('clear').onclick=()=>{resetFilters();draw();};
  $('open-import').onclick=()=>{
    const panel=$('import-box');
    panel.hidden=!panel.hidden;
    $('open-import').setAttribute('aria-expanded',String(!panel.hidden));
  };
  const mq=matchMedia('(max-width: 580px)');
  mq.addEventListener('change',draw);
  function refreshOptions(id,values,label){const node=$(id),old=node.value;node.replaceChildren(new Option(label,''),...values.map(v=>new Option(v==='__unknown__'?'Not annotated':v,v)));node.value=values.includes(old)?old:'';}
  function updateDataset(){refreshOptions('family',[...new Set(proteins.map(d=>d.family))].sort(),'All families');const conditions=[...new Set(proteins.flatMap(d=>d.conditions))].sort();if(proteins.some(d=>!d.conditions.length))conditions.push('__unknown__');refreshOptions('condition',conditions,'All annotations');const imported=proteins.filter(d=>d.origin==='csv').length;$('dataset-count').textContent=proteins.length+' proteins';$('dataset-tag').textContent=`${proteins.length-imported} JSON · ${imported} CSV · ${proteins.filter(d=>d.source.startsWith("simulated")).length} simulated`;$('fc').max=Math.max(4,Math.ceil(proteins.reduce((m,d)=>Math.max(m,Math.abs(d.fc)),0)*2)/2);draw();}
  function message(t,kind=''){$('import-message').textContent=t;$('import-message').dataset.kind=kind;}
  function busy(value){for(const id of ['csv-file','import-button','reset-data','download'])$(id).disabled=value||!ready;}
  // Quoted fields, BOM, commas and semicolons, CRLF and escaped quotes.
  function parseCSV(raw){const text=raw.replace(/^\uFEFF/,'');const header=text.trimStart().split(/\r?\n/,1)[0];const sep=header.includes(';')&&!header.includes(',')?';':',';const rows=[];let row=[],cell='',quoted=false,closed=false;
    const pushCell=()=>{row.push(cell.trim());cell='';closed=false;};const pushRow=()=>{pushCell();if(row.some(v=>v!==''))rows.push(row);row=[];};
    for(let i=0;i<text.length;i++){const ch=text[i];if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=ch;}else if(ch===sep)pushCell();else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;pushRow();}else if(ch==='"'&&!cell.trim()&&!closed){cell='';quoted=true;}else if(closed&&/\s/.test(ch))continue;else if(ch==='"'||closed)throw Error('Invalid CSV quoting');else cell+=ch;}
    if(quoted)throw Error('Unclosed quoted CSV field');pushRow();if(rows.length<2)throw Error('CSV needs a header and data');if(rows.length>5001)throw Error('Maximum 5,000 rows per file');return rows;}
  function readCSV(raw){const [header,...rows]=parseCSV(raw),names=header.map(key);if(new Set(names).size!==names.length)throw Error('Duplicate column names');return rows.map((r,i)=>{try{if(r.length!==names.length)throw Error('Wrong number of columns');const d=Object.fromEntries(names.map((n,j)=>[n,r[j]||undefined]));return normalize(d,'csv');}catch(e){throw Error(`CSV data row ${i+1}: ${e.message}`);}});}
  $('import-form').addEventListener('submit',async e=>{e.preventDefault();const file=$('csv-file').files[0];if(!ready||!file)return;busy(true);try{if(file.size>5_000_000)throw Error('Maximum file size: 5 MB');const rows=readCSV(await file.text());const seen=new Set(proteins.map(d=>key(d.id)));const added=[],skipped=[];for(const d of rows){if(seen.has(key(d.id)))skipped.push(d.id);else{seen.add(key(d.id));added.push(d);}}if(proteins.length+added.length>5000)throw Error('Maximum 5,000 active proteins');if(added.length){adjustBatch(added,'BH · CSV batch '+(++batch));proteins=[...proteins,...added];$('query').value='';$('only').checked=false;$('family').value='';$('condition').value='';$('metric').value='q';updateDataset();}$('csv-file').value='';message(`${added.length} added; ${skipped.length} duplicate name(s) skipped. ${proteins.length} total. JSON unchanged.`+(skipped.length?' Skipped: '+skipped.slice(0,8).join(', ')+(skipped.length>8?'…':'') : ''),'success');}catch(err){message('Import failed: '+err.message+'. Existing data unchanged.','error');}finally{busy(false);}});
  $('reset-data').addEventListener('click',()=>{proteins=original.map(d=>({...d}));batch=0;selected=null;resetFilters();$('mode').value='rel';$('csv-file').value='';$('family').value='';$('condition').value='';$('metric').value='q';updateDataset();message('JSON dataset restored; CSV additions cleared.','success');});
  const csvEscape=v=>{let s=v==null?'':String(v);if(typeof v==='string'&&/^[\s]*[=+@-]/.test(s))s="'"+s;return /[",;\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  $('download').addEventListener('click',()=>{const rows=[['name','family','normal_ua','cryptobiosis_ua','log2_fc','p_value','adj_p_value','adjustment','source','active_conditions','uniprot_id','pdb_id','localization','full_name','description'],...proteins.map(d=>[d.id,d.family,d.normal,d.crypto,d.fc,d.p,d.q,d.adjustment,d.source,d.conditions.join('|'),d.uniprot,d.pdb,d.location,d.full_name,d.description])];const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(csvEscape).join(',')).join('\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='tardiprot_combined.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);});
  ['family','condition','metric','alpha','fc','mode','only','query'].forEach(id=>$(id).addEventListener('input',draw));
  // L'API Django renvoie un objet dont la propriété results contient les protéines.
  async function init() {
    busy(true);
    draw();
    try {
      const url = document.querySelector('.stress-page').dataset.jsonUrl;
      const response = await fetch(url, {cache: 'no-cache'});
      if (!response.ok) throw Error('HTTP ' + response.status + ' for ' + url);
      const payload = await response.json();
      const raw = Array.isArray(payload) ? payload : payload?.results;
      if (!Array.isArray(raw)) throw Error('Expected a protein list in results');
      if (raw.length > 5000) throw Error('Maximum 5,000 database entries');
      const seen = new Set();
      original = [];
      const skipped = [];
      for (const record of raw) {
        try {
          const protein = normalize(record, 'json', 'JSON · supplied');
          if (protein.q === null || seen.has(key(protein.id))) throw Error('Missing adjusted p or duplicate');
          seen.add(key(protein.id));
          original.push(protein);
        } catch (error) {
          skipped.push(record?.name || 'unnamed');
        }
      }
      proteins = original.map(d => ({...d}));
      ready = true;
      updateDataset();
      if (skipped.length) message('Incomplete, invalid or duplicate records skipped (' + skipped.length + ') — ' + skipped.slice(0,5).join(', '),'error');
      else if (!raw.length) message('No public records returned. Check DATA_DIR / proteins_data.json.','error');
      else message('');
    } catch (error) {
      $('plot').textContent = 'Database unavailable';
      message('Unable to load proteins — ' + error.message, 'error');
      $('plot-note').textContent = 'Check the Django API URL.';
    } finally {
      busy(false);
    }
  }
  init();
})();
