const $ = (q) => document.querySelector(q);
const canvas = $('#floor'), ctx = canvas.getContext('2d');
const chart = $('#queueChart'), cctx = chart.getContext('2d');
const operational = $('#operationalChart'), octx = operational.getContext('2d');
const matrixCanvas = $('#productImpactMatrix'), mctx = matrixCanvas.getContext('2d');
let source, model, now = 0, playing = false, lastFrame = 0, raf;
let visualPositions = new Map();
let matrixPoints=[];
let lastProductivityKey='';
let lastOperationalHour=-1;

const fmtTime = s => `${String(Math.floor(s/3600)%24).padStart(2,'0')}:${String(Math.floor(s%3600/60)).padStart(2,'0')}`;
const fmtDate = iso => new Intl.DateTimeFormat('pt-BR',{weekday:'long',day:'2-digit',month:'long'}).format(new Date(`${iso}T12:00:00`));
const shortName = name => name.split(/\s+/).filter(Boolean).slice(0,2).map((x,i)=>i?x[0]+'.':x).join(' ');

function fit(c) { const r=c.getBoundingClientRect(), d=devicePixelRatio||1; c.width=r.width*d;c.height=r.height*d;const x=c.getContext('2d');x.setTransform(d,0,0,d,0,0);return r; }

function buildModel() {
  const events = source.dias[$('#daySelect').value].map((x,n)=>({...x,n}));
  const mode = $('#modeSelect').value;
  const scenario = mode === 'scenario' || mode === 'real';
  let counters=[];
  if (scenario) {
    const schedule=source.capacidade?.[$('#daySelect').value]||[];
    const count=mode==='real'?Math.max(1,...schedule.map(x=>x.c)):Number($('#capacity').value);
    counters=Array.from({length:count},(_,i)=>({name:`Caixa ${i+1}`,free:0,jobs:[]}));
    const capacityAt=t=>{
      if(mode!=='real')return count;
      let current=0;for(const slot of schedule){if(slot.i<=t)current=slot.c;else break}return current;
    };
    const nextBoundary=t=>{const next=schedule.find(x=>x.i>t);return next?next.i:Infinity};
    for(const e of events){
      let t=e.i,c=null,guard=0;
      while(!c&&guard++<10000){
        const cap=capacityAt(t),eligible=counters.slice(0,cap);
        c=eligible.find(box=>box.free<=t)||null;
        if(!c){
          const nextFree=eligible.length?Math.min(...eligible.map(box=>box.free).filter(x=>x>t)):Infinity;
          const boundary=nextBoundary(t);
          t=Math.min(nextFree,boundary);
          if(!Number.isFinite(t)){c=counters[0];t=Math.max(e.i,c.free)}
        }
      }
      const start=t, end=start+e.d;
      c.jobs.push({...e,arrival:e.i,start,end,wait:start-e.i}); c.free=end;
    }
    model={mode,scenario,counters,jobs:[],start:0,end:0,points:[],schedule,currentCapacity:capacityAt};
  } else {
    const names=[...new Set(events.map(e=>e.o))];
    counters=names.map(name=>({name,jobs:events.filter(e=>e.o===name).map(e=>({...e,arrival:e.i,start:e.i,end:e.i+e.d,wait:0}))}));
  }
  const jobs=counters.flatMap(c=>c.jobs.map(j=>({...j,counter:c.name}))).sort((a,b)=>a.arrival-b.arrival);
  const start=Math.floor(Math.min(...jobs.map(j=>j.arrival))/1800)*1800;
  const end=Math.ceil(Math.max(...jobs.map(j=>j.end))/1800)*1800;
  const points=[];
  for(let t=start;t<=end;t+=300) points.push([t,jobs.filter(j=>j.arrival<=t&&j.start>t).length]);
  model={...(model||{}),mode,scenario,counters,jobs,start,end,points,currentCapacity:model?.mode===mode&&model?.currentCapacity?model.currentCapacity:()=>counters.length}; now=start;visualPositions.clear();lastProductivityKey='';lastOperationalHour=-1;
  $('#timeline').min=start;$('#timeline').max=end;$('#timeline').value=start;
  $('#startLabel').textContent=fmtTime(start);$('#endLabel').textContent=fmtTime(end);
  $('#floorTitle').textContent=mode==='real'?'Capacidade real por horário':mode==='scenario'?'Teste de capacidade fixa':'Atendimentos observados';
  updateSummary(); updateCriticalPoints(); drawOperationalChart(); draw();
}

function drawOperationalChart(){
  const rows=source.capacidade?.[$('#daySelect').value]||[],r=fit(operational),w=r.width,h=r.height;
  octx.clearRect(0,0,w,h);if(!rows.length)return;
  const scenario=$('#productivityScenario').value,scenarioKey=scenario==='base'?'r':scenario,savingKey=scenario==='r5'?'e5':scenario==='r10'?'e10':null,currentHour=Math.floor(now/3600),current=rows.find(x=>x.i/3600===currentHour);
  $('#snapshotHour').textContent=`${String(currentHour).padStart(2,'0')}:00`;
  $('#snapshotClients').textContent=current?.n??'—';$('#snapshotActive').textContent=current?.c??'—';$('#snapshotSuggested').textContent=current?.[scenarioKey]??'—';$('#snapshotSuggestedLabel').textContent=scenario==='base'?'Caixas sugeridos':'Sugeridos com ganho';$('#snapshotSaving').textContent=current&&savingKey?formatDuration(current[savingKey]):'—';
  let capacityBox=$('#scenarioCapacity');if(!capacityBox){capacityBox=document.createElement('div');capacityBox.id='scenarioCapacity';capacityBox.className='scenarioCapacity';capacityBox.innerHTML='<article><span>Atende atualmente</span><b id="capacityBefore">—</b><small>clientes nesta hora</small></article><i>→</i><article class="capacityGain"><span>Passaria a atender</span><b id="capacityAfter">—</b><small>clientes/hora com os mesmos caixas</small></article><article><span>Ganho de produtividade</span><b id="capacityPct">—</b><small>capacidade adicional estimada</small></article>';operational.parentNode.insertBefore(capacityBox,operational)}capacityBox.classList.toggle('visible',scenario!=='base');
  if(current&&savingKey){const simulatedTma=current[scenario==='r5'?'t5':'t10'],saved=current[savingKey],currentLoad=current.n*simulatedTma+saved,futureCapacity=simulatedTma>0?currentLoad/simulatedTma:current.n,productivity=current.n>0?(futureCapacity/current.n-1)*100:0;$('#capacityBefore').textContent=current.n.toLocaleString('pt-BR');$('#capacityAfter').textContent=futureCapacity.toLocaleString('pt-BR',{maximumFractionDigits:1});$('#capacityPct').textContent=`+${productivity.toLocaleString('pt-BR',{maximumFractionDigits:1})}%`}
  const gap=current?current[scenarioKey]-current.c:null;$('#snapshotGap').textContent=gap===null?'—':gap>0?`Faltam ${gap}`:gap<0?`Sobra ${Math.abs(gap)}`:'Adequado';$('#snapshotGap').style.color=gap>0?'#d7473f':'#145b42';
  $('#scenarioLegend').style.display=scenario==='base'?'none':'inline';
  const currentGaps=rows.filter(x=>x.r>x.c).length,scenarioGaps=rows.filter(x=>x[scenarioKey]>x.c).length,eliminated=currentGaps-scenarioGaps,totalSaved=savingKey?rows.reduce((s,x)=>s+x[savingKey],0):0,answer=$('#scenarioAnswer');
  if(scenario==='base'){answer.className='scenarioAnswer';answer.innerHTML='<b>Leitura atual:</b> a linha vermelha mostra quantos caixas a carga de atendimento exige. Escolha um cenário para ver se a linha roxa se aproxima ou fica abaixo dos caixas ativos.'}
  else if(!scenarioGaps){answer.className='scenarioAnswer good';answer.innerHTML=`<b>Resposta: neste dia, o ganho de velocidade elimina a necessidade de caixas adicionais.</b> Todas as faixas ficariam cobertas pela escala observada; ${eliminated} gaps seriam eliminados e ${formatDuration(totalSaved)} de carga seriam recuperados. Para o cliente, isso representa caixas liberando mais cedo e menor risco de fila.`}
  else{answer.className='scenarioAnswer alert';answer.innerHTML=`<b>Resposta: a produtividade ajuda, mas não substitui totalmente o reforço de escala.</b> O ganho elimina ${eliminated} de ${currentGaps} gaps; ainda faltariam caixas em ${scenarioGaps} faixa(s). As ${formatDuration(totalSaved)} recuperadas reduzem a ocupação e o risco de espera, mas os picos restantes ainda precisam de pessoas.`}
  const pad={l:48,r:54,t:30,b:42},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
  const maxClients=Math.max(10,...rows.map(x=>x.n))*1.12,maxBoxes=Math.max(1,...rows.flatMap(x=>[x.c,x.r,x[scenarioKey]]))*1.15;
  octx.font='11px Segoe UI';octx.fillStyle='#708078';octx.textAlign='right';octx.strokeStyle='#e3e8e4';
  for(let i=0;i<=4;i++){const y=pad.t+ch*i/4;octx.beginPath();octx.moveTo(pad.l,y);octx.lineTo(w-pad.r,y);octx.stroke();octx.fillText(Math.round(maxClients*(1-i/4)),pad.l-8,y+3)}
  const step=cw/rows.length,barW=Math.max(6,step*.55);
  rows.forEach((x,i)=>{const px=pad.l+i*step+step/2,bh=x.n/maxClients*ch;if(x.i/3600===currentHour){octx.fillStyle='#fff0d8';octx.fillRect(px-step/2,pad.t,step,ch)}octx.fillStyle=x.i/3600===currentHour?'#76ad91':'#b9d6c7';octx.fillRect(px-barW/2,pad.t+ch-bh,barW,bh);octx.fillStyle='#3d594b';octx.textAlign='center';octx.font='bold 11px Segoe UI';octx.fillText(x.n,px,pad.t+ch-bh-7);octx.font='11px Segoe UI';octx.fillText(`${String(x.i/3600).padStart(2,'0')}h`,px,h-12)});
  const line=(key,color,offset,dashed=false)=>{octx.save();if(dashed)octx.setLineDash([6,5]);octx.beginPath();rows.forEach((x,i)=>{const px=pad.l+i*step+step/2,py=pad.t+ch-x[key]/maxBoxes*ch;i?octx.lineTo(px,py):octx.moveTo(px,py)});octx.strokeStyle=color;octx.lineWidth=3;octx.stroke();octx.setLineDash([]);rows.forEach((x,i)=>{const px=pad.l+i*step+step/2,py=pad.t+ch-x[key]/maxBoxes*ch;octx.fillStyle='white';octx.beginPath();octx.arc(px,py,6,0,Math.PI*2);octx.fill();octx.strokeStyle=color;octx.lineWidth=3;octx.stroke();octx.fillStyle=color;octx.font='bold 11px Segoe UI';octx.textAlign='center';octx.fillText(x[key],px,py+offset)});octx.restore()};
  line('c','#145b42',-11);line('r','#d7473f',19,scenario!=='base');if(scenario!=='base')line(scenarioKey,'#6750a4',-12);
  octx.fillStyle='#708078';octx.font='11px Segoe UI';octx.textAlign='left';octx.fillText(`${Math.round(maxBoxes)} caixas`,w-pad.r+3,pad.t+3);
}

function updateProductivity(){
  const rows=source.capacidade?.[$('#daySelect').value]||[],hour=Math.floor(now/3600),row=rows.find(x=>x.i/3600===hour),key=$('#daySelect').value+'-'+hour;
  if(key===lastProductivityKey)return;lastProductivityKey=key;
  $('#productivityTitle').textContent=`Atendentes · ${String(hour).padStart(2,'0')}:00–${String(hour+1).padStart(2,'0')}:00`;
  $('#teamProductivity').textContent=row?`${row.p.toFixed(1)} clientes/caixa`:'Sem operação';
  const list=$('#productivityList');list.innerHTML='';
  if(!row?.o?.length){list.innerHTML='<small>Não há atendimentos reais nesta faixa.</small>';return}
  row.o.forEach(op=>{const el=document.createElement('div');el.className='productivityRow';el.innerHTML=`<div><b>${op.n}</b><small>${op.m.toFixed(1)} min produtivos · TMA ${Math.round(op.t/60)}m ${op.t%60}s</small></div><div class="prodValue"><b>${op.c}</b><small>clientes/hora</small></div>`;list.appendChild(el)});
}

function formatDuration(seconds){const m=Math.floor(seconds/60),s=Math.round(seconds%60);return m?`${m}m ${s}s`:`${s}s`}
function escapeHtml(value){return String(value).replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]))}

function renderExecutiveAnalysis(){
  const diag=source.diagnostico,slow=source.lentidao,periods=diag.periodos.slice(0,12);
  $('#gapPeriods').textContent=diag.faixasComGap;$('#exposedClients').textContent=diag.clientesExpostos.toLocaleString('pt-BR');$('#boxHourDeficit').textContent=`${diag.deficitCaixasHora} caixas-hora`;
  const top=periods[0];$('#topPriority').textContent=top?`${top.d.replace('-feira','')} · ${String(top.h).padStart(2,'0')}h`:'—';
  $('#diagnosisRows').innerHTML=periods.map((p,i)=>{
    const gap=(p.r-p.c).toFixed(1),action=p.f>=70?'Gap crônico: reforço fixo':p.f>=50?'Gap recorrente: escala preventiva':'Gap intermitente: caixa flexível';
    return `<tr><td><span class="priorityNumber">${i+1}</span></td><td><b>${p.d}</b><br>${String(p.h).padStart(2,'0')}:00–${String(p.h+1).padStart(2,'0')}:00</td><td><b>${p.f}%</b><div class="riskBar"><i style="width:${p.f}%"></i></div><small>${Math.round(p.f*p.am/100)} de ${p.am} ocorrências</small></td><td>${p.n}</td><td>${p.c}</td><td><b>${p.r}</b><br><small>gap médio ${gap}</small></td><td><span class="actionTag">${action}</span><br><small>${p.e} atendimentos expostos</small></td></tr>`
  }).join('');
  $('#slowThreshold').textContent=formatDuration(slow.limiteP90);
  const maxBasket=Math.max(...slow.cestas.map(x=>x.m));
  $('#basketCards').innerHTML=slow.cestas.map(x=>`<article class="basketCard"><span>${x.n} · ${x.c.toLocaleString('pt-BR')} cupons</span><b>${formatDuration(x.m)}</b><small>P90 ${formatDuration(x.p90)}</small><div class="basketMeter"><i style="width:${Math.round(x.m/maxBasket*100)}%"></i></div></article>`).join('');
  const first=slow.cestas[0],last=slow.cestas[slow.cestas.length-1],ratio=(last.m/first.m).toFixed(1);
  $('#basketConclusion').textContent=`Sim. Cestas de ${last.n.toLowerCase()} levam, em média, ${ratio} vezes o tempo das cestas de ${first.n.toLowerCase()} (${formatDuration(last.m)} contra ${formatDuration(first.m)}). Parte da associação por produto pode refletir cestas maiores.`;
  renderSlowTable();
  renderPriceDivergence();
  renderProductivityStrategy('familias');
}

function renderSlowTable(){
  const type=$('#slowView').value,rows=source.lentidao[type].slice(0,12),family=type==='familias';
  $('#slowTableTitle').textContent=family?'Famílias mais associadas à lentidão':'Produtos recorrentes mais associados à lentidão';
  $('#extraSlowHead').textContent=family?'Itens/cesta':'Leitura';
  $('#slowRows').innerHTML=rows.map(x=>`<tr><td><b>${escapeHtml(x.n)}</b>${family&&x.desc?.length?`<small class="familyItems"><strong>Itens:</strong> ${x.desc.map(escapeHtml).join(' · ')}</small>`:''}</td><td>${x.c.toLocaleString('pt-BR')}</td><td>${formatDuration(x.m)}</td><td><span class="slowPct">${x.l}%</span></td><td>${family?x.it:'Associação alta'}</td></tr>`).join('');
}

function renderPriceDivergence(){
  const d=source.divergenciasPreco,missing=d.itensRelatorio-d.itensEncontrados;
  $('#matchedPriceItems').textContent=`${d.itensEncontrados} de ${d.itensRelatorio}`;$('#unmatchedPriceItems').textContent=`${missing} sem ocorrência correspondente em julho`;
  $('#priceCoupons').textContent=d.cuponsCom.toLocaleString('pt-BR');$('#priceCouponShare').textContent=`${d.participacao}% dos cupons · ${d.participacaoLentos}% dos lentos`;
  $('#frequencyCorrelation').textContent=d.correlacaoFrequenciaTempo.toFixed(3);$('#adjustedFrequencyCorrelation').textContent=`ajustada: ${d.correlacaoFrequenciaExcesso.toFixed(3)}`;
  $('#priceAdjustedEffect').textContent=`${d.excessoAjustado>=0?'+':'−'}${formatDuration(Math.abs(d.excessoAjustado))}`;
  $('#frequencyRawLabel').textContent=d.correlacaoFrequenciaTempo.toFixed(3);$('#frequencyAdjustedLabel').textContent=d.correlacaoFrequenciaExcesso.toFixed(3);
  $('#frequencyRawPoint').style.left=`${(d.correlacaoFrequenciaTempo+1)*50}%`;$('#frequencyAdjustedPoint').style.left=`${(d.correlacaoFrequenciaExcesso+1)*50}%`;
  const weak=Math.abs(d.correlacaoFrequenciaExcesso)<.2;const verdict=$('#priceVerdict');verdict.textContent=weak?'FREQUÊNCIA DE ERRO NÃO PREVÊ DEMORA':'HÁ RELAÇÃO ENTRE FREQUÊNCIA E DEMORA';verdict.className=`verdictBadge ${weak?'notMain':'alert'}`;
  $('#priceConclusion').textContent=`Não. Os itens com mais ocorrências de divergência de preço não são consistentemente os que mais atrasam os cupons. A correlação entre frequência de erro e tempo médio é ${d.correlacaoFrequenciaTempo.toFixed(3)}, e cai para ${d.correlacaoFrequenciaExcesso.toFixed(3)} após controlar o tamanho da cesta — ambas praticamente nulas. Como conjunto, cupons que contêm algum item do relatório ainda duram ${formatDuration(d.mediaCom)} contra ${formatDuration(d.mediaSem)} e apresentam excesso ajustado de ${formatDuration(Math.abs(d.excessoAjustado))}; isso é puxado por alguns itens específicos, não pela frequência de erros do relatório.`;
  $('#priceRows').innerHTML=d.itens.map(x=>{
    if(!x.match)return `<tr><td><b>${escapeHtml(x.sku)} · ${escapeHtml(x.n)}</b></td><td>${x.oc}</td><td class="noMatch">Não localizado</td><td>—</td><td>—</td><td>—</td><td><span class="priorityPill low">Sem comparação</span></td></tr>`;
    const lowSample=x.c<10,level=lowSample?'Amostra baixa':x.x>=60?'Ofensor provável':x.x>=20?'Efeito moderado':'Não se destaca',cls=lowSample?'medium':x.x>=60?'high':x.x>=20?'medium':'low';
    return `<tr><td><b>${escapeHtml(x.sku)} · ${escapeHtml(x.n)}</b>${lowSample?'<small class="sampleWarning">Menos de 10 cupons: resultado instável</small>':''}</td><td><b>${x.oc}</b></td><td>${x.c}</td><td>${formatDuration(x.m)}<br><small>mediana ${formatDuration(x.med)}</small></td><td><span class="slowPct">${x.l}%</span></td><td><span class="${x.x>10?'excessPositive':'excessNeutral'}">${x.x>=0?'+':'−'}${formatDuration(Math.abs(x.x))}</span></td><td><span class="priorityPill ${cls}">${level}</span></td></tr>`
  }).join('');
}

function renderProductivityStrategy(view='familias'){
  const d=source.diagnostico,o=source.oportunidades,topGap=d.periodos[0],large=o.grandesCestas,topFamily=o.familias[0],topOperator=o.operadores[0];
  $('#firstRecommendation').textContent=`Reforçar ${topGap.d}, ${String(topGap.h).padStart(2,'0')}:00–${String(topGap.h+1).padStart(2,'0')}:00`;
  $('#firstRecommendationWhy').textContent=`É o gap mais recorrente: falta de capacidade em ${topGap.f}% das ocorrências, com ${topGap.e} atendimentos expostos. A escala deve ser corrigida antes de buscar ganho marginal no atendimento.`;
  $('#staffingStrategy').textContent=`${d.faixasComGap} faixas abaixo do sugerido, ${d.clientesExpostos.toLocaleString('pt-BR')} atendimentos expostos e déficit de ${d.deficitCaixasHora} caixas-hora.`;
  $('#basketStrategy').textContent=`${large.cupons.toLocaleString('pt-BR')} cupons com 8+ itens, média de ${formatDuration(large.tempoMedio)}. Reduzir 15% libera cerca de ${large.economia15h.toFixed(1)} h/mês.`;
  $('#productStrategy').textContent=`${topFamily.n} concentra ${topFamily.c.toLocaleString('pt-BR')} cupons e ${topFamily.horas.toFixed(1)} h acima da referência ajustada.`;
  $('#operatorStrategy').textContent=`A maior variação ajustada soma ${topOperator.horas.toFixed(1)} h. Auditar método, equipamentos, produtos e horários antes de atribuir o efeito à pessoa.`;
  document.querySelectorAll('.opportunityTab').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  const rows=o[view].slice(0,10),isOperator=view==='operadores';
  $('#opportunityTitle').textContent=isOperator?'Variações operacionais a investigar':view==='produtos'?'Produtos com maior oportunidade':'Famílias com maior oportunidade';
  $('#opportunitySubtitle').textContent=isOperator?'Comparação ajustada pelo tamanho da cesta; não representa avaliação de desempenho.':'Tempo acima do esperado para cestas do mesmo tamanho.';
  $('#opportunityHeaders').innerHTML=isOperator?'<th>Atendente</th><th>Clientes</th><th>Itens/cesta</th><th>TMA</th><th>Excesso/cupom</th><th>Variação acumulada</th>':'<th>Produto / família</th><th>Cupons</th><th>Itens/cesta</th><th>TMA</th><th>Excesso/cupom</th><th>Oportunidade</th>';
  $('#opportunityRows').innerHTML=rows.map(x=>{
    const detail=view==='familias'&&x.desc?.length?`<small class="familyItems">${x.desc.map(escapeHtml).join(' · ')}</small>`:'';
    return `<tr><td>${escapeHtml(x.n)}${detail}</td><td>${x.c.toLocaleString('pt-BR')}</td><td>${x.it}</td><td>${formatDuration(isOperator?x.tma:x.m)}</td><td>${x.x>=0?'+':'−'}${formatDuration(Math.abs(x.x))}</td><td><span class="impactHours">${x.horas.toFixed(1)} h</span></td></tr>`
  }).join('');
  const reading=$('#opportunityReading');
  if(isOperator)reading.innerHTML=`<p><b>${escapeHtml(rows[0].n)}</b> tem a maior variação acumulada ajustada pela cesta.</p><ul><li>Observar 20 atendimentos reais.</li><li>Checar scanner, login, busca de preço e empacotamento.</li><li>Comparar turnos e mix de produtos.</li></ul>`;
  else if(view==='produtos')reading.innerHTML=`<p><b>${escapeHtml(rows[0].n)}</b> lidera em tempo acumulado acima da referência.</p><ul><li>Validar código de barras e cadastro.</li><li>Observar necessidade de pesagem ou conferência.</li><li>Criar roteiro rápido se o atraso for repetível.</li></ul>`;
  else reading.innerHTML=`<p><b>${escapeHtml(rows[0].n)}</b> combina volume e excesso de tempo.</p><ul><li>Mapear os três itens mais recorrentes.</li><li>Separar causa de produto da cesta grande.</li><li>Pilotar protocolo por 30 dias.</li></ul>`;
  initImpactMatrix();
}

function initImpactMatrix(){
  const select=$('#matrixFamilySelect'),families=source.oportunidades.familias;
  if(!select.options.length){select.add(new Option('★ TOP 5 MAIS OFENSORES — VISÃO CONSOLIDADA','top5'));families.forEach((x,i)=>select.add(new Option(x.n,`f:${i}`)));select.onchange=()=>{updateMatrixDetail();drawImpactMatrix()};}
  updateMatrixDetail();drawImpactMatrix();
}

function updateMatrixDetail(){
  const families=source.oportunidades.familias,value=$('#matrixFamilySelect').value;
  if(value==='top5'){
    const top=families.slice(0,5),coupons=top.reduce((s,x)=>s+x.c,0),hours=top.reduce((s,x)=>s+x.horas,0),excess=top.reduce((s,x)=>s+x.x*x.c,0)/coupons,slow=top.reduce((s,x)=>s+x.l*x.c,0)/coupons;
    $('.matrixDetail').classList.add('topFive');$('#matrixDetailName').textContent='Top 5 famílias por % de cupons lentos';$('#matrixItemsTitle').textContent='Categoria e participação de cupons lentos';
    $('#matrixDetailItems').innerHTML=top.map((x,i)=>`<li><span><b>${i+1}. ${escapeHtml(x.n.replace(/^\d+\s*-\s*/,''))}</b><small>${x.c.toLocaleString('pt-BR')} cupons afetados</small></span><b>${x.l}% lentos</b></li>`).join('');
    $('#matrixDiagnosis').textContent='Visual simplificado: quanto maior o percentual, maior a concentração de atendimentos lentos naquela família. Selecione uma família no menu ou na bolha para ver volume, tempo e impacto.';return;
  }
  $('.matrixDetail').classList.remove('topFive');const item=families[Number(value.split(':')[1])||0];$('#matrixDetailName').textContent=item.n;$('#matrixDetailExcess').textContent=`+${formatDuration(Math.max(0,item.x))}`;$('#matrixDetailCoupons').textContent=item.c.toLocaleString('pt-BR');$('#matrixDetailHours').textContent=`${item.horas.toFixed(1)} h`;$('#matrixDetailSlow').textContent=`${item.l}%`;$('#matrixItemsTitle').textContent='Itens que representam a família';
  $('#matrixDetailItems').innerHTML=(item.desc||[]).map(x=>`<li>${escapeHtml(x)}</li>`).join('');const level=item.horas>=8?'alta':item.horas>=3?'moderada':'baixa';
  $('#matrixDiagnosis').textContent=`Esta família adiciona em média ${formatDuration(Math.max(0,item.x))} por cupom comparável e acumula ${item.horas.toFixed(1)} horas acima da referência. Prioridade ${level}: ${item.horas>=8?'mapear o processo e pilotar correção imediatamente':item.horas>=3?'observar causas e testar um protocolo':'monitorar antes de investir'}.`;
}

function drawImpactMatrix(){
  if(!source?.oportunidades)return;const r=fit(matrixCanvas),w=r.width,h=r.height,pad={l:58,r:28,t:35,b:45},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
  mctx.clearRect(0,0,w,h);const all=source.oportunidades.familias,value=$('#matrixFamilySelect').value,selected=value==='top5'?null:all[Number(value.split(':')[1])||0],top5=all.slice(0,5);let data=all.slice(0,18);if(selected&&!data.includes(selected))data=[...data.slice(0,17),selected];
  const xMax=Math.max(10,...data.map(x=>x.c))*1.1,yMin=Math.min(0,...data.map(x=>x.x))-8,yMax=Math.max(20,...data.map(x=>x.x))*1.14;
  const medianX=[...data].sort((a,b)=>a.c-b.c)[Math.floor(data.length/2)].c,medianY=[...data].sort((a,b)=>a.x-b.x)[Math.floor(data.length/2)].x;
  const sx=x=>pad.l+x/xMax*cw,sy=y=>pad.t+(yMax-y)/(yMax-yMin)*ch,mx=sx(medianX),my=sy(medianY);
  mctx.fillStyle='#e7f5eb';mctx.fillRect(pad.l,pad.t,mx-pad.l,my-pad.t);mctx.fillStyle='#fde4e1';mctx.fillRect(mx,pad.t,pad.l+cw-mx,my-pad.t);mctx.fillStyle='#e7f1fb';mctx.fillRect(pad.l,my,mx-pad.l,pad.t+ch-my);mctx.fillStyle='#fff3d8';mctx.fillRect(mx,my,pad.l+cw-mx,pad.t+ch-my);
  mctx.font='bold 11px Segoe UI';mctx.fillStyle='#ad342d';mctx.textAlign='right';mctx.fillText('ALTA PRIORIDADE',pad.l+cw-8,pad.t+18);mctx.fillStyle='#92651d';mctx.fillText('ALTO VOLUME · MENOR EFEITO',pad.l+cw-8,pad.t+ch-10);mctx.textAlign='left';mctx.fillStyle='#327655';mctx.fillText('ALTO EFEITO · BAIXO VOLUME',pad.l+8,pad.t+18);mctx.fillStyle='#3476b4';mctx.fillText('MONITORAR',pad.l+8,pad.t+ch-10);
  mctx.strokeStyle='#cbd5cf';mctx.lineWidth=1;for(let i=0;i<=5;i++){const y=pad.t+ch*i/5;mctx.beginPath();mctx.moveTo(pad.l,y);mctx.lineTo(pad.l+cw,y);mctx.stroke();mctx.fillStyle='#66756d';mctx.font='10px Segoe UI';mctx.textAlign='right';mctx.fillText(`${Math.round(yMax-(yMax-yMin)*i/5)}s`,pad.l-7,y+3)}
  for(let i=0;i<=5;i++){const x=pad.l+cw*i/5;mctx.beginPath();mctx.moveTo(x,pad.t);mctx.lineTo(x,pad.t+ch);mctx.stroke();mctx.textAlign='center';mctx.fillText(Math.round(xMax*i/5),x,h-18)}
  mctx.setLineDash([6,5]);mctx.strokeStyle='#77877d';mctx.beginPath();mctx.moveTo(mx,pad.t);mctx.lineTo(mx,pad.t+ch);mctx.moveTo(pad.l,my);mctx.lineTo(pad.l+cw,my);mctx.stroke();mctx.setLineDash([]);
  matrixPoints=[];data.forEach((item,index)=>{const x=sx(item.c),y=sy(item.x),radius=Math.min(34,8+Math.sqrt(Math.max(0,item.horas))*4.3),isSelected=item===selected||value==='top5'&&top5.includes(item),highVolume=item.c>=medianX,highEffect=item.x>=medianY,quadrant=highVolume&&highEffect?'red':highVolume?'yellow':highEffect?'green':'blue',colors={red:'#d9342c',yellow:'#e2a42f',green:'#45a56a',blue:'#4285c5'},color=colors[quadrant];mctx.save();if(quadrant==='red'){mctx.shadowColor='#d9342c99';mctx.shadowBlur=18}mctx.globalAlpha=quadrant==='red'?1:.72;mctx.fillStyle=color;mctx.strokeStyle=isSelected?'#17231e':'#ffffff';mctx.lineWidth=isSelected?4:2;mctx.beginPath();mctx.arc(x,y,radius,0,Math.PI*2);mctx.fill();mctx.stroke();mctx.restore();matrixPoints.push({x,y,r:radius,item,quadrant,color});});
  // Rótulos permanentes com linhas-guia, alternados para reduzir sobreposição.
  const placed=[];matrixPoints.forEach((p,index)=>{const label=p.item.n.replace(/^\d+\s*-\s*/, '').slice(0,27),right=index%2===0;mctx.font=`${p.quadrant==='red'?'bold ':''}11px Segoe UI`;const tw=mctx.measureText(label).width+12,th=19;let lx=right?p.x+p.r+8:p.x-p.r-8-tw,ly=p.y-th/2;lx=Math.max(pad.l+3,Math.min(pad.l+cw-tw-3,lx));for(let tries=0;tries<10&&placed.some(b=>lx<b.x+b.w&&lx+tw>b.x&&ly<b.y+b.h&&ly+th>b.y);tries++)ly+=(tries%2?1:-1)*(th+3);ly=Math.max(pad.t+3,Math.min(pad.t+ch-th-3,ly));placed.push({x:lx,y:ly,w:tw,h:th});mctx.strokeStyle=p.color;mctx.lineWidth=1;mctx.beginPath();mctx.moveTo(p.x+(right?p.r:-p.r),p.y);mctx.lineTo(right?lx:lx+tw,ly+th/2);mctx.stroke();mctx.fillStyle='#fffffff2';mctx.strokeStyle=p.color;mctx.beginPath();mctx.roundRect(lx,ly,tw,th,5);mctx.fill();mctx.stroke();mctx.fillStyle=p.quadrant==='red'?'#a62822':'#35483e';mctx.textAlign='left';mctx.fillText(label,lx+6,ly+13)});
}

function updateCriticalPoints(){
  const candidates=[];
  for(let t=model.start;t<=model.end;t+=300){
    const q=model.jobs.filter(j=>j.arrival<=t&&j.start>t).length;
    const active=Math.min(model.jobs.filter(j=>j.start<=t&&j.end>t).length,Math.max(1,model.currentCapacity(t)));
    const open=Math.max(1,model.currentCapacity(t));
    const burst=model.jobs.filter(j=>j.arrival>t-900&&j.arrival<=t).length;
    candidates.push({t,q,active,open,burst,score:q*100+(active/open)*20+burst});
  }
  const chosen=[];
  for(const p of [...candidates].sort((a,b)=>b.score-a.score)){
    if(chosen.every(x=>Math.abs(x.t-p.t)>=1800)){chosen.push(p);if(chosen.length===6)break}
  }
  chosen.sort((a,b)=>b.score-a.score);model.critical=chosen;
  const select=$('#criticalSelect');select.innerHTML='';
  chosen.forEach((p,i)=>select.add(new Option(`${i+1}. ${fmtTime(p.t)} · ${p.q?p.q+' na fila':p.active+'/'+p.open+' caixas ocupados'} · ${p.burst} chegadas/15min`,p.t)));
}

function updateSummary(){
  const total=model.jobs.length, maxQ=Math.max(0,...model.points.map(p=>p[1]));
  const waits=model.jobs.map(j=>j.wait), avg=waits.reduce((a,b)=>a+b,0)/total;
  const p90=[...waits].sort((a,b)=>a-b)[Math.floor((waits.length-1)*.9)]||0;
  $('#summaryTitle').textContent=`${total.toLocaleString('pt-BR')} clientes no dia`;
  $('#summaryText').textContent=model.scenario
    ? `${model.mode==='real'?'Respeitando os caixas ativos de cada faixa real':'Com '+model.counters.length+' caixas fixos'}, a fila máxima estimada é ${maxQ} e a espera média é ${(avg/60).toFixed(1)} min (P90: ${(p90/60).toFixed(1)} min).`
    : `${model.counters.length} operadores aparecem nos registros. Este modo reproduz os atendimentos observados; fila histórica real não foi registrada.`;
}

function drawPerson(x,y,color,label,walking=false){
  const bob=walking?Math.sin(performance.now()/90+x)*2:0;y+=bob;
  ctx.fillStyle='#0002';ctx.beginPath();ctx.ellipse(x+3,y+17,9,4,0,0,Math.PI*2);ctx.fill();
  const head=ctx.createRadialGradient(x-2,y-12,1,x,y-9,7);head.addColorStop(0,'#ffe0bd');head.addColorStop(1,'#b9794f');ctx.fillStyle=head;ctx.beginPath();ctx.arc(x,y-9,6,0,Math.PI*2);ctx.fill();
  ctx.lineWidth=4;ctx.lineCap='round';ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x,y-2);ctx.lineTo(x,y+9);ctx.moveTo(x,y+8);ctx.lineTo(x-5+(walking?bob:0),y+16);ctx.moveTo(x,y+8);ctx.lineTo(x+5-(walking?bob:0),y+16);ctx.stroke();
  ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x,y+1);ctx.lineTo(x-6,y+6);ctx.moveTo(x,y+1);ctx.lineTo(x+6,y+6);ctx.stroke();
  if(label){ctx.fillStyle='#526159';ctx.font='10px Segoe UI';ctx.textAlign='center';ctx.fillText(label,x,y+27)}
}

function queueSlot(index,left,h){
  const cols=6,gapX=22,gapY=37,row=Math.floor(index/cols),pos=index%cols;
  const col=row%2===0?cols-1-pos:pos;
  return {x:30+col*gapX,y:98+row*gapY};
}

function draw(){
  const r=fit(canvas), w=r.width,h=r.height;ctx.clearRect(0,0,w,h);
  const arrived=model.jobs.filter(j=>j.arrival<=now), queue=arrived.filter(j=>j.start>now), active=model.jobs.filter(j=>j.start<=now&&j.end>now), served=model.jobs.filter(j=>j.end<=now);
  const openCount=model.currentCapacity(now);
  const waitDone=served.reduce((s,j)=>s+j.wait,0)/(served.length||1);
  $('#clock').textContent=fmtTime(now);$('#queueMetric').textContent=queue.length;
  $('#busyMetric').textContent=`${Math.min(active.length,openCount)} / ${openCount}`;$('#waitMetric').textContent=`${(waitDone/60).toFixed(1)} min`;$('#servedMetric').textContent=served.length;
  updateProductivity();
  const operationalHour=Math.floor(now/3600);if(operationalHour!==lastOperationalHour){lastOperationalHour=operationalHour;drawOperationalChart()}
  // Piso em perspectiva para dar profundidade sem exigir WebGL.
  const floorGradient=ctx.createLinearGradient(0,45,0,h);floorGradient.addColorStop(0,'#f9fbf8');floorGradient.addColorStop(1,'#dfe7e1');ctx.fillStyle=floorGradient;ctx.fillRect(0,0,w,h);
  ctx.strokeStyle='#cbd5ce70';ctx.lineWidth=1;
  for(let y=80;y<h;y+=42){const inset=(h-y)*.08;ctx.beginPath();ctx.moveTo(inset,y);ctx.lineTo(w-inset,y);ctx.stroke()}
  for(let x=-w;x<w*2;x+=90){ctx.beginPath();ctx.moveTo(w/2+(x-w/2)*.28,55);ctx.lineTo(x,h);ctx.stroke()}
  const visibleCounters=model.counters.slice(0,openCount);
  const left=Math.max(180,w*.27), cols=Math.min(6,Math.max(1,Math.ceil(Math.sqrt(visibleCounters.length*1.7))));
  ctx.fillStyle='#f8e9e7e8';ctx.fillRect(18,42,left-35,h-75);ctx.strokeStyle='#e8b9b5';ctx.setLineDash([5,5]);ctx.strokeRect(18,42,left-35,h-75);ctx.setLineDash([]);
  ctx.fillStyle='#a6332d';ctx.font='bold 11px Segoe UI';ctx.textAlign='left';ctx.fillText(`FILA VERMELHA · ${queue.length} esperando`,31,64);
  ctx.fillStyle='#a6332d';ctx.font='9px Segoe UI';ctx.fillText('ENTRADA ↓',31,80);
  const areaW=w-left-20, cellW=areaW/cols, rows=Math.ceil(visibleCounters.length/cols), cellH=(h-55)/Math.max(rows,1);
  const counterTargets=new Map();
  visibleCounters.forEach((c,i)=>{
    const col=i%cols,row=Math.floor(i/cols),x=left+col*cellW+8,y=24+row*cellH;
    const job=active.find(j=>j.counter===c.name);
    const boxW=cellW-22,boxH=Math.min(67,cellH-12),depth=9;
    ctx.fillStyle='#0002';ctx.beginPath();ctx.roundRect(x+5,y+depth+5,boxW,boxH,8);ctx.fill();
    ctx.fillStyle=job?'#99d2b2':'#d9dfda';ctx.beginPath();ctx.moveTo(x+boxW,y);ctx.lineTo(x+boxW+depth,y-depth);ctx.lineTo(x+boxW+depth,y+boxH-depth);ctx.lineTo(x+boxW,y+boxH);ctx.closePath();ctx.fill();
    ctx.fillStyle=job?'#d8f0e1':'#f3f4f0';ctx.strokeStyle=job?'#17834f':'#c8d0ca';ctx.lineWidth=1;
    ctx.beginPath();ctx.roundRect(x,y,boxW,boxH,7);ctx.fill();ctx.stroke();
    ctx.fillStyle='#a66b3f';ctx.fillRect(x+7,y+boxH-9,boxW-14,7);
    ctx.fillStyle='#1b382c';ctx.font='bold 10px Segoe UI';ctx.textAlign='left';ctx.fillText(shortName(c.name),x+10,y+17);
    ctx.fillStyle=job?'#17834f':'#879189';ctx.font='9px Segoe UI';ctx.fillText(job?`ATENDENDO · ${Math.ceil((job.end-now)/60)} min`:'LIVRE · aguardando chamada',x+10,y+32);
    if(job){ctx.fillStyle='#40574c';ctx.font='9px Segoe UI';ctx.fillText(shortName(job.o),x+10,y+47)}
    counterTargets.set(c.name,{x:x+boxW-25,y:y+37});
  });
  if(!visibleCounters.length){ctx.fillStyle='#8d332e';ctx.font='bold 14px Segoe UI';ctx.fillText('Nenhum caixa ativo nesta faixa',left+20,80)}
  // Alvos da fila: o primeiro cliente fica junto à saída, e os demais formam uma serpentina.
  const visible=queue.slice(0,54);const targets=new Map();
  visible.forEach((j,i)=>targets.set(j.n,queueSlot(i,left,h)));
  active.forEach(j=>{const target=counterTargets.get(j.counter);if(target)targets.set(j.n,target)});
  for(const [id,target] of targets){
    let p=visualPositions.get(id);
    if(!p){const isActive=active.some(j=>j.n===id);p=isActive?queueSlot(0,left,h):{x:target.x,y:Math.min(h-30,target.y+45)};}
    p.x+=(target.x-p.x)*.14;p.y+=(target.y-p.y)*.14;visualPositions.set(id,p);
  }
  for(const j of visible){const p=visualPositions.get(j.n);drawPerson(p.x,p.y,'#d7473f','',true)}
  for(const j of active){const p=visualPositions.get(j.n);if(p)drawPerson(p.x,p.y,'#17834f','',true)}
  if(queue.length>54){ctx.fillStyle='#a6332d';ctx.font='bold 11px Segoe UI';ctx.fillText(`+ ${queue.length-54} clientes`,31,h-26)}
  // Pedestais e fitas que materializam o caminho da fila.
  ctx.strokeStyle='#8b2f2a';ctx.lineWidth=2;ctx.setLineDash([7,4]);
  for(let yy=104;yy<h-65;yy+=74){ctx.beginPath();ctx.moveTo(28,yy);ctx.lineTo(left-28,yy);ctx.stroke()}
  ctx.setLineDash([]);for(let yy=104;yy<h-65;yy+=74){for(const xx of [28,left-28]){ctx.fillStyle='#4f5451';ctx.fillRect(xx-2,yy-7,4,15);ctx.beginPath();ctx.ellipse(xx,yy+9,7,3,0,0,Math.PI*2);ctx.fill()}}
  ctx.fillStyle='#17834f';ctx.font='bold 10px Segoe UI';ctx.fillText('CHAMADA →',left-82,30);
  drawChart();
}

function drawChart(){
  const r=fit(chart),w=r.width,h=r.height;cctx.clearRect(0,0,w,h);const max=Math.max(1,...model.points.map(p=>p[1]));
  cctx.strokeStyle='#dce2dc';cctx.beginPath();cctx.moveTo(0,h-15);cctx.lineTo(w,h-15);cctx.stroke();
  cctx.beginPath();model.points.forEach(([t,q],i)=>{const x=(t-model.start)/(model.end-model.start)*w,y=h-15-q/max*(h-25);i?cctx.lineTo(x,y):cctx.moveTo(x,y)});cctx.strokeStyle='#d7473f';cctx.lineWidth=2;cctx.stroke();
  const x=(now-model.start)/(model.end-model.start)*w;cctx.strokeStyle='#145b42';cctx.beginPath();cctx.moveTo(x,0);cctx.lineTo(x,h);cctx.stroke();
}

function tick(ts){if(!playing)return;if(!lastFrame)lastFrame=ts;now+=((ts-lastFrame)/1000)*Number($('#speed').value);lastFrame=ts;if(now>=model.end){now=model.end;playing=false;$('#play').textContent='▶ Reiniciar'}$('#timeline').value=now;draw();if(playing)raf=requestAnimationFrame(tick)}
function toggle(){if(now>=model.end)now=model.start;playing=!playing;lastFrame=0;$('#play').textContent=playing?'❚❚ Pausar':'▶ Continuar';if(playing)raf=requestAnimationFrame(tick)}

fetch('dados_julho.json').then(r=>r.json()).then(data=>{
  source=data;Object.keys(data.dias).forEach(d=>$('#daySelect').add(new Option(fmtDate(d),d)));
  $('#daySelect').value='2026-07-19';$('#capacityWrap').style.display='none';$('#statusText').textContent=`${data.meta.clientes.toLocaleString('pt-BR')} clientes carregados`;renderExecutiveAnalysis();buildModel();
}).catch(()=>{$('#statusText').textContent='Inicie com: python -m http.server 8000';});

$('#daySelect').onchange=buildModel;$('#modeSelect').onchange=()=>{$('#capacityWrap').style.display=$('#modeSelect').value==='scenario'?'flex':'none';buildModel()};
$('#capacity').oninput=()=>{$('#capacityValue').textContent=$('#capacity').value;if($('#modeSelect').value==='scenario')buildModel()};
$('#play').onclick=toggle;$('#reset').onclick=()=>{playing=false;now=model.start;$('#play').textContent='▶ Iniciar';draw()};
$('#goCritical').onclick=()=>{playing=false;now=Number($('#criticalSelect').value);$('#timeline').value=now;$('#play').textContent='▶ Continuar';visualPositions.clear();draw()};
$('#expandChart').onclick=()=>{const panel=$('#operationalPanel');if(document.fullscreenElement)document.exitFullscreen();else panel.requestFullscreen()};
$('#productivityScenario').onchange=drawOperationalChart;
$('#slowView').onchange=renderSlowTable;
document.querySelectorAll('.opportunityTab').forEach(button=>button.onclick=()=>renderProductivityStrategy(button.dataset.view));
const matrixTooltip=document.createElement('div');matrixTooltip.className='matrixTooltip';matrixTooltip.style.display='none';document.body.appendChild(matrixTooltip);
matrixCanvas.onmousemove=e=>{const rect=matrixCanvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,hit=matrixPoints.find(p=>Math.hypot(p.x-x,p.y-y)<=p.r+4);if(hit){matrixTooltip.innerHTML=`<b>${escapeHtml(hit.item.n)}</b><br>+${formatDuration(Math.max(0,hit.item.x))}/cupom · ${hit.item.c.toLocaleString('pt-BR')} cupons · ${hit.item.horas.toFixed(1)} h`;matrixTooltip.style.display='block';matrixTooltip.style.left=`${e.clientX+12}px`;matrixTooltip.style.top=`${e.clientY+12}px`;matrixCanvas.style.cursor='pointer'}else{matrixTooltip.style.display='none';matrixCanvas.style.cursor='default'}};
matrixCanvas.onmouseleave=()=>matrixTooltip.style.display='none';matrixCanvas.onclick=e=>{const rect=matrixCanvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,hit=matrixPoints.find(p=>Math.hypot(p.x-x,p.y-y)<=p.r+4);if(hit){const index=source.oportunidades.familias.indexOf(hit.item);$('#matrixFamilySelect').value=`f:${index}`;updateMatrixDetail();drawImpactMatrix()}};
document.addEventListener('fullscreenchange',()=>setTimeout(drawOperationalChart,100));
$('#timeline').oninput=e=>{now=Number(e.target.value);draw()};window.onresize=()=>{if(model){drawOperationalChart();draw();drawImpactMatrix()}};
