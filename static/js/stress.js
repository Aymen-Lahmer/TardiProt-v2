/* Interactive volcano plot; no third-party library or network required. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const svgNS = 'http://www.w3.org/2000/svg';
  const colors = { down:'#547b9e', up:'#458a85', neutral:'#a6afb8' };
  const labels = { down:'Higher in normal', up:'Higher in cryptobiosis', neutral:'Below thresholds' };
  const num = n => n.toFixed(2);
  const prob = n => n < .001 ? n.toExponential(2) : n.toFixed(4);
  const signed = n => (n>0?'+':'')+n.toFixed(2);
  let proteins = PROTEINS.map(d=>({...d, source:"demo"}));
  let selected = proteins.reduce((a,b) => a.p<b.p?a:b);
  const visible = () => proteins.filter(d => $('family').value==='all'||'family:'+d.family===$('family').value);
  function status(d) {
    const cutoff = +$('fc').value;
    if(d[$('metric').value] > +$('alpha').value || Math.abs(d.fc)<cutoff || d.fc===0) return 'neutral';
    return d.fc>0?'up':'down';
  }
  function el(name, attrs={}, text) {
    const e=document.createElementNS(svgNS,name);
    Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));
    if(text!==undefined) e.textContent=text;
    return e;
  }
  function showDetails(d) {
    $('selected-name').textContent=d.id+' · '+d.family;
    $('selected-status').textContent=labels[status(d)];
    $('selected-status').style.color=colors[status(d)];
    $('normal-value').textContent=num(d.normal)+' AU';
    $('crypto-value').textContent=num(d.crypto)+' AU';
    const max=Math.max(d.normal,d.crypto);
    $('normal-bar').style.width=100*d.normal/max+'%';
    $('crypto-bar').style.width=100*d.crypto/max+'%';
    $('selected-fc').textContent=signed(d.fc);
    $('selected-p').textContent=prob(d.p);
    $('selected-q').textContent=prob(d.q);
  }
  function select(d) {
    selected=d;
    showDetails(d);
    document.querySelectorAll('#plot circle').forEach(e=>e.classList.toggle('selected',e.dataset.id===d.id));
    document.querySelectorAll('#protein-rows tr').forEach(e=>e.classList.toggle('active',e.dataset.id===d.id));
  }
  function draw() {
    const data=visible(); if(!data.includes(selected)) selected=data[0];
    const metric=$('metric').value, alpha=+$('alpha').value, fc=+$('fc').value;
    $('fc-value').textContent=fc.toFixed(2);
    const W=900,H=430,L=65,R=23,T=20,B=55, right=W-R, bottom=H-B;
    const xmax=Math.max(1.6,fc+.15,Math.ceil(proteins.reduce((m,d)=>Math.max(m,Math.abs(d.fc)),0)*2)/2+.15);
    const ymax=Math.ceil(proteins.reduce((m,d)=>Math.max(m,-Math.log10(d[metric])),-Math.log10(alpha))+.35);
    const x=v=>L+(v+xmax)/(2*xmax)*(right-L);
    const y=v=>bottom-v/ymax*(bottom-T);
    const svg=el('svg',{viewBox:`0 0 ${W} ${H}`,role:'group','aria-label':'Differential abundance volcano plot; select a protein point'});
    const line=(x1,y1,x2,y2,stroke='#e6ebed',dash='')=>svg.append(el('line',{x1,y1,x2,y2,stroke,'stroke-width':1,'stroke-dasharray':dash}));
    svg.append(el('rect',{x:L,y:T,width:right-L,height:bottom-T,fill:'#fafbfb',rx:5}));
    for(let i=0, step=Math.max(1,Math.ceil(ymax/8));i<=ymax;i+=step) {line(L,y(i),right,y(i));svg.append(el('text',{x:L-10,y:y(i)+4,'text-anchor':'end'},i));}
    for(let step=xmax<=3?.5:Math.ceil(xmax/5),i=Math.ceil(-xmax/step);i<=Math.floor(xmax/step);i++) { const v=i*step; line(x(v),T,x(v),bottom);svg.append(el('text',{x:x(v),y:bottom+20,'text-anchor':'middle'},v)); }
    line(x(0),T,x(0),bottom,'#a8b2b9');
    [-fc,fc].filter((v,i,a)=>a.indexOf(v)===i).forEach(v=>line(x(v),T,x(v),bottom,'#8e9da6','5 5'));
    line(L,y(-Math.log10(alpha)),right,y(-Math.log10(alpha)),'#8e9da6','5 5');
    line(L,bottom,right,bottom,'#a8b2b9');line(L,T,L,bottom,'#a8b2b9');
    svg.append(el('text',{x:(L+right)/2,y:H-10,'text-anchor':'middle',class:'axis-label'},'Log₂ fold change (cryptobiosis / normal)'));
    svg.append(el('text',{transform:`translate(17 ${(T+bottom)/2}) rotate(-90)`,'text-anchor':'middle',class:'axis-label'},metric==='p'?'−Log₁₀(p-value)':'−Log₁₀(adjusted p-value)'));
    const counts={up:0,down:0,neutral:0};
    data.forEach(d=>{
      const s=status(d);counts[s]++;
      const c=el('circle',{cx:x(d.fc),cy:y(-Math.log10(d[metric])),r:6,fill:colors[s],tabindex:0,role:'button','aria-label':`${d.id}, log2 fold change ${signed(d.fc)}, ${metric==='p'?'p':'adjusted p'} ${prob(d[metric])}`,class:d===selected?'selected':''});
      c.dataset.id=d.id;c.append(el('title',{},`${d.id} | Normal: ${num(d.normal)} AU | Cryptobiosis: ${num(d.crypto)} AU | Log2 FC: ${signed(d.fc)} | p: ${prob(d.p)} | adjusted p: ${prob(d.q)}`));
      c.addEventListener('mouseenter',()=>showDetails(d));c.addEventListener('mouseleave',()=>showDetails(selected));
      c.addEventListener('focus',()=>showDetails(d));c.addEventListener('blur',()=>showDetails(selected));
      c.addEventListener('click',()=>select(d));c.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(d);}});
      svg.append(c);
    });
    $('plot').replaceChildren(svg);
    Object.keys(counts).forEach(k=>$('count-'+k).textContent=counts[k]);
    $('protein-rows').replaceChildren(...data.map(d=>{
      const tr=document.createElement('tr');tr.dataset.id=d.id;
      if(d===selected)tr.classList.add('active');
      [d.id,d.family,num(d.normal),num(d.crypto),signed(d.fc),prob(d.p),prob(d.q)].forEach((value,i)=>{
        const td=document.createElement('td');
        if(i===0){const b=document.createElement('button');b.type='button';b.textContent=value;b.addEventListener('click',()=>select(d));td.append(b);}else td.textContent=value;
        tr.append(td);
      });return tr;
    }));
    showDetails(selected);
  }
  ['family','metric','alpha','fc'].forEach(id=>$(id).addEventListener('input',draw));
  // Data import and export use the active dataset, never the original constant.
  const csvEscape = value => {
    const s = String(value);
    return /[",;\r\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
  };
  function downloadCsv(name, rows) {
    const csv=rows.map(row=>row.map(csvEscape).join(',')).join('\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('download').addEventListener('click',()=>downloadCsv('tardiprot_differential_abundance.csv',[
    ['gene_id','famille','normal_ua','cryptobiosis_ua','log2_fold_change','p_value','adjusted_p_value','source'],
    ...visible().map(d=>[d.id,d.family,d.normal,d.crypto,d.fc,d.p,d.q,d.source])
  ]));
  $('template').addEventListener('click',()=>downloadCsv('tardiprot_import_example.csv',[
    ['gene_id','famille','normal_ua','cryptobiosis_ua','p_value','source'],
    ['CAHS_11','CAHS',120,350,.002,'demo'],['SAHS_11','SAHS',400,110,.008,'demo'],['LEAM_11','LEAM',180,190,.65,'demo']
  ]));
  function message(text,kind='') {
    $('import-message').textContent=text;
    $('import-message').dataset.kind=kind;
  }
  // RFC-style quoted cells, escaped double quotes and CRLF; auto-detect comma/semicolon.
  function parseCSV(text) {
    text=text.replace(/^\uFEFF/,'');
    const header=text.split(/\r?\n/,1)[0];
    const sep=header.includes(';')&&!header.includes(',')?';':',';
    const rows=[]; let row=[], cell='', quoted=false, closed=false;
    const pushCell=()=>{row.push(cell.trim());cell='';closed=false;};
    const pushRow=()=>{pushCell();if(row.some(v=>v!==''))rows.push(row);row=[];};
    for(let i=0;i<text.length;i++) {
      const ch=text[i];
      if(quoted) {
        if(ch==='"') { if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;} }
        else cell+=ch;
      } else if(ch===sep)pushCell();
      else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;pushRow();}
      else if(ch==='"'&&!cell.trim()&&!closed){cell='';quoted=true;}
      else if(closed&&/\s/.test(ch))continue;
      else if(ch==='"'||closed)throw new Error('Invalid CSV quoting.');
      else cell+=ch;
    }
    if(quoted)throw new Error('Unclosed quoted CSV field.');
    pushRow();
    if(rows.length<2)throw new Error('The CSV must contain a header and at least one protein.');
    if(rows.length>5001)throw new Error('Maximum 5,000 proteins per file.');
    return rows;
  }
  function readProteins(text) {
    const [header,...rows]=parseCSV(text);
    const names=header.map(s=>s.toLowerCase());
    const column=(...aliases)=>names.findIndex(s=>aliases.includes(s));
    const columns={id:column('gene_id','id'),family:column('famille','family'),normal:column('normal_ua','normal'),crypto:column('cryptobiosis_ua','crypto'),p:column('p_value','p'),source:column('source')};
    if(Object.entries(columns).some(([k,v])=>k!=='source'&&v<0))throw new Error('Missing columns. Required: gene_id, famille, normal_ua, cryptobiosis_ua, p_value (raw).');
    if(new Set(names).size!==names.length)throw new Error('Duplicate CSV column names.');
    const seen=new Set();
    return rows.map((row,i)=>{
      const fail=reason=>{throw new Error(`Data row ${i+1}: ${reason}`);};
      if(row.length!==header.length)fail('wrong number of columns.');
      const id=row[columns.id],family=row[columns.family];
      // Reject spreadsheet formula prefixes in labels (including on later CSV export).
      if(!id||!family||/^[=+@-]/.test(id)||/^[=+@-]/.test(family)||/[\r\n\t]/.test(id+family))fail('invalid protein ID or family.');
      if(seen.has(id))fail('duplicate protein ID: '+id);seen.add(id);
      const number=k=>{const v=row[columns[k]].replace(',','.'); if(!v||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(v)||!Number.isFinite(Number(v)))fail('invalid number for '+k);return Number(v);};
      const normal=number('normal'),crypto=number('crypto'),p=number('p');
      if(normal<=0||crypto<=0)fail('both abundances must be positive.');
      if(p<=0||p>1)fail('raw p-value must be greater than 0 and at most 1.');
      const source=columns.source>=0&&row[columns.source].toLowerCase()==='demo'?'demo':'import';
      return {id,family,normal,crypto,fc:Math.log2(crypto)-Math.log2(normal),p,source};
    });
  }
  // BH over the complete active set, not just the visible family.
  function adjustBH(data) {
    const sorted=[...data].sort((a,b)=>a.p-b.p); let prev=1;
    for(let i=sorted.length-1;i>=0;i--) {prev=Math.min(prev,sorted[i].p*sorted.length/(i+1));sorted[i].q=prev;}
  }
  const originalMethod=$('data-method').textContent,originalWarning=$('data-warning').textContent;
  function updateDataset(data) {
    proteins=data;adjustBH(proteins);
    const all=document.createElement('option');all.value='all';all.textContent='All families';
    const opts=[...new Set(proteins.map(d=>d.family))].map(f=>{const o=document.createElement('option');o.value='family:'+f;o.textContent=f;return o;});
    $('family').replaceChildren(all,...opts);
    const demo=proteins.filter(d=>d.source==='demo').length;
    $('dataset-count').textContent=proteins.length+' proteins';
    $('dataset-tag').textContent=demo===proteins.length?'Simulated dataset':demo?'Mixed dataset · includes simulation':'Imported dataset';
    $('data-method').textContent=demo===proteins.length&&proteins.length===PROTEINS.length&&proteins.every(d=>PROTEINS.some(o=>o.id===d.id&&o.p===d.p&&o.normal===d.normal&&o.crypto===d.crypto))?originalMethod:'Log2 fold change is calculated from the two abundance means. Raw p-values are supplied by the input data; BH correction is recalculated over all '+proteins.length+' active proteins. No new statistical tests are performed on import.';
    $('data-warning').textContent=demo===proteins.length?originalWarning:demo?'Mixed dataset: includes simulated values. Do not interpret combined results as experimental evidence. Replace the dataset for real analyses.':'Imported results: statistical validity depends on the original experiment and tests. Abundances must be comparable and p-values must be raw, from the same testing family.';
    const maxFC=proteins.reduce((m,d)=>Math.max(m,Math.abs(d.fc)),0);
    $('fc').max=Math.max(1.5,Math.ceil(maxFC*2)/2);
    selected=proteins.reduce((a,b)=>a.p<b.p?a:b);draw();
  }
  $('import-form').addEventListener('submit',async e=>{
    e.preventDefault();const file=$('csv-file').files[0];if(!file)return;
    const mode=$('import-mode').value; $('import-button').disabled=true;$('reset-data').disabled=true;
    try {
      if(file.size>5_000_000)throw new Error('File exceeds the 5 MB limit.');
      const incoming=readProteins(await file.text());
      if(mode==='append') {
        const existing=new Set(proteins.map(d=>d.id));
        const duplicate=incoming.find(d=>existing.has(d.id));
        if(duplicate)throw new Error('Protein ID already exists: '+duplicate.id+'. Use replace mode or choose unique IDs.');
        if(proteins.length+incoming.length>5000)throw new Error('Maximum 5,000 active proteins.');
      }
      updateDataset(mode==='append'?[...proteins,...incoming]:incoming);
      message(`${incoming.length} proteins ${mode==='append'?'added':'imported'}; ${proteins.length} active. BH correction updated. Data stays in this browser session.`,'success');
      $('csv-file').value='';
    } catch(err){message('Import failed: '+err.message+' Existing data unchanged.','error');}
    finally{$('import-button').disabled=false;$('reset-data').disabled=false;}
  });
  $('reset-data').addEventListener('click',()=>{updateDataset(PROTEINS.map(d=>({...d,source:'demo'})));message('Original simulated dataset restored.','success');});
  updateDataset(proteins);
})();
