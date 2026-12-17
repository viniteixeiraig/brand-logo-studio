import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Search, RefreshCw, Download, Globe, Check, ExternalLink, FileCode2, Package, History, X, AlertCircle, Sparkles } from 'lucide-react';
import * as SimpleIcons from 'simple-icons';
import JSZip from 'jszip';
import './style.css';

const clean = (s='') => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const slugify = (s='') => clean(s).replace(/\s+/g,'');
const esc = (s='') => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function recolorSvg(svg, color) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror') || !doc.documentElement || doc.documentElement.tagName.toLowerCase() !== 'svg') {
    throw new Error('O SVG selecionado está malformado e não pode ser exportado.');
  }
  const root = doc.documentElement;
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const nodes = [root, ...root.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line,text,use,g')];
  nodes.forEach(node => {
    const fill = node.getAttribute('fill');
    const stroke = node.getAttribute('stroke');
    if (fill && fill.toLowerCase() !== 'none' && !fill.startsWith('url(')) node.setAttribute('fill', color);
    if (stroke && stroke.toLowerCase() !== 'none' && !stroke.startsWith('url(')) node.setAttribute('stroke', color);
    const style = node.getAttribute('style');
    if (style) {
      const updated = style.split(';').map(rule => {
        const parts = rule.split(':');
        if (parts.length < 2) return rule;
        const property = parts.shift().trim().toLowerCase();
        const value = parts.join(':').trim().toLowerCase();
        if ((property === 'fill' || property === 'stroke') && value !== 'none' && !value.startsWith('url(')) return property + ':' + color;
        return rule;
      }).join(';');
      node.setAttribute('style', updated);
    }
  });
  return '<?xml version="1.0" encoding="UTF-8"?>' + String.fromCharCode(10) + new XMLSerializer().serializeToString(doc);
}
function svgBlob(svg) { return new Blob([svg], {type:'image/svg+xml;charset=utf-8'}); }
function downloadBlob(blob, name) { const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1500); }
function validSvg(text) { return /<svg[\s>]/i.test(text) && !/<script[\s>]/i.test(text); }
const pngProxy = item => `/api/logo-image?url=${encodeURIComponent(item.url)}`;
function removePngBackground(imageData, tolerance=42) {
 const {data,width,height}=imageData;
 const seen=new Uint8Array(width*height);
 const queue=new Int32Array(width*height);
 let head=0,tail=0;
 const seed=(idx)=>{if(!seen[idx]){seen[idx]=1;queue[tail++]=idx;}};
 for(let x=0;x<width;x++){seed(x);seed((height-1)*width+x);}
 for(let y=0;y<height;y++){seed(y*width);seed(y*width+width-1);}
 const edgeSamples=[];
 for(let i=0;i<tail;i++){const p=queue[i]*4;if(data[p+3]>0)edgeSamples.push([data[p],data[p+1],data[p+2]]);}
 if(!edgeSamples.length)return imageData;
 const avg=edgeSamples.reduce((a,c)=>[a[0]+c[0],a[1]+c[1],a[2]+c[2]],[0,0,0]).map(v=>v/edgeSamples.length);
 const threshold=tolerance*tolerance*3;
 while(head<tail){
   const idx=queue[head++],x=idx%width,y=(idx/width)|0,p=idx*4;
   const dr=data[p]-avg[0],dg=data[p+1]-avg[1],db=data[p+2]-avg[2];
   if(data[p+3]===0 || dr*dr+dg*dg+db*db<=threshold){
     data[p+3]=0;
     if(x>0)seed(idx-1);if(x<width-1)seed(idx+1);if(y>0)seed(idx-width);if(y<height-1)seed(idx+width);
   }
 }
 return imageData;
}
async function makePngVariant(item, variant) {
 const response=await fetch(pngProxy(item));
 if(!response.ok)throw new Error('Não foi possível carregar o PNG original.');
 const bitmap=await createImageBitmap(await response.blob());
 const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);
 let pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
 if(variant==='transparent')pixels=removePngBackground(pixels);
 if(variant==='black'||variant==='white'){
   const rgb=variant==='white'?[255,255,255]:[0,0,0];
   for(let i=0;i<pixels.data.length;i+=4){if(pixels.data[i+3]>0){pixels.data[i]=rgb[0];pixels.data[i+1]=rgb[1];pixels.data[i+2]=rgb[2];}}
 }
 ctx.putImageData(pixels,0,0);
 return await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
}
function PngVariantPreview({item,variant}) {
 const [src,setSrc]=useState('');
 useEffect(()=>{
   let objectUrl,active=true;
   makePngVariant(item,variant).then(blob=>{if(blob&&active){objectUrl=URL.createObjectURL(blob);setSrc(objectUrl);}}).catch(console.warn);
   return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[item.url,variant]);
 return <img src={src||pngProxy(item)} alt={variant==='original'?'Logo original':variant==='transparent'?'Logo sem fundo':variant==='black'?'Logo preto':'Logo branco'}/>;
}

function App(){
 const [brand,setBrand]=useState(''); const [domain,setDomain]=useState(''); const [results,setResults]=useState([]); const [selected,setSelected]=useState(null); const [loading,setLoading]=useState(false); const [error,setError]=useState(''); const [round,setRound]=useState(0); const [history,setHistory]=useState([]); const [tab,setTab]=useState('all'); const [busyDownload,setBusyDownload]=useState(false); const [siteStatus,setSiteStatus]=useState('');
 const simpleMatches = useMemo(()=>{
   if(!brand.trim()) return [];
   const q=clean(brand);
   return Object.values(SimpleIcons).filter(x=>{if(!x||!x.title||!x.path)return false;const title=clean(x.title),slug=clean(x.slug||'');if(title===q||slug===q)return true;return q.length>=3&&(title.includes(q)||slug.includes(q)||q.includes(title));})
    .slice(0,12).map(x=>({id:'simple-'+x.slug,title:x.title,source:'Simple Icons',kind:'Símbolo vetorial',url:`https://cdn.jsdelivr.net/npm/simple-icons@v16/icons/${x.slug}.svg`,svg:`<svg role="img" width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="${x.path}"/></svg>`,license:'Consulte os termos e diretrizes da Simple Icons.'}));
 },[brand]);
 async function search(force=false){
   const name=brand.trim(); if(!name){setError('Digite o nome de uma marca para pesquisar.');return;}
   setLoading(true);setError('');setSelected(null);setResults([]);setRound(r=>r+1);
   try{
     // Quando o usuário informa o site, consultamos a própria página para localizar SVGs oficiais.
     let officialSiteResults=[];
     let hostname="";
     setSiteStatus(domain.trim()?'Consultando o site informado…':'');
     if(domain.trim()){
       let siteUrl;
       try {
         const typedUrl=domain.trim();
         const normalizedUrl=typedUrl.startsWith("https://")||typedUrl.startsWith("http://")?typedUrl:`https://${typedUrl}`;
         siteUrl=new URL(normalizedUrl);
       } catch { throw new Error("Confira a URL do site. Exemplo: https://www.bliz.com/en-it"); }
       hostname=siteUrl.hostname.toLowerCase();
       if(hostname.startsWith("www.")) hostname=hostname.slice(4);
       try {
         const siteResponse=await fetch(`/api/site-logos?url=${encodeURIComponent(siteUrl.href)}`);
         const siteData=await siteResponse.json();
         if(siteResponse.ok) { officialSiteResults=(siteData.results||[]).map((item,i)=>({...item,id:item.id||`official-${i}`})); setSiteStatus(officialSiteResults.length?`${officialSiteResults.length} arquivo(s) SVG/PNG encontrado(s) diretamente em ${hostname}.`:`O site ${hostname} foi consultado, mas nenhum SVG ou PNG de logo foi identificado no HTML ou nos estilos.`); } else { setSiteStatus(siteData.error||`Não foi possível consultar ${hostname}.`); }
       } catch(e) { console.warn("Não foi possível consultar os logos do site:",e); setSiteStatus(`Falha ao consultar ${hostname}. A busca externa continuará.`); }
     }
     // Wikimedia Commons recebe consultas simples; o domínio também entra como termo de busca.
     const baseQueries=hostname
       ? [`${name} ${hostname} logo`,`${hostname} brand logo`,`${name} logo`]
       : [`${name} logo`,`${name} brand`,name];
     const queries=force
       ? [`${name} ${hostname} emblem`,`${name} ${hostname} symbol`,`${name} logo`]
       : baseQueries;
     const requests=await Promise.allSettled(queries.map(async term=>{
       const params=new URLSearchParams({action:'query',format:'json',origin:'*',generator:'search',gsrsearch:term,gsrnamespace:'6',gsrlimit:'30',prop:'imageinfo',iiprop:'url|mime|size|extmetadata'});
       const response=await fetch(`https://commons.wikimedia.org/w/api.php?${params}`);
       if(!response.ok)throw new Error('Falha na consulta ao Wikimedia Commons.');
       const data=await response.json();
       return Object.values(data.query?.pages||{});
     }));
     const pages=requests.flatMap(r=>r.status==='fulfilled'?r.value:[]);
     const commons=pages.map(p=>{
       const info=p.imageinfo?.[0];
       if(!info||!['image/svg+xml','image/png'].includes(info.mime))return null;
       const title=p.title.replace(/^File:/,'');
       const format=info.mime==='image/png'?'png':'svg';
       return {id:'commons-'+p.pageid,title,source:'Wikimedia Commons',kind:format==='png'?'PNG do Wikimedia Commons':'SVG vetorial',format,url:info.url,description:info.extmetadata?.ImageDescription?.value?.replace(/<[^>]*>/g,'')||'',license:info.extmetadata?.LicenseShortName?.value||'Licença não identificada',pageUrl:`https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g,'_'))}`,size:info.size};
     }).filter(Boolean);
     const combined=domain.trim()?officialSiteResults:[...simpleMatches,...commons];
     const unique=combined.filter((v,i,a)=>a.findIndex(x=>x.url===v.url)===i);
     setResults(unique);
     if(!unique.length)setError(domain.trim()?'O site foi consultado, mas não encontramos um SVG ou PNG de logo no cabeçalho, HTML ou estilos. Tente novamente após a publicação ou informe uma página interna que exiba a marca.':'Não encontramos SVG para essa marca nas fontes atuais. Tente informar o site oficial para buscar diretamente nele.');
     setHistory(h=>[{name,domain:domain.trim(),at:new Date().toLocaleString('pt-BR'),count:unique.length},...h].slice(0,8));
   }catch(e){setError(e.message||'Erro ao pesquisar.');setResults(simpleMatches);}
   finally{setLoading(false);}
 }
 async function choose(item){
   setError('');
   try{
     if(item.format==='png'){setSelected({...item,format:'png'});return;}
     let svg=item.svg;if(!svg){const r=await fetch(item.url);if(!r.ok)throw new Error('Não foi possível carregar este SVG.');svg=await r.text();}
     if(!validSvg(svg))throw new Error('O arquivo retornado não é um SVG válido.');if(/<image[\s>]/i.test(svg))throw new Error('Este SVG contém uma imagem raster incorporada e foi bloqueado para preservar a qualidade vetorial. Escolha outro resultado.');
     setSelected({...item,format:'svg',svg});
   }catch(e){setError(e.message);}
 }
 async function saveVariant(variant){
   if(!selected)return;
   try{
     const suffix={original:'original',transparent:'sem-fundo',black:'preto',white:'branco'}[variant];
     if(selected.format==='png'){
       const blob=await makePngVariant(selected,variant);
       if(!blob)throw new Error('Não foi possível gerar o PNG.');
       downloadBlob(blob,`${slugify(brand||selected.title)}-${suffix}.png`);
     } else {
       const svg=variant==='black'?recolorSvg(selected.svg,'#000000'):variant==='white'?recolorSvg(selected.svg,'#FFFFFF'):selected.svg;
       downloadBlob(svgBlob(svg),`${slugify(brand||selected.title)}-${suffix}.svg`);
     }
   }catch(e){setError(e.message||'Não foi possível exportar esta versão.');}
 }
 async function saveAll(){
   if(!selected)return;setBusyDownload(true);
   try{
     const zip=new JSZip(),ext=selected.format==='png'?'png':'svg';
     for(const variant of ['original','transparent','black','white']){
       let blob;
       if(selected.format==='png')blob=await makePngVariant(selected,variant);
       else {
         const svg=variant==='black'?recolorSvg(selected.svg,'#000000'):variant==='white'?recolorSvg(selected.svg,'#FFFFFF'):selected.svg;
         blob=svgBlob(svg);
       }
       zip.file(`${slugify(brand||selected.title)}-${{original:'original',transparent:'sem-fundo',black:'preto',white:'branco'}[variant]}.${ext}`,blob);
     }
     const blob=await zip.generateAsync({type:'blob'});
     downloadBlob(blob,`${slugify(brand||selected.title)}-4-versoes.zip`);
   }catch(e){setError(e.message||'Não foi possível gerar o ZIP.');}finally{setBusyDownload(false);}
 }
 return <div className="app-shell">
  <aside className="sidebar"><div className="brandmark"><div className="mark">M</div><div><b>MarcaVetorial</b><small>BRAND LOGO STUDIO</small></div></div><div className="side-label">FERRAMENTA</div><button className="nav active"><Search size={17}/> Buscar logos</button><button className="nav" onClick={()=>setTab('history')}><History size={17}/> Histórico</button><div className="side-bottom"><div className="side-tip"><Sparkles size={16}/><b>Feito para produção</b><p>Priorize arquivos vetoriais originais para impressão e materiais profissionais.</p></div><small>VERSÃO 1.0 · INDEPENDENTE</small></div></aside>
  <main className="main"><header className="topbar"><div><span className="eyebrow">CENTRAL DE IDENTIDADE VISUAL</span><h1>Buscador de logos</h1></div><div className="top-pill"><span className="live-dot"/> SVG + PNG</div></header>
  {tab==='history'?<section className="content"><div className="section-title"><div><h2>Pesquisas recentes</h2><p>Marcas pesquisadas nesta sessão.</p></div><button className="ghost" onClick={()=>setTab('all')}>Voltar à busca</button></div>{history.length?history.map((h,i)=><div className="history-row" key={i}><div><b>{h.name}</b><small>{h.domain||'Sem domínio'} · {h.at}</small></div><span>{h.count} resultados</span><button className="ghost" onClick={()=>{setBrand(h.name);setDomain(h.domain);setTab('all');}}>Pesquisar novamente</button></div>):<div className="empty">Nenhuma pesquisa nesta sessão.</div>}</section>:<section className="content">
   <div className="intro"><div><div className="kicker">PESQUISA INTELIGENTE DE MARCAS</div><h2>Encontre o logo certo.<br/><em>Exporte em SVG ou PNG.</em></h2><p>Pesquise uma marca nos sites oficiais e encontre arquivos SVG ou PNG. Exporte versões preto e branco.</p></div><div className="intro-art"><div className="art-card card-back">SVG</div><div className="art-card card-front"><span>BRAND</span><strong>LOGO</strong><small>VECTOR FILE</small></div></div></div>
   <div className="search-panel"><div className="panel-heading"><div><span className="step">01</span><b>Pesquisar marca</b></div><span className="muted">Nome obrigatório · domínio opcional</span></div><div className="fields"><label className="field"><span>Nome da marca</span><div className="input-wrap"><Search size={18}/><input value={brand} onChange={e=>setBrand(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()} placeholder="Ex.: Specialized, Trek, Shimano..."/></div></label><label className="field"><span>Site oficial (opcional)</span><div className="input-wrap"><Globe size={18}/><input value={domain} onChange={e=>setDomain(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()} placeholder="Ex.: specialized.com"/></div></label><button className="search-btn" onClick={()=>search(false)} disabled={loading}>{loading?<span className="spinner"/>:<Search size={18}/>} Buscar logos</button></div><div className="search-foot"><span><Check size={14}/> SVG e PNG</span><span><Check size={14}/> Busca em sites oficiais</span><span><Check size={14}/> Formato identificado</span></div></div>
   {siteStatus&&<div className="alert"><Globe size={17}/>{siteStatus}</div>}{error&&<div className="alert"><AlertCircle size={17}/>{error}</div>}
   {(results.length>0||loading)&&<div className="results-section"><div className="section-title"><div><span className="step">02</span><h2>Resultados encontrados</h2><p>{results.length} arquivos encontrados · SVG e PNG · selecione para visualizar</p></div><button className="outline-btn" onClick={()=>search(true)} disabled={loading}><RefreshCw size={16}/> Nova busca</button></div>
    {loading?<div className="loading"><span className="spinner dark"/> Lendo SVGs do cabeçalho, imagens e arquivos do site...</div>:<div className="result-grid">{results.map(item=><button className={`result-card ${selected?.id===item.id?'chosen':''}`} key={item.id} onClick={()=>choose(item)}><div className="logo-preview"><img src={item.format==='png'?pngProxy(item):(item.svg?`data:image/svg+xml,${encodeURIComponent(item.svg)}`:item.url)} alt={item.title} onError={e=>e.currentTarget.style.opacity=.2}/></div><div className="result-info"><b title={item.title}>{item.title}</b><small>{item.source} · {item.kind}</small></div>{selected?.id===item.id?<span className="selected-check"><Check size={14}/></span>:<span className="select-arrow">↗</span>}</button>)}</div>}
   </div>}
   {selected&&<div className="editor-section"><div className="section-title"><div><span className="step">03</span><h2>Preparar arquivos</h2><p>Logo selecionado: <b>{selected.title}</b></p></div><span className="verified"><Check size={14}/> {selected.format==='png'?'PNG original':'SVG validado'}</span></div><div className="workspace"><div className="source-card"><div className="source-head"><b>Logo original selecionado</b><a href={selected.pageUrl||selected.url} target="_blank" rel="noreferrer">Ver fonte <ExternalLink size={13}/></a></div><div className="source-preview"><img src={selected.format==='png'?pngProxy(selected):`data:image/svg+xml,${encodeURIComponent(selected.svg)}`} alt="Logo original"/></div><div className="source-meta"><span>{selected.source}</span><span>{selected.license}</span></div></div><div className="exports"><b>Quatro versões do logo</b><p>Original, sem fundo, preto e branco. O arquivo mantém o formato de origem.</p><div className="export-previews four-variants">
      <div className="export-tile"><div className="checker">{selected.format==='png'?<PngVariantPreview item={selected} variant="original"/>:<img src={`data:image/svg+xml,${encodeURIComponent(selected.svg)}`} alt="Logo original"/>}</div><b>Original</b><small>Arquivo como encontrado</small><button onClick={()=>saveVariant('original')}><Download size={15}/> Baixar original</button></div>
      <div className="export-tile"><div className="checker">{selected.format==='png'?<PngVariantPreview item={selected} variant="transparent"/>:<img src={`data:image/svg+xml,${encodeURIComponent(selected.svg)}`} alt="Logo sem fundo"/>}</div><b>Sem fundo</b><small>Fundo transparente</small><button onClick={()=>saveVariant('transparent')}><Download size={15}/> Baixar sem fundo</button></div>
      <div className="export-tile"><div className="checker">{selected.format==='png'?<PngVariantPreview item={selected} variant="black"/>:<img src={`data:image/svg+xml,${encodeURIComponent(recolorSvg(selected.svg,'#000000'))}`} alt="Logo preto"/>}</div><b>Preto</b><small>#000000</small><button onClick={()=>saveVariant('black')}><Download size={15}/> Baixar preto</button></div>
      <div className="export-tile"><div className="dark-checker">{selected.format==='png'?<PngVariantPreview item={selected} variant="white"/>:<img src={`data:image/svg+xml,${encodeURIComponent(recolorSvg(selected.svg,'#FFFFFF'))}`} alt="Logo branco"/>}</div><b>Branco</b><small>#FFFFFF</small><button onClick={()=>saveVariant('white')}><Download size={15}/> Baixar branco</button></div>
     </div><button className="zip-btn" onClick={saveAll} disabled={busyDownload}><Package size={17}/>{busyDownload?'Preparando arquivos...':'Baixar as quatro versões'}</button><small className="note">As quatro versões serão reunidas em um único ZIP.</small></div></div></div>}
   <div className="disclaimer"><AlertCircle size={16}/><p><b>Importante sobre qualidade:</b> o sistema aceita apenas SVGs válidos das fontes consultadas. Um arquivo SVG pode conter uma imagem raster incorporada; por isso, a validação do formato não garante que todo desenho seja composto por caminhos vetoriais. Confira o resultado antes de usar em materiais finais. Verifique também a licença e as diretrizes de cada marca.</p></div>
  </section>}
  <footer>MarcaVetorial <span>·</span> Ferramenta independente para pesquisa e preparação de logos.</footer></main></div>
}

createRoot(document.getElementById('root')).render(<App/>);
