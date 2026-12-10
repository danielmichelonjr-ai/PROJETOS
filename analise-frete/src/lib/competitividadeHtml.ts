// Relatório do estudo de competitividade em um arquivo HTML único, para enviar por e-mail ou Teams.
// Tudo fica dentro do arquivo (estilos, logo, dados): abre em qualquer navegador, sem login nem internet.
import { aliquotaIcms, simularFrete, type TabelaIntelipost } from './tabelaIntelipost'
import { FAIXAS_PESO, acumular, soma, faixasDoEstado, atrasoMedio, difPrazo, prazoCotMedio, prazoTabMedio, ROTULO_CLASSE, classe, dif, melhorAtual, rotuloFaixa, topCidadesPorUf, type Classe, type Estudo, type PorCidade, type Soma } from './competitividade'

export interface ExtrasRelatorio {
  /** Cidades com menos pedidos que isso ficam fora das listas de "muito bem" e "precisa melhorar". */
  minPedidos: number
  /** Logo em data URL (opcional). */
  logo?: string
  geradoPor?: string
  /** Com a tabela, o arquivo leva o simulador do cálculo de cada pedido. */
  tabela?: TabelaIntelipost
}

/**
 * Dados do simulador embutidos no arquivo: cada pedido com o cálculo parcela a parcela.
 * Textos repetidos ficam num dicionário (S) para o arquivo não crescer demais.
 */
function dadosSimulador(e: Estudo, t: TabelaIntelipost, apelido: (n: string) => string) {
  const S: string[] = []
  const ix = new Map<string, number>()
  const id = (x: string) => {
    let i = ix.get(x)
    if (i === undefined) (i = S.length), ix.set(x, i), S.push(x)
    return i
  }
  const P = [...e.pedidos].reverse().map((p) => {
    const icms = e.opcoes.icmsFixo ?? aliquotaIcms(e.opcoes.ufOrigem, p.uf)
    const c = simularFrete(t, p.cep, p.peso, p.valor, icms, true)
    const det = (c?.detalhe ?? []).map((d) => [id(d.item), id(d.conta), d.valor, d.info ? 1 : 0])
    return [p.pedido, p.nota, p.dia, id(p.cidade), p.uf, p.cep, id(apelido(p.transp)), p.peso, p.valor, p.atual, c?.total ?? p.sim, det, p.prazoCot, p.prazoTab, p.prazoProm, p.atraso]
  })
  return JSON.stringify({ S, P }).replace(/</g, '\\u003c')
}

const moedaFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const moeda0Fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const numFmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const moeda = (n: number) => moedaFmt.format(n || 0)
const moeda0 = (n: number) => moeda0Fmt.format(n || 0)
const num = (n: number) => numFmt.format(n || 0)
const media = (v: number, n: number) => (n ? v / n : 0)
const pct1 = (x: number) => `${(x * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
/** Sinal só quando a diferença aparece arredondada (evita "+0,0%"). */
const sinal = (d: number) => (Math.abs(d) < 0.0005 ? '0,0%' : `${d > 0 ? '+' : '−'}${pct1(Math.abs(d))}`)
const pctDe = (a: number, b: number) => (b ? pct1(a / b) : '—')
const dataBr = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '—')
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const cepTxt = (c: number) => {
  const s = String(c).padStart(8, '0')
  return `${s.slice(0, 5)}-${s.slice(5)}`
}
const diasTxt = (x: number) => `${x.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} dias úteis`
const diasC = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Tabela de prazos por UF ou por transportadora atual. */
function tabelaPrazos(e: Estudo, linhas: { rotulo: string; marca?: string; s: Soma }[], curto: string) {
  const tp = e.temPrazoTabela
  const tb = e.temPrazoBase
  const cel = (s: Soma) => {
    const dp = difPrazo(s)
    return `${tp ? `<td class="n">${s.pc ? diasC(prazoCotMedio(s)) : '—'}</td><td class="n">${s.pc ? diasC(prazoTabMedio(s)) : '—'}</td><td class="n ${dp < -0.05 ? 'bom' : dp > 0.05 ? 'ruim' : ''}">${s.pc ? (Math.abs(dp) < 0.05 ? '0,0' : `${dp > 0 ? '+' : '−'}${diasC(Math.abs(dp))}`) : '—'}</td><td class="n">${s.pc ? pctDe(s.rapida + s.igual, s.pc) : '—'}</td>` : ''}${
      tb ? `<td class="n">${s.ne ? pctDe(s.noPrazo, s.ne) : '—'}</td><td class="n">${s.atrasados ? diasC(atrasoMedio(s)) : '—'}</td>` : ''
    }`
  }
  return `<div class="rolagem-x"><table><thead><tr><th></th><th class="n">Pedidos</th>${tp ? `<th class="n">Prazo cotado hoje</th><th class="n">Prazo ${esc(curto)}</th><th class="n">Diferença</th><th class="n">${esc(curto)} igual ou mais rápida</th>` : ''}${
    tb ? '<th class="n">Entregues no prazo (hoje)</th><th class="n">Atraso médio dos atrasados</th>' : ''
  }</tr></thead><tbody>${linhas
    .map((l) => `<tr><td>${esc(l.rotulo)}${l.marca ? ` <span class="chip c-muito">${esc(l.marca)}</span>` : ''}</td><td class="n">${num(l.s.n)}</td>${cel(l.s)}</tr>`)
    .join('')}</tbody></table></div>`
}

const corDif = (d: number) => (d <= -0.0005 ? 'bom' : d >= 0.0005 ? 'ruim' : '')
const CLASSE_CSS: Record<Classe, string> = { muito: 'c-muito', boa: 'c-boa', perto: 'c-perto', ruim: 'c-ruim' }

/** Barra divergente: verde para a esquerda (tabela mais barata), vermelha para a direita (mais cara). */
function barra(d: number, escala = 0.4) {
  const w = Math.min(50, (Math.abs(d) / escala) * 50)
  return `<span class="barra" title="${sinal(d)}"><i class="${d < 0 ? 'neg' : 'pos'}" style="width:${w.toFixed(1)}%;${d < 0 ? `left:${(50 - w).toFixed(1)}%` : 'left:50%'}"></i></span>`
}
const difCel = (s: Pick<Soma, 'atual' | 'sim'>) => `<b class="${corDif(dif(s))}">${sinal(dif(s))}</b>`
const chip = (s: Pick<Soma, 'atual' | 'sim'>) => {
  const c = classe(dif(s))
  return `<span class="chip ${CLASSE_CSS[c]}">${ROTULO_CLASSE[c]}</span>`
}
/** Fundo da célula do mapa de calor. */
const calor = (d: number, n: number) => {
  if (!n || Math.abs(d) < 0.0005) return ''
  const a = Math.min(0.5, Math.abs(d) * 1.5 + 0.08).toFixed(2)
  return d < 0 ? `background:rgba(34,160,90,${a})` : `background:rgba(214,64,64,${a})`
}

function tabelaSomas(linhas: { rotulo: string; titulo?: string; marca?: string; s: Soma }[], total: Soma, curto: string) {
  return `<div class="tw"><table>
<thead><tr><th></th><th class="n">Pedidos</th><th class="n">% dos pedidos</th><th class="n">Custo médio atual</th><th class="n">Custo médio ${esc(curto)}</th><th class="n">Diferença</th><th class="barcol"></th><th class="n">Pedidos mais baratos</th></tr></thead>
<tbody>${linhas
    .map(
      ({ rotulo, titulo, marca, s }) =>
        `<tr${marca ? ' class="propria"' : ''}><td${titulo ? ` title="${esc(titulo)}"` : ''}>${esc(rotulo)}${marca ? ` <span class="chip c-muito">${esc(marca)}</span>` : ''}</td><td class="n">${num(s.n)}</td><td class="n">${pctDe(s.n, total.n)}</td><td class="n">${moeda(media(s.atual, s.n))}</td><td class="n">${moeda(media(s.sim, s.n))}</td><td class="n">${difCel(s)}</td><td class="barcol">${barra(dif(s))}</td><td class="n">${pctDe(s.ganha, s.n)}</td></tr>`,
    )
    .join('')}</tbody>
<tfoot><tr><td>Total</td><td class="n">${num(total.n)}</td><td class="n">100%</td><td class="n">${moeda(media(total.atual, total.n))}</td><td class="n">${moeda(media(total.sim, total.n))}</td><td class="n">${difCel(total)}</td><td class="barcol">${barra(dif(total))}</td><td class="n">${pctDe(total.ganha, total.n)}</td></tr></tfoot>
</table></div>`
}

function listaCidades(cidades: PorCidade[], vazio: string) {
  if (!cidades.length) return `<p class="muted">${esc(vazio)}</p>`
  return `<table class="compacta"><thead><tr><th>Cidade</th><th class="n">Pedidos</th><th class="n">Atual</th><th class="n">Tabela</th><th class="n">Diferença</th></tr></thead><tbody>${cidades
    .map((c) => `<tr><td>${esc(c.cidade)} <span class="muted">${esc(c.uf)}</span></td><td class="n">${num(c.n)}</td><td class="n">${moeda(media(c.atual, c.n))}</td><td class="n">${moeda(media(c.sim, c.n))}</td><td class="n">${difCel(c)}</td></tr>`)
    .join('')}</tbody></table>`
}

function somarFaixas(cidades: PorCidade[]): Soma[] {
  return FAIXAS_PESO.map((_, i) => {
    const s = soma()
    for (const c of cidades) acumular(s, c.faixas[i])
    return s
  })
}

/** Frases curtas com o que mais importa no estudo. */
function destaques(e: Estudo, curto: string, minPedidos: number, apelido: (nome: string) => string): string[] {
  const t = e.total
  const d = dif(t)
  const out: string[] = []
  if (e.propria.length) {
    const p = e.totalPropria
    out.push(`A ${esc(curto)} <b>já trabalha com a gente e já está ganhando o frete</b> em ${num(p.n)} destes pedidos (${pctDe(p.n, t.n)}), como transportadora atual. Nesses pedidos, a tabela em análise daria <b>${sinal(dif(p))}</b> sobre o custo registrado hoje.`)
  }
  if (e.temPrazoTabela) {
    const dp = difPrazo(t)
    out.push(
      `Prazo: a ${esc(curto)} entrega em <b>${diasTxt(prazoTabMedio(t))}</b> em média, contra <b>${diasTxt(prazoCotMedio(t))}</b> cotados hoje nos mesmos pedidos (${dp < -0.05 ? `<span class="bom">${diasTxt(-dp)} mais rápida</span>` : dp > 0.05 ? `<span class="ruim">${diasTxt(dp)} mais lenta</span>` : 'mesmo prazo'}); é igual ou mais rápida em <b>${pctDe(t.rapida + t.igual, t.pc)}</b> dos pedidos.`,
    )
    if (t.quad[2] + t.quad[0] > 0 && d > 0 && dp < -0.05)
      out.push(`Mesmo mais cara, ela é igual ou mais rápida em <b>${pctDe(t.quad[2], t.pc)}</b> dos pedidos: o ganho de prazo pode compensar parte da diferença de custo em praças onde o prazo pesa na venda.`)
    else if (t.quad[0]) out.push(`Em <b>${pctDe(t.quad[0], t.pc)}</b> dos pedidos ela é ao mesmo tempo mais barata e igual ou mais rápida.`)
  }
  if (e.temPrazoBase && t.ne) {
    out.push(`Hoje, nessas praças, <b>${pctDe(t.noPrazo, t.ne)}</b> dos pedidos entregues chegaram dentro do prazo prometido ao cliente${t.atrasados ? `; os que atrasaram chegaram em média ${diasTxt(atrasoMedio(t))} depois` : ''}.`)
    const p = e.totalPropria
    if (e.propria.length && p.ne >= 10) out.push(`A própria ${esc(curto)}, nos pedidos que já faz hoje, entregou <b>${pctDe(p.noPrazo, p.ne)}</b> no prazo prometido${p.pc ? `, com prazo cotado médio de ${diasTxt(prazoCotMedio(p))} (pela tabela em análise, com manuseio, seriam ${diasTxt(prazoTabMedio(p))})` : ''}.`)
  }
  const dias = Math.max(1, (Date.parse(e.opcoes.ate) - Date.parse(e.opcoes.de)) / 864e5 + 1)
  if (d < 0) out.push(`Economia projetada de <b>${moeda0(((t.atual - t.sim) / dias) * 30)}</b> por mês, mantendo o volume e o perfil dos pedidos do período.`)
  else if (d > 0) out.push(`Para empatar com o custo atual, a ${esc(curto)} precisaria reduzir a tabela em <b>${pct1((t.sim - t.atual) / t.sim)}</b> em média (impacto de <b>${moeda0(((t.sim - t.atual) / dias) * 30)}</b> por mês no volume atual).`)
  const ufs = e.porUf.filter((u) => u.n >= Math.max(10, t.n * 0.03))
  if (ufs.length > 1) {
    const melhor = ufs.reduce((a, b) => (dif(b) < dif(a) ? b : a))
    const pior = ufs.reduce((a, b) => (dif(b) > dif(a) ? b : a))
    if (dif(melhor) < 0 && dif(pior) > 0) out.push(`Por estado, é mais barata em <b>${esc(melhor.uf)}</b> (${sinal(dif(melhor))}) e mais cara em <b>${esc(pior.uf)}</b> (${sinal(dif(pior))}).`)
    else if (dif(pior) <= 0) out.push(`É mais barata em todos os estados com volume relevante: de <b>${sinal(dif(melhor))}</b> em ${esc(melhor.uf)} a <b>${sinal(dif(pior))}</b> em ${esc(pior.uf)}.`)
    else out.push(`É mais cara em todos os estados com volume relevante: de <b>${sinal(dif(melhor))}</b> em ${esc(melhor.uf)} a <b>${sinal(dif(pior))}</b> em ${esc(pior.uf)}.`)
  }
  const fx = e.faixas.map((f, i) => ({ f, i })).filter(({ f }) => f.n >= Math.max(5, t.n * 0.02))
  const baratas = fx.filter(({ f }) => dif(f) < 0).map(({ i }) => rotuloFaixa(i))
  const caras = fx.filter(({ f }) => dif(f) > 0).map(({ i }) => rotuloFaixa(i))
  if (baratas.length && caras.length) out.push(`Por peso, é mais barata em <b>${baratas.join(', ')}</b> e mais cara em <b>${caras.join(', ')}</b>.`)
  else if (baratas.length) out.push(`Por peso, é mais barata em todas as faixas com volume relevante.`)
  else if (caras.length) out.push(`Por peso, é mais cara em todas as faixas com volume relevante.`)
  const eleg = e.cidades.filter((c) => c.n >= minPedidos)
  if (eleg.length) out.push(`É competitiva (mais barata que hoje) em <b>${num(eleg.filter((c) => dif(c) < 0).length)} de ${num(eleg.length)}</b> cidades com ${minPedidos} ou mais pedidos.`)
  const tr = e.transportadoras.filter((x) => x.n >= Math.max(10, t.n * 0.05) && !e.propria.includes(x.nome))
  if (tr.length > 1) {
    const ganha = tr.reduce((a, b) => (dif(b) < dif(a) ? b : a))
    const perde = tr.reduce((a, b) => (dif(b) > dif(a) ? b : a))
    if (dif(ganha) < 0) out.push(`Frente às transportadoras atuais, a maior vantagem é sobre a <b>${esc(apelido(ganha.nome))}</b> (${sinal(dif(ganha))}).`)
    if (dif(perde) > 0) out.push(`A <b>${esc(apelido(perde.nome))}</b> segue mais barata nas mesmas entregas (a ${esc(curto)} sairia ${sinal(dif(perde))}).`)
  }
  return out
}

export function htmlEstudo(e: Estudo, x: ExtrasRelatorio): string {
  const t = e.total
  const d = dif(t)
  const curto = e.tabela.split(' - ')[0].trim() || e.tabela
  const economia = t.atual - t.sim
  const agora = new Date()
  const gerado = agora.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
  const eleg = e.cidades.filter((c) => c.n >= x.minPedidos)
  const boas = [...eleg].filter((c) => dif(c) < 0).sort((a, b) => dif(a) - dif(b)).slice(0, 10)
  const ruins = [...eleg].filter((c) => dif(c) >= 0).sort((a, b) => dif(b) - dif(a)).slice(0, 10)
  const tops = topCidadesPorUf(e, 20)
  const ufs = [...tops.keys()]
  const principais = e.transportadoras.slice(0, 4)
  // Os nomes das transportadoras atuais não vão para o arquivo: viram "Parceiro 1", "Parceiro 2"… (pela ordem de pedidos).
  const apelidos = new Map<string, string>()
  let k = 0
  for (const x of e.transportadoras) apelidos.set(x.nome, e.propria.includes(x.nome) ? `${curto} (ela mesma)` : /^\(sem /.test(x.nome) ? 'Sem transportadora no ERP' : `Parceiro ${++k}`)
  const apelido = (nome: string) => apelidos.get(nome) ?? 'Parceiro'
  const veredito =
    d <= -0.1 ? 'Muito competitiva' : d < 0 ? 'Competitiva' : d <= 0.1 ? 'Próxima do custo atual' : 'Acima do custo atual'
  const icms =
    e.opcoes.icmsFixo === null ? `ICMS pela regra por UF (origem ${esc(e.opcoes.ufOrigem)}: 12% no estado, 7% ou 12% entre estados)` : `ICMS com alíquota única de ${e.opcoes.icmsFixo}%`

  const painelUf = (uf: string, i: number) => {
    const top = tops.get(uf) ?? []
    const somaTop = somarFaixas(top)
    const usadas = FAIXAS_PESO.map((_, k) => k).filter((k) => somaTop[k].n > 0)
    return `<div class="painel" data-uf="${esc(uf)}"${i ? ' hidden' : ''}>
<h3 class="so-print">${esc(uf)}</h3>
<div class="tw"><table>
<thead><tr><th class="n">#</th><th>Cidade</th><th class="n">Pedidos</th><th class="n">Custo médio atual</th><th class="n">Custo médio ${esc(curto)}</th><th class="n">Diferença</th><th>Classificação</th><th>Atual mais barata na cidade</th><th class="n">Custo médio dela</th></tr></thead>
<tbody>${top
      .map((c, k) => {
        const m = melhorAtual(c)
        return `<tr><td class="n muted">${k + 1}</td><td>${esc(c.cidade || '(sem cidade)')}</td><td class="n">${num(c.n)}</td><td class="n">${moeda(media(c.atual, c.n))}</td><td class="n">${moeda(media(c.sim, c.n))}</td><td class="n">${difCel(c)}</td><td>${chip(c)}</td><td>${esc(apelido(m.nome))}</td><td class="n">${moeda(media(m.atual, m.n))}</td></tr>`
      })
      .join('')}</tbody></table></div>
<h4>Diferença por faixa de peso nessas cidades</h4>
<div class="tw"><table class="calor">
<thead><tr><th>Cidade</th>${usadas.map((k) => `<th class="n">${rotuloFaixa(k)}</th>`).join('')}</tr></thead>
<tbody>${[...top, null]
      .map((c) => {
        const fx = c ? c.faixas : somaTop
        return `<tr${c ? '' : ' class="tot"'}><td class="l">${c ? esc(c.cidade || '(sem cidade)') : `Top ${top.length} de ${esc(uf)}`}</td>${usadas
          .map((k) => {
            const f = fx[k]
            return f.n
              ? `<td class="n" style="${calor(dif(f), f.n)}" title="${num(f.n)} pedidos · atual ${moeda(media(f.atual, f.n))} · ${esc(curto)} ${moeda(media(f.sim, f.n))}">${sinal(dif(f))}<small>${num(f.n)} ped.</small></td>`
              : '<td class="n muted">—</td>'
          })
          .join('')}</tr>`
      })
      .join('')}</tbody></table></div>
</div>`
  }

  /** Por faixa de peso, com abas por estado quando há mais de um. */
  const painelPeso = (g: ReturnType<typeof faixasDoEstado>) => {
    const faixasPeso = g.faixas.map((f, i) => ({ f, i })).filter(({ f }) => f.n > 0)
    const pr = g.transportadoras.slice(0, 4)
    return `<div class="tw"><table>
<thead><tr><th>Faixa de peso</th><th class="n">Pedidos</th><th class="n">% dos pedidos</th><th class="n">Custo médio atual</th><th class="n">Custo médio ${esc(curto)}</th><th class="n">Diferença</th><th class="barcol"></th><th class="n">Pedidos mais baratos</th></tr></thead>
<tbody>${faixasPeso
    .map(
      ({ f, i }) =>
        `<tr><td>${rotuloFaixa(i)}</td><td class="n">${num(f.n)}</td><td class="n">${pctDe(f.n, g.total.n)}</td><td class="n">${moeda(media(f.atual, f.n))}</td><td class="n">${moeda(media(f.sim, f.n))}</td><td class="n">${difCel(f)}</td><td class="barcol">${barra(dif(f))}</td><td class="n">${pctDe(f.ganha, f.n)}</td></tr>`,
    )
    .join('')}</tbody></table></div>
${
  pr.length > 1
    ? `<h4>Custo médio por faixa · ${esc(curto)} × principais transportadoras atuais</h4>
<div class="tw"><table class="calor">
<thead><tr><th>Faixa de peso</th><th class="n">${esc(curto)}</th>${pr.map((p) => `<th class="n">${esc(apelido(p.nome))}${e.propria.includes(p.nome) ? '<br><span class="chip c-muito">já ganha o frete</span>' : ''}</th>`).join('')}</tr></thead>
<tbody>${faixasPeso
        .map(
          ({ i }) =>
            `<tr><td>${rotuloFaixa(i)}</td><td class="n"><b>${moeda(media(g.faixas[i].sim, g.faixas[i].n))}</b></td>${pr
              .map((p) => {
                const g = p.faixas[i]
                return g.n
                  ? `<td class="n" style="${calor(-dif(g), g.n)}" title="${esc(curto)} cobraria ${moeda(media(g.sim, g.n))} nesses pedidos">${moeda(media(g.atual, g.n))}<small>${num(g.n)} ped. · ${esc(curto)} ${sinal(dif(g))}</small></td>`
                  : '<td class="n muted">—</td>'
              })
              .join('')}</tr>`,
        )
        .join('')}</tbody></table></div>
<p class="legenda">Nas transportadoras atuais, verde indica que ela custa menos que a ${esc(curto)} nos mesmos pedidos da faixa; vermelho, que custa mais.</p>`
    : ''
}`
  }
  const pesoPorEstado = () => {
    const grupos = [{ uf: '', rot: 'Todos' }, ...(e.porUf.length > 1 ? e.porUf.map((u) => ({ uf: u.uf, rot: u.uf })) : [])]
    if (grupos.length === 1) return painelPeso(faixasDoEstado(e, ''))
    return `<div class="abas" role="group" aria-label="Estado">${grupos
      .map((x, i) => `<button type="button" data-uf="peso-${esc(x.uf || 'todos')}" aria-pressed="${i === 0}">${esc(x.rot)} · ${num(x.uf ? e.porUf.find((u) => u.uf === x.uf)!.n : t.n)}</button>`)
      .join('')}</div>${grupos
      .map((x, i) => `<div class="painel" data-uf="peso-${esc(x.uf || 'todos')}"${i ? ' hidden' : ''}><p class="so-print"><b>${esc(x.rot)}</b></p>${painelPeso(faixasDoEstado(e, x.uf))}</div>`)
      .join('')}`
  }

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Competitividade de frete · ${esc(curto)} · ${esc(e.opcoes.origem)}</title>
<style>
:root{--fg:#1d1d1f;--muted:#6b6b70;--line:#e4e4e7;--bg:#f4f4f5;--card:#fff;--amarelo:#ebc743;--escuro:#222;--bom:#1f9d55;--ruim:#d23f3f;--alerta:#c98a00;--track:#ededf0}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 'Segoe UI',system-ui,-apple-system,Roboto,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header.topo{background:var(--escuro);color:#fff;border-bottom:4px solid var(--amarelo)}
.wrap{max-width:1180px;margin:0 auto;padding:0 20px}
header.topo .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:18px;padding-bottom:18px;flex-wrap:wrap}
header.topo img{height:40px;display:block}
header.topo .marca{font-weight:700;letter-spacing:.04em;font-size:18px}
header.topo .meta{font-size:12px;color:#cfcfd4;text-align:right}
h1{font-size:26px;margin:28px 0 4px;letter-spacing:-.01em}
.sub{color:var(--muted);margin:0 0 20px}
h2{font-size:18px;margin:0 0 4px}
h3{font-size:15px;margin:0 0 10px}
h4{font-size:13px;margin:18px 0 8px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px 22px;margin:0 0 18px;break-inside:avoid-page}
.card>p.desc{color:var(--muted);margin:0 0 14px;font-size:13px}
.veredito{display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;border-left:6px solid var(--c)}
.veredito .grande{font-size:44px;font-weight:800;color:var(--c);line-height:1;white-space:nowrap}
.veredito .grande small{display:block;font-size:13px;font-weight:600;color:var(--muted);margin-top:6px;letter-spacing:.02em;text-transform:uppercase}
.veredito p{margin:0;font-size:15.5px}
.selo{display:inline-block;background:var(--c);color:#fff;font-weight:700;font-size:12px;padding:3px 10px;border-radius:999px;margin-bottom:8px;letter-spacing:.03em;text-transform:uppercase}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:0 0 18px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.kpi .r{font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.kpi .v{font-size:24px;font-weight:700;margin:4px 0 2px}
.kpi .s{font-size:12px;color:var(--muted)}
.kpi.destaque{border-color:var(--amarelo);box-shadow:inset 0 3px 0 var(--amarelo)}
ul.dest{margin:0;padding:0;list-style:none;display:grid;gap:8px}
ul.dest li{padding:10px 14px 10px 38px;background:#fafafa;border:1px solid var(--line);border-radius:10px;position:relative}
ul.dest li::before{content:'';position:absolute;left:15px;top:16px;width:9px;height:9px;border-radius:50%;background:var(--amarelo)}
.duas{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.tw{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}
th{font-size:11.5px;text-transform:uppercase;letter-spacing:.03em;color:var(--muted);font-weight:600;text-align:left;border-bottom:2px solid var(--line);padding:8px 9px;vertical-align:bottom}
td{padding:7px 9px;border-bottom:1px solid var(--line);white-space:nowrap}
tbody tr:hover td{background:#fafafa}tr.propria td{background:#f3fbf6}
tfoot td,tr.tot td{font-weight:700;border-top:2px solid var(--line);border-bottom:0}
.n{text-align:right;font-variant-numeric:tabular-nums}
.kpis-card{margin:0 0 6px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.rolagem-x{overflow-x:auto}
.quad{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:6px}
.quad div{border:1px solid var(--line);border-radius:10px;padding:10px 14px;display:flex;flex-direction:column;gap:2px}
.quad b{font-size:22px}.quad small{color:var(--muted)}
.busca{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:0 0 10px}
.busca input{flex:0 1 420px;min-width:0;width:100%;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px}
.rolagem{overflow:auto;max-height:340px;border:1px solid var(--line);border-radius:8px}
#sim-lista tr{cursor:pointer}#sim-lista tr:hover td{background:#fafafa}#sim-lista tr.sel td{background:#fdf6dc}
.sim-grade{display:flex;flex-wrap:wrap;gap:16px;margin-top:16px;align-items:flex-start}
.sim-caixa{border:1px solid var(--line);border-radius:10px;padding:14px 16px;flex:1 1 300px;min-width:0}
.sim-caixa+.sim-caixa{flex:3 1 520px}
.sim-caixa h3{margin:0 0 8px}
.sim-atual{font-size:26px;font-weight:800}
.sim-caixa td{white-space:normal}td.parc{min-width:110px}td.forte{font-weight:600}
.muted{color:var(--muted)}
.bom{color:var(--bom)}.ruim{color:var(--ruim)}
.barcol{width:124px}
.barra{position:relative;display:inline-block;width:116px;height:10px;background:var(--track);border-radius:5px;vertical-align:middle}
.barra::after{content:'';position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:#b9b9c0}
.barra i{position:absolute;top:0;bottom:0}
.barra i.neg{background:var(--bom);border-radius:5px 0 0 5px}
.barra i.pos{background:var(--ruim);border-radius:0 5px 5px 0}
.chip{display:inline-block;font-size:11.5px;font-weight:600;padding:2px 9px;border-radius:999px}
.c-muito{background:#d7f2e2;color:#11703a}.c-boa{background:#e8f6ee;color:#1f9d55}.c-perto{background:#fdf1d3;color:#8a5d00}.c-ruim{background:#fbe0e0;color:#b02a2a}
table.calor td{text-align:center}table.calor td.l,table.calor td:first-child{text-align:left}table.calor th{white-space:normal;text-align:center}table.calor th:first-child{text-align:left}
table.calor td small{display:block;font-size:10.5px;color:#55555b;font-weight:400}
table.compacta td,table.compacta th{padding:6px 8px}
.tit-verde{color:var(--bom)}.tit-verm{color:var(--ruim)}
.abas{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.abas button{font:inherit;font-size:13px;font-weight:600;border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 12px;cursor:pointer;color:var(--fg)}
.abas button[aria-pressed=true]{background:var(--escuro);color:#fff;border-color:var(--escuro)}
.so-print{display:none}
.legenda{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px;color:var(--muted);margin:10px 0 0}
details.notas{font-size:12.5px;color:var(--muted)}
details.notas summary{cursor:pointer;font-weight:600;color:var(--fg)}
details.notas li{margin:4px 0}
footer{color:var(--muted);font-size:12px;text-align:center;padding:10px 0 34px}
@media (max-width:860px){.kpis{grid-template-columns:repeat(2,1fr)}.duas{grid-template-columns:1fr}.veredito{grid-template-columns:1fr}.veredito .grande{font-size:36px}}
@media print{#simulador{display:none}
  body{background:#fff;font-size:12px}.wrap{max-width:none;padding:0 8mm}.card,.kpi{box-shadow:none}
  .abas{display:none}.painel[hidden]{display:block!important}.so-print{display:block;margin-top:14px}
  .tw{overflow:visible}details.notas{display:block}details.notas:not([open])>*:not(summary){display:block}
  @page{size:A4 landscape;margin:10mm 0}
}
</style>
</head>
<body>
<header class="topo"><div class="wrap">
${x.logo ? `<img src="${x.logo}" alt="Multimóveis">` : '<span class="marca">MULTIMÓVEIS</span>'}
<div class="meta">Estudo de competitividade de frete<br>Gerado em ${esc(gerado)}${x.geradoPor ? ` por ${esc(x.geradoPor)}` : ''}</div>
</div></header>
<main class="wrap">
<h1>${esc(e.tabela)}</h1>
<p class="sub">Coleta na <b>${esc(e.opcoes.origem)}</b> · pedidos de ${dataBr(e.opcoes.de)} a ${dataBr(e.opcoes.ate)} · ${num(t.n)} pedidos em ${num(e.cidades.length)} cidades (${e.porUf.map((u) => esc(u.uf)).join(', ')})</p>

<section class="card veredito" style="--c:var(--${d < 0 ? 'bom' : d <= 0.1 ? 'alerta' : 'ruim'})">
<div class="grande">${sinal(d)}<small>${d < 0 ? 'mais barata' : d > 0 ? 'mais cara' : 'igual'} que hoje</small></div>
<div><span class="selo">${veredito}</span>
<p>Nos <b>${num(t.n)}</b> pedidos do período que saíram da <b>${esc(e.opcoes.origem)}</b> para as praças atendidas pela tabela, o frete com a <b>${esc(curto)}</b> seria de <b>${moeda(t.sim)}</b>, contra <b>${moeda(t.atual)}</b> pagos às transportadoras atuais: ${
    d < 0 ? `<b class="bom">economia de ${moeda(economia)}</b>` : `<b class="ruim">aumento de ${moeda(-economia)}</b>`
  }. A ${esc(curto)} sairia mais barata em <b>${pctDe(t.ganha, t.n)}</b> dos pedidos.</p></div>
</section>

<div class="kpis">
<div class="kpi"><div class="r">Pedidos comparados</div><div class="v">${num(t.n)}</div><div class="s">${num(e.cidades.length)} cidades · ${num(e.porUf.length)} UF</div></div>
<div class="kpi"><div class="r">Custo médio atual</div><div class="v">${moeda(media(t.atual, t.n))}</div><div class="s">${pctDe(t.atual, t.valor)} do valor dos produtos</div></div>
<div class="kpi destaque"><div class="r">Custo médio ${esc(curto)}</div><div class="v">${moeda(media(t.sim, t.n))}</div><div class="s">${pctDe(t.sim, t.valor)} do valor dos produtos</div></div>
<div class="kpi"><div class="r">Diferença no período</div><div class="v ${corDif(d)}">${d < 0 ? '−' : '+'}${moeda0(Math.abs(economia))}</div><div class="s">${sinal(d)} sobre o custo atual</div></div>
<div class="kpi"><div class="r">Pedidos mais baratos</div><div class="v">${pctDe(t.ganha, t.n)}</div><div class="s">${num(t.ganha)} de ${num(t.n)}</div></div>
</div>

<section class="card"><h2>Leitura rápida</h2><p class="desc">O que mais pesa no resultado.</p>
<ul class="dest">${destaques(e, curto, x.minPedidos, apelido)
    .map((s) => `<li>${s}</li>`)
    .join('')}</ul></section>

${
  e.porUf.length > 1
    ? `<section class="card"><h2>Por estado</h2><p class="desc">Custo médio por pedido nas mesmas entregas. Barra verde: a ${esc(curto)} é mais barata; vermelha: mais cara.</p>${tabelaSomas(
        e.porUf.map((u) => ({ rotulo: u.uf, s: u })),
        t,
        curto,
      )}</section>`
    : ''
}

${
  e.temPrazoBase || e.temPrazoTabela
    ? `<section class="card"><h2>Prazo de entrega</h2><p class="desc">Em dias úteis. Prazo cotado hoje: o que foi cotado em cada pedido, já com o manuseio. Prazo ${esc(curto)}: o da faixa de CEP da tabela + ${e.opcoes.manuseio ?? 0} dia(s) útil(eis) de manuseio, nos mesmos pedidos. Entregues no prazo: pedidos já entregues até a data prometida ao cliente.</p>
<div class="kpis kpis-card">${
        e.temPrazoTabela
          ? `<div class="kpi"><div class="r">Prazo médio cotado hoje</div><div class="v">${diasC(prazoCotMedio(t))}</div><div class="s">dias úteis</div></div>
<div class="kpi destaque"><div class="r">Prazo médio ${esc(curto)}</div><div class="v">${diasC(prazoTabMedio(t))}</div><div class="s ${corDif(difPrazo(t) / 100)}">${Math.abs(difPrazo(t)) < 0.05 ? 'mesmo prazo' : `${diasC(Math.abs(difPrazo(t)))} dia(s) ${difPrazo(t) < 0 ? 'mais rápida' : 'mais lenta'}`}</div></div>
<div class="kpi"><div class="r">Igual ou mais rápida</div><div class="v">${pctDe(t.rapida + t.igual, t.pc)}</div><div class="s">dos pedidos</div></div>`
          : ''
      }${e.temPrazoBase && t.ne ? `<div class="kpi"><div class="r">Entregues no prazo hoje</div><div class="v">${pctDe(t.noPrazo, t.ne)}</div><div class="s">${num(t.ne)} pedidos entregues</div></div>` : ''}</div>
${
  e.temPrazoTabela
    ? `<h4>Custo × prazo, pedido a pedido</h4><div class="quad">${[
        ['Mais barata e igual ou mais rápida', t.quad[0], 'var(--bom)'],
        ['Mais barata, porém mais lenta', t.quad[1], 'var(--alerta)'],
        ['Mais cara, porém igual ou mais rápida', t.quad[2], 'var(--alerta)'],
        ['Mais cara e mais lenta', t.quad[3], 'var(--ruim)'],
      ]
        .map(([r, v, c]) => `<div style="border-left:5px solid ${c}"><b>${pctDe(v as number, t.pc)}</b><span>${r}</span><small>${num(v as number)} pedidos</small></div>`)
        .join('')}</div>`
    : ''
}
${e.porUf.length > 1 ? `<h4>Por estado</h4>${tabelaPrazos(e, e.porUf.map((u) => ({ rotulo: u.uf, s: u })), curto)}` : ''}
<h4>Por transportadora atual</h4>${tabelaPrazos(
        e,
        e.transportadoras.filter((p) => p.n >= 5).slice(0, 15).map((p) => ({ rotulo: apelido(p.nome), s: p })),
        curto,
      )}
${e.temPrazoTabela ? `<p class="desc" style="margin-top:10px">O prazo cotado registrado no pedido já inclui o manuseio; por isso a tabela foi comparada com ${e.opcoes.manuseio ?? 0} dia(s) útil(eis) de manuseio somados.</p>` : ''}</section>`
    : ''
}

<div class="duas">
<section class="card"><h3 class="tit-verde">Onde a ${esc(curto)} está muito bem</h3>${listaCidades(boas, 'Nenhuma cidade com a tabela mais barata.')}</section>
<section class="card"><h3 class="tit-verm">Onde precisa melhorar</h3>${listaCidades(ruins, 'Nenhuma cidade com a tabela mais cara.')}</section>
</div>
<p class="muted" style="margin:-8px 0 18px;font-size:12px">As 10 maiores diferenças entre as cidades com ${x.minPedidos} ou mais pedidos no período. Valores em custo médio por pedido.</p>

<section class="card"><h2>Por faixa de peso</h2><p class="desc">Custo médio por pedido em cada faixa de peso dos itens${e.porUf.length > 1 ? ', no total e em cada estado' : ''}.</p>
${pesoPorEstado()}
</section>

<section class="card"><h2>Transportadoras atuais nas mesmas praças</h2><p class="desc">O que cada transportadora atual custou, comparado com o que a ${esc(curto)} cobraria pelos mesmos pedidos. Para preservar os parceiros, os nomes aparecem como Parceiro 1, Parceiro 2… (do maior para o menor volume de pedidos).</p>
${tabelaSomas(
  e.transportadoras.map((p) => ({ rotulo: apelido(p.nome), marca: e.propria.includes(p.nome) ? 'já ganha o frete' : undefined, s: p })),
  t,
  curto,
)}</section>

<section class="card"><h2>Top 20 cidades mais vendidas${ufs.length > 1 ? ' por estado' : ` · ${esc(ufs[0] ?? '')}`}</h2><p class="desc">As cidades com mais pedidos, a transportadora atual mais barata em cada uma e o mapa por faixa de peso (verde: ${esc(curto)} mais barata; vermelho: mais cara).</p>
${ufs.length > 1 ? `<div class="abas" role="group" aria-label="Estado">${ufs.map((u, i) => `<button type="button" data-uf="${esc(u)}" aria-pressed="${i === 0}">${esc(u)} · ${num(tops.get(u)!.reduce((s, c) => s + c.n, 0))}</button>`).join('')}</div>` : ''}
${ufs.map(painelUf).join('\n')}
<p class="legenda">Classificação: <span class="chip c-muito">${ROTULO_CLASSE.muito}</span> 10% ou mais abaixo do custo atual · <span class="chip c-boa">${ROTULO_CLASSE.boa}</span> abaixo · <span class="chip c-perto">${ROTULO_CLASSE.perto}</span> · <span class="chip c-ruim">${ROTULO_CLASSE.ruim}</span> mais de 10% acima</p>
</section>

${
  e.cidades.length <= 10 && e.faixasCep.length > 1
    ? `<section class="card"><h2>Por faixa de CEP da tabela</h2><p class="desc">Regiões e bairros dentro das cidades atendidas.</p>${tabelaSomas(
        e.faixasCep.map((f) => ({ rotulo: `${cepTxt(f.cepi)} a ${cepTxt(f.cepf)}${f.cidade ? ` · ${f.cidade}` : ''}`, s: f })),
        t,
        curto,
      )}</section>`
    : ''
}

${
  x.tabela && e.pedidos.length
    ? `<section class="card" id="simulador"><h2>Simulador do cálculo do frete</h2><p class="desc">Busque um pedido do estudo para conferir, parcela por parcela, como a ${esc(curto)} chega no valor, ao lado do custo atual.</p>
<div class="busca"><input id="sim-busca" type="search" placeholder="Nº do pedido, nota, CEP, cidade ou parceiro" aria-label="Buscar pedido"><span id="sim-info" class="muted"></span></div>
<div class="rolagem"><table><thead><tr><th>Pedido</th><th>Nota</th><th>Data</th><th>Cidade</th><th>CEP</th><th>Transportadora atual</th><th class="n">Peso</th><th class="n">Valor NF</th><th class="n">Custo atual</th><th class="n">${esc(curto)}</th><th class="n">Diferença</th></tr></thead><tbody id="sim-lista"></tbody></table></div>
<div id="sim-det"></div>
<script type="application/json" id="sim-dados">${dadosSimulador(e, x.tabela, apelido)}</script>
</section>`
    : ''
}
<section class="card"><details class="notas"><summary>Como o estudo foi feito</summary><ul>
<li>Pedidos reais pagos de ${dataBr(e.opcoes.de)} a ${dataBr(e.opcoes.ate)}, sem cancelados. A origem de coleta vem da série da nota fiscal; só entram pedidos da <b>${esc(e.opcoes.origem)}</b>.</li>
<li>Só entram os CEPs atendidos pela tabela da ${esc(curto)}. Ficaram fora ${num(e.foraDaArea)} pedidos da ${esc(e.opcoes.origem)} para CEPs que a tabela não atende, e ${num(e.outrasOrigens)} pedidos para a área da tabela que saíram de outras origens.</li>
<li><b>Custo atual:</b> cotação do transportador registrada em cada pedido. <b>Custo ${esc(curto)}:</b> recotação de cada pedido pela tabela (faixa de peso ou excedente, frete mínimo, ad valorem, GRIS, pedágio e demais taxas), pelo peso dos itens, sem cubagem.</li>
<li>${icms}.</li>
<li>Diferença = (custo ${esc(curto)} − custo atual) ÷ custo atual. Negativo: a ${esc(curto)} é mais barata.</li>
</ul></details></section>
</main>
<footer>Multimóveis · Estudo de competitividade de frete · ${esc(e.tabela)} · ${esc(gerado)}</footer>
<script>
document.querySelectorAll('.abas button').forEach(function (b) {
  b.addEventListener('click', function () {
    var sec = b.closest('section');
    sec.querySelectorAll('.abas button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    sec.querySelectorAll('.painel').forEach(function (p) { p.hidden = p.getAttribute('data-uf') !== b.getAttribute('data-uf'); });
  });
});
(function () {
  var el = document.getElementById('sim-dados');
  if (!el) return;
  var D = JSON.parse(el.textContent), S = D.S, P = D.P, sel = null;
  var nf = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  var kg = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
  var m = function (x) { return nf.format(x || 0); };
  var esc = function (x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var cep = function (c) { var s = String(c).padStart(8, '0'); return s.slice(0, 5) + '-' + s.slice(5); };
  var dt = function (d) { return d.split('-').reverse().join('/'); };
  var sem = function (x) { return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase(); };
  var dif = function (a, b) { var d = a ? (b - a) / a : 0; if (Math.abs(d) < 0.0005) return '<span>0,0%</span>'; return '<span class="' + (d < 0 ? 'bom' : 'ruim') + '">' + (d > 0 ? '+' : '−') + (Math.abs(d) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%</span>'; };
  var busca = document.getElementById('sim-busca'), lista = document.getElementById('sim-lista'), info = document.getElementById('sim-info'), det = document.getElementById('sim-det');
  function filtrar() {
    var q = busca.value.trim().toUpperCase(), dg = q.replace(/\D/g, ''), qs = sem(q);
    var r = !q ? P : P.filter(function (p) {
      return String(p[0]).toUpperCase().indexOf(q) >= 0 || (dg.length >= 3 && (String(p[1]).indexOf(dg) >= 0 || String(p[5]).padStart(8, '0').indexOf(dg) === 0)) || sem(S[p[3]]).indexOf(qs) >= 0 || sem(S[p[6]]).indexOf(qs) >= 0;
    });
    info.textContent = r.length.toLocaleString('pt-BR') + ' pedido(s)' + (r.length > 30 ? ', mostrando os 30 mais recentes' : '') + '. Clique em um para ver o cálculo.';
    lista.innerHTML = r.slice(0, 30).map(function (p) {
      return '<tr data-i="' + P.indexOf(p) + '"' + (p === sel ? ' class="sel"' : '') + '><td>' + esc(p[0]) + '</td><td>' + esc(p[1]) + '</td><td>' + dt(p[2]) + '</td><td>' + esc(S[p[3]]) + ' (' + esc(p[4]) + ')</td><td>' + cep(p[5]) + '</td><td>' + esc(S[p[6]]) + '</td><td class="n">' + kg.format(p[7]) + ' kg</td><td class="n">' + m(p[8]) + '</td><td class="n">' + m(p[9]) + '</td><td class="n">' + m(p[10]) + '</td><td class="n">' + dif(p[9], p[10]) + '</td></tr>';
    }).join('');
  }
  function mostrar(p) {
    sel = p;
    var linhas = p[11].map(function (d) {
      return '<tr' + (d[3] ? ' class="muted"' : '') + '><td class="parc' + (d[3] ? '' : ' forte') + '">' + esc(S[d[0]]) + '</td><td class="conta">' + esc(S[d[1]]) + '</td><td class="n">' + (d[3] && !d[2] ? '' : m(d[2])) + '</td></tr>';
    }).join('');
    var dd = p[10] - p[9];
    det.innerHTML = '<div class="sim-grade"><div class="sim-caixa"><h3>Pedido ' + esc(p[0] || '') + '</h3><table><tbody>' +
      [['Nota fiscal', p[1] || '—'], ['Data', dt(p[2])], ['Destino', S[p[3]] + ' (' + p[4] + ') · CEP ' + cep(p[5])], ['Peso', kg.format(p[7]) + ' kg'], ['Valor dos produtos (NF)', m(p[8])]].concat(p[12] != null ? [['Prazo cotado hoje', p[12] + ' dia(s) úteis']] : [], p[13] != null ? [['Prazo pela tabela + manuseio', p[13] + ' dia(s) úteis']] : [], p[14] != null ? [['Prazo prometido ao cliente', p[14] + ' dia(s) úteis']] : [], p[14] != null ? [['Entrega hoje', p[15] == null ? 'ainda não entregue' : p[15] > 0 ? p[15] + ' dia(s) úteis de atraso' : p[15] < 0 ? -p[15] + ' dia(s) úteis antes do prometido' : 'no dia prometido']] : []).map(function (r) { return '<tr><td class="muted">' + esc(r[0]) + '</td><td class="n">' + esc(r[1]) + '</td></tr>'; }).join('') +
      '</tbody></table><h4>Custo atual</h4><div class="sim-atual">' + m(p[9]) + '</div><div class="muted">com ' + esc(S[p[6]]) + '. Cotação registrada no pedido, já com as taxas e impostos cobrados.</div></div>' +
      '<div class="sim-caixa"><h3>Cálculo pela ' + esc(${JSON.stringify(e.tabela)}) + '</h3><table><thead><tr><th>Parcela</th><th>Como foi calculada</th><th class="n">Valor</th></tr></thead><tbody>' + linhas +
      '<tr class="tot"><td>Total pela tabela</td><td></td><td class="n">' + m(p[10]) + '</td></tr>' +
      '<tr class="tot"><td>Diferença para o custo atual</td><td class="conta">' + (dd > 0.004 ? 'a tabela sai mais cara' : dd < -0.004 ? 'a tabela sai mais barata' : 'mesmo valor') + ' (' + dif(p[9], p[10]) + ')</td><td class="n">' + m(dd) + '</td></tr></tbody></table></div></div>';
    filtrar();
  }
  busca.addEventListener('input', filtrar);
  lista.addEventListener('click', function (ev) { var tr = ev.target.closest('tr[data-i]'); if (tr) mostrar(P[+tr.getAttribute('data-i')]); });
  filtrar();
})();
</script>
</body>
</html>
`
}

/** Baixa o relatório como arquivo .html. */
export async function baixarHtmlEstudo(e: Estudo, x: Omit<ExtrasRelatorio, 'logo'>) {
  let logo: string | undefined
  try {
    const blob = await (await fetch('/logo-multimoveis.png')).blob()
    if (blob.type.startsWith('image/'))
      logo = await new Promise<string>((ok, falha) => {
        const r = new FileReader()
        r.onload = () => ok(String(r.result))
        r.onerror = () => falha(r.error)
        r.readAsDataURL(blob)
      })
  } catch {
    // Sem logo, o cabeçalho mostra o nome.
  }
  const nome = `Competitividade - ${e.tabela} - ${e.opcoes.origem}.html`.replace(/[\\/:*?"<>|]+/g, '_')
  const url = URL.createObjectURL(new Blob([htmlEstudo(e, { ...x, logo })], { type: 'text/html' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return nome
}
