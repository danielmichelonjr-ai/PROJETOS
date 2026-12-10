// Estudo de competitividade: recota pela tabela da transportadora em análise os pedidos reais do período
// que saíram da mesma origem para as praças que ela atende, e compara com o custo que tivemos.
import { P, type BasePedidos } from './pedidosBase'
import { aliquotaIcms, simularFrete, type TabelaIntelipost } from './tabelaIntelipost'

export interface OpcoesEstudo {
  origem: string
  ufOrigem: string
  /** Alíquota única de ICMS; null usa a regra 12%/7% por UF. Só vale quando a tabela não inclui ICMS. */
  icmsFixo: number | null
  de: string
  ate: string
  /** Dias úteis de manuseio somados ao prazo da tabela (o prazo cotado da base já vem com o manuseio). */
  manuseio?: number
}

export interface Soma {
  n: number
  atual: number
  sim: number
  valor: number
  cobrado: number
  peso: number
  /** Pedidos em que a tabela em análise sairia mais barata. */
  ganha: number
  // ---- Prazo (só em bases "frete x pedido"; tudo em dias úteis) ----
  /** Pedidos com prazo cotado atual e prazo na tabela: soma dos dois e quantos a tabela é mais rápida / igual. */
  pc: number
  cot: number
  tab: number
  rapida: number
  igual: number
  /** Custo × prazo: [mais barata e no mesmo prazo ou mais rápida, mais barata e mais lenta, mais cara e mais rápida/igual, mais cara e mais lenta]. */
  quad: [number, number, number, number]
  /** Pedidos já entregues: quantos no prazo prometido, quantos atrasaram, dias de atraso (só dos atrasados) e soma do atraso (negativo = antes). */
  ne: number
  noPrazo: number
  atrasados: number
  diasAtraso: number
  saldo: number
  /** Prazo prometido ao cliente (dias úteis), nos pedidos com prazo. */
  prom: number
  nprom: number
}

export interface PorTransportadora extends Soma {
  nome: string
}

export interface PorCidade extends Soma {
  cidade: string
  uf: string
  transp: PorTransportadora[]
  faixas: Soma[]
}

export interface PedidoEstudo {
  i: number
  /** Número do pedido no HUB e da nota (vazios em bases antigas). */
  pedido: string
  nota: string
  dia: string
  cidade: string
  uf: string
  cep: number
  transp: string
  peso: number
  valor: number
  cobrado: number
  atual: number
  sim: number
  faixa: number
  /** Índice da linha da tabela (faixa de CEP) que atendeu o pedido. */
  linha: number
  /** Prazos em dias úteis: cotado pela transportadora atual, prometido ao cliente, da tabela (null se ela não informa) e atraso vs prometido (null = não entregue). */
  prazoCot: number | null
  prazoProm: number | null
  prazoTab: number | null
  atraso: number | null
  itens: number
  sku: string
}

export interface Estudo {
  opcoes: OpcoesEstudo
  tabela: string
  total: Soma
  /** Pedidos da mesma origem fora da área da tabela, e pedidos na área que saíram de outras origens. */
  foraDaArea: number
  outrasOrigens: number
  porUf: (Soma & { uf: string })[]
  cidades: PorCidade[]
  transportadoras: (PorTransportadora & { faixas: Soma[] })[]
  faixas: Soma[]
  /** Por faixa de CEP da tabela: mostra bairros/regiões dentro de uma mesma cidade. */
  faixasCep: (Soma & { cepi: number; cepf: number; cidade: string })[]
  pedidos: PedidoEstudo[]
  /** Transportadoras atuais que são a própria transportadora em análise (ex.: "Formato Transportes Ltda" no ERP para a tabela "FORMATO TRANSPORTES"). */
  propria: string[]
  /** Pedidos da comparação que ela mesma já transporta hoje. */
  totalPropria: Soma
  /** A base tem prazos (exportação "frete x pedido") e a tabela informa prazo. */
  temPrazoBase: boolean
  temPrazoTabela: boolean
  /** Pedidos com mais de um item. */
  multiItens: Soma
}

// Palavras genéricas que não identificam a transportadora.
const GENERICAS = new Set(['transportes', 'transporte', 'transportadora', 'transp', 'trans', 'ltda', 'me', 'epp', 'eireli', 'sa', 'logistica', 'log', 'cargas', 'carga', 'express', 'expresso', 'standard', 'filial', 'matriz', 'sp', 'rj', 'mg', 'pe', 'de', 'da', 'do', 'e', 'cia', 'tabela', 'ceps', 'ecommerce'])
const chaveNome = (s: string) =>
  s
    .split(' - ')[0]
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 3 && !GENERICAS.has(p))[0] ?? ''

/** Se a transportadora atual (nome do ERP) é a mesma da tabela em análise. */
export function mesmaTransportadora(tabela: string, transp: string): boolean {
  const a = chaveNome(tabela)
  return !!a && a === chaveNome(transp)
}

export const FAIXAS_PESO: [number, number][] = [
  [0, 20],
  [20, 40],
  [40, 60],
  [60, 70],
  [70, 90],
  [90, 120],
  [120, 160],
  [160, 200],
  [200, Infinity],
]
export const rotuloFaixa = (i: number) => {
  const [a, b] = FAIXAS_PESO[i]
  return b === Infinity ? `acima de ${a} kg` : `${a}–${b} kg`
}
export const faixaDoPeso = (p: number) => {
  const i = FAIXAS_PESO.findIndex(([, b]) => p <= b)
  return i < 0 ? FAIXAS_PESO.length - 1 : i
}

export const soma = (): Soma => ({
  n: 0, atual: 0, sim: 0, valor: 0, cobrado: 0, peso: 0, ganha: 0,
  pc: 0, cot: 0, tab: 0, rapida: 0, igual: 0, quad: [0, 0, 0, 0], ne: 0, noPrazo: 0, atrasados: 0, diasAtraso: 0, saldo: 0, prom: 0, nprom: 0,
})
function somar(s: Soma, p: PedidoEstudo) {
  s.n++
  s.atual += p.atual
  s.sim += p.sim
  s.valor += p.valor
  s.cobrado += p.cobrado
  s.peso += p.peso
  if (p.sim < p.atual) s.ganha++
  if (p.prazoCot != null && p.prazoTab != null) {
    s.pc++
    s.cot += p.prazoCot
    s.tab += p.prazoTab
    if (p.prazoTab < p.prazoCot) s.rapida++
    else if (p.prazoTab === p.prazoCot) s.igual++
    s.quad[(p.sim < p.atual ? 0 : 2) + (p.prazoTab <= p.prazoCot ? 0 : 1)]++
  }
  if (p.prazoProm != null) (s.prom += p.prazoProm), s.nprom++
  if (p.atraso != null) {
    s.ne++
    s.saldo += p.atraso
    if (p.atraso > 0) s.atrasados++, (s.diasAtraso += p.atraso)
    else s.noPrazo++
  }
}
/** Soma b em a (todas as contas, inclusive as de prazo). */
export function acumular(a: Soma, b: Soma) {
  for (const k of Object.keys(a) as (keyof Soma)[]) {
    if (k === 'quad') for (let i = 0; i < 4; i++) a.quad[i] += b.quad[i]
    else (a[k] as number) += b[k] as number
  }
}

// ---- Leituras de prazo (dias úteis) ----
/** Prazo médio cotado hoje e prazo médio da tabela nos mesmos pedidos. */
export const prazoCotMedio = (s: Soma) => (s.pc ? s.cot / s.pc : 0)
export const prazoTabMedio = (s: Soma) => (s.pc ? s.tab / s.pc : 0)
/** Diferença média de prazo da tabela: negativo = mais rápida. */
export const difPrazo = (s: Soma) => (s.pc ? (s.tab - s.cot) / s.pc : 0)
/** Entregas no prazo prometido ao cliente (só pedidos já entregues). */
export const pctNoPrazo = (s: Soma) => (s.ne ? s.noPrazo / s.ne : 0)
export const atrasoMedio = (s: Soma) => (s.atrasados ? s.diasAtraso / s.atrasados : 0)

/** Diferença da tabela em análise sobre o custo atual: negativo = mais barata. */
export const dif = (s: Pick<Soma, 'atual' | 'sim'>) => (s.atual > 0 ? (s.sim - s.atual) / s.atual : 0)

export type Classe = 'muito' | 'boa' | 'perto' | 'ruim'
export const classe = (d: number): Classe => (d <= -0.1 ? 'muito' : d < 0 ? 'boa' : d <= 0.1 ? 'perto' : 'ruim')
export const ROTULO_CLASSE: Record<Classe, string> = {
  muito: 'Muito competitiva',
  boa: 'Competitiva',
  perto: 'Até 10% acima',
  ruim: 'Precisa melhorar',
}

export function estudar(base: BasePedidos, tabela: TabelaIntelipost, opcoes: OpcoesEstudo): Estudo {
  const { dic } = base
  const iOrigem = dic.origens.indexOf(opcoes.origem)
  const total = soma()
  const pedidos: PedidoEstudo[] = []
  let foraDaArea = 0
  let outrasOrigens = 0
  const cobre = (cep: number) => {
    // Mesma busca da simulação, sem calcular nada.
    const L = tabela.linhas
    let lo = 0
    let hi = L.length - 1
    let k = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (L[m].cepi <= cep) (k = m), (lo = m + 1)
      else hi = m - 1
    }
    for (let j = k; j >= 0 && j > k - 50; j--) if (L[j].cepf >= cep) return true
    return false
  }
  base.pedidos.forEach((p, i) => {
    const dia = dic.dias[p[P.dia]]
    if ((opcoes.de && dia < opcoes.de) || (opcoes.ate && dia > opcoes.ate)) return
    if (p[P.origem] !== iOrigem) {
      if (cobre(p[P.cep])) outrasOrigens++
      return
    }
    const icms = opcoes.icmsFixo ?? aliquotaIcms(opcoes.ufOrigem, p[P.uf])
    const s = simularFrete(tabela, p[P.cep], p[P.peso], p[P.valor], icms)
    if (!s) {
      foraDaArea++
      return
    }
    const pe: PedidoEstudo = {
      i,
      pedido: p[P.pedido] ?? '',
      nota: p[P.nota] ?? '',
      dia,
      cidade: dic.cidades[p[P.cidade]],
      uf: p[P.uf],
      cep: p[P.cep],
      transp: dic.transp[p[P.transp]],
      peso: p[P.peso],
      valor: p[P.valor],
      cobrado: p[P.frete],
      atual: p[P.custo],
      sim: s.total,
      faixa: faixaDoPeso(p[P.peso]),
      linha: tabela.linhas.indexOf(s.linha),
      prazoCot: p[P.prazoCot] ?? null,
      prazoProm: p[P.prazoProm] ?? null,
      prazoTab: s.prazo > 0 ? s.prazo + (opcoes.manuseio ?? 0) : null,
      atraso: p[P.atraso] ?? null,
      itens: p[P.itens] ?? 1,
      sku: p[P.sku] != null ? dic.skus?.[p[P.sku]!] ?? '' : '',
    }
    pedidos.push(pe)
    somar(total, pe)
  })

  const porUf = new Map<string, Soma & { uf: string }>()
  const porCidade = new Map<string, PorCidade>()
  const porTransp = new Map<string, PorTransportadora & { faixas: Soma[] }>()
  const faixas = FAIXAS_PESO.map(soma)
  const porLinha = new Map<number, Soma & { cepi: number; cepf: number; cidade: string }>()
  for (const p of pedidos) {
    if (!porLinha.has(p.linha)) {
      const l = tabela.linhas[p.linha]
      porLinha.set(p.linha, { ...soma(), cepi: l.cepi, cepf: l.cepf, cidade: l.cidade })
    }
    somar(porLinha.get(p.linha)!, p)
    if (!porUf.has(p.uf)) porUf.set(p.uf, { ...soma(), uf: p.uf })
    somar(porUf.get(p.uf)!, p)
    const kc = `${p.cidade}|${p.uf}`
    if (!porCidade.has(kc)) porCidade.set(kc, { ...soma(), cidade: p.cidade, uf: p.uf, transp: [], faixas: FAIXAS_PESO.map(soma) })
    const c = porCidade.get(kc)!
    somar(c, p)
    somar(c.faixas[p.faixa], p)
    let ct = c.transp.find((t) => t.nome === p.transp)
    if (!ct) c.transp.push((ct = { ...soma(), nome: p.transp }))
    somar(ct, p)
    if (!porTransp.has(p.transp)) porTransp.set(p.transp, { ...soma(), nome: p.transp, faixas: FAIXAS_PESO.map(soma) })
    const t = porTransp.get(p.transp)!
    somar(t, p)
    somar(t.faixas[p.faixa], p)
    somar(faixas[p.faixa], p)
  }
  const propria = [...porTransp.keys()].filter((n) => mesmaTransportadora(tabela.nome, n))
  const totalPropria = soma()
  for (const n of propria) {
    const x = porTransp.get(n)!
    acumular(totalPropria, x)
  }
  const multiItens = soma()
  for (const p of pedidos) if (p.itens > 1) somar(multiItens, p)
  const cidades = [...porCidade.values()].sort((a, b) => b.n - a.n)
  for (const c of cidades) c.transp.sort((a, b) => b.n - a.n)
  return {
    opcoes,
    tabela: tabela.nome,
    total,
    foraDaArea,
    outrasOrigens,
    porUf: [...porUf.values()].sort((a, b) => b.n - a.n),
    cidades,
    transportadoras: [...porTransp.values()].sort((a, b) => b.n - a.n),
    faixas,
    faixasCep: [...porLinha.values()].sort((a, b) => b.n - a.n),
    pedidos,
    propria,
    totalPropria,
    temPrazoBase: total.ne > 0 || total.nprom > 0,
    temPrazoTabela: total.pc > 0,
    multiItens,
  }
}

/** Faixas de peso de um estado (ou de todos, com uf vazio): total por faixa e por transportadora atual, das que mais têm pedidos. */
export function faixasDoEstado(e: Estudo, uf: string) {
  const faixas = FAIXAS_PESO.map(soma)
  const porTransp = new Map<string, Soma & { nome: string; faixas: Soma[] }>()
  const total = soma()
  for (const p of e.pedidos) {
    if (uf && p.uf !== uf) continue
    somar(total, p)
    somar(faixas[p.faixa], p)
    if (!porTransp.has(p.transp)) porTransp.set(p.transp, { ...soma(), nome: p.transp, faixas: FAIXAS_PESO.map(soma) })
    const t = porTransp.get(p.transp)!
    somar(t, p)
    somar(t.faixas[p.faixa], p)
  }
  return { total, faixas, transportadoras: [...porTransp.values()].sort((a, b) => b.n - a.n) }
}

/** As N cidades com mais pedidos de cada UF. */
export function topCidadesPorUf(e: Estudo, n = 20): Map<string, PorCidade[]> {
  const m = new Map<string, PorCidade[]>()
  for (const c of e.cidades) {
    const l = m.get(c.uf) ?? []
    if (l.length < n) l.push(c)
    m.set(c.uf, l)
  }
  return m
}

const mediaDe = (v: number, n: number) => (n ? v / n : 0)

/** Transportadora atual mais barata na cidade (com pedidos suficientes para a média valer). */
export function melhorAtual(c: PorCidade) {
  const minimo = Math.max(3, Math.round(c.n * 0.05))
  const cand = c.transp.filter((t) => t.n >= minimo)
  return (cand.length ? cand : c.transp).reduce((m, t) => (mediaDe(t.atual, t.n) < mediaDe(m.atual, m.n) ? t : m))
}

/** "Vm Transportes (Tempo Justo ...)" vira "Vm Transportes"; razões sociais longas são cortadas. */
export const nomeCurto = (s: string) => {
  const t = s.replace(/\s*\(.*$/, '').trim() || s
  return t.length > 28 ? t.slice(0, 26) + '…' : t
}
