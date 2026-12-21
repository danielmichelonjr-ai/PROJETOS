// Cobertura das tabelas de frete: quais municípios do Brasil caem (ou não) nas faixas de CEP das tabelas vigentes,
// no geral e por origem de coleta (Matriz e filiais).
import type { LinhaCidade } from './cidades'
import type { TabelaLida } from './leilao'
import { FILIAIS, filialDoMetodo, type Filial } from './prazosManuseio'

type Faixa = [number, number]

/** Junta as faixas de CEP (ordenadas e sem sobreposição) para medir cobertura rápido. */
function unir(faixas: Faixa[]): Faixa[] {
  const ord = faixas.filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0])
  const out: Faixa[] = []
  for (const [a, b] of ord) {
    const u = out[out.length - 1]
    if (u && a <= u[1] + 1) u[1] = Math.max(u[1], b)
    else out.push([a, b])
  }
  return out
}

/** Quantos CEPs de [a, b] estão dentro das faixas unidas. */
function cobertos(faixas: Faixa[], a: number, b: number): number {
  let lo = 0
  let hi = faixas.length - 1
  let i = faixas.length
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (faixas[m][1] >= a) (i = m), (hi = m - 1)
    else lo = m + 1
  }
  let n = 0
  for (; i < faixas.length && faixas[i][0] <= b; i++) n += Math.min(b, faixas[i][1]) - Math.max(a, faixas[i][0]) + 1
  return n
}

/** Partes de [a, b] que estão dentro e fora das faixas unidas. */
function partes(faixas: Faixa[], a: number, b: number): { dentro: Faixa[]; fora: Faixa[] } {
  const dentro: Faixa[] = []
  const fora: Faixa[] = []
  let cur = a
  for (const [x, y] of faixas) {
    if (y < a) continue
    if (x > b) break
    if (x > cur) fora.push([cur, Math.min(b, x - 1)])
    const i = Math.max(cur, x)
    const f = Math.min(b, y)
    if (f >= i) dentro.push([i, f])
    cur = Math.max(cur, f + 1)
    if (cur > b) break
  }
  if (cur <= b) fora.push([cur, b])
  return { dentro, fora }
}

export interface CidadeCobertura {
  uf: string
  cidade: string
  faixas: Faixa[]
  /** Fração das faixas de CEP do município que cai em alguma tabela (0 a 1). */
  pct: number
  /** Partes da faixa do município que estão em alguma tabela. */
  naTabela: Faixa[]
  /** Partes da faixa do município que nenhuma tabela atende. */
  faltando: Faixa[]
  /** Métodos que atendem ao menos parte do município. */
  metodos: string[]
}

export type Situacao = 'coberta' | 'parcial' | 'descoberta'
export const situacao = (c: CidadeCobertura): Situacao => (c.pct >= 0.9999 ? 'coberta' : c.pct > 0 ? 'parcial' : 'descoberta')

export interface ResumoUf {
  uf: string
  total: number
  cobertas: number
  parciais: number
  descobertas: number
}

export interface CoberturaOrigem {
  origem: Filial | 'Todas as origens'
  metodos: string[]
  /** Estados que aparecem nas tabelas dessa origem (no geral, o Brasil inteiro). */
  ufs: string[]
  cidades: CidadeCobertura[]
  porUf: ResumoUf[]
  total: number
  cobertas: number
  parciais: number
  descobertas: number
}

function analisar(origem: CoberturaOrigem['origem'], lidas: TabelaLida[], municipios: Map<string, { uf: string; cidade: string; faixas: Faixa[] }>, brasil: boolean): CoberturaOrigem {
  const comTabela = lidas.filter((l) => l.lida)
  const porMetodo = comTabela.map((l) => ({ nome: l.metodo.metodo, faixas: unir(l.lida!.linhas.map((x) => [x.cepi, x.cepf] as Faixa)) }))
  const todas = unir(porMetodo.flatMap((m) => m.faixas))
  const ufsTabelas = new Set(comTabela.flatMap((l) => l.lida!.ufs))
  const cidades: CidadeCobertura[] = []
  for (const m of municipios.values()) {
    if (!brasil && !ufsTabelas.has(m.uf)) continue
    const total = m.faixas.reduce((s, [a, b]) => s + b - a + 1, 0)
    const cob = m.faixas.reduce((s, [a, b]) => s + cobertos(todas, a, b), 0)
    const metodos = porMetodo.filter((p) => m.faixas.some(([a, b]) => cobertos(p.faixas, a, b) > 0)).map((p) => p.nome)
    const pts = m.faixas.map(([a, b]) => partes(todas, a, b))
    cidades.push({ uf: m.uf, cidade: m.cidade, faixas: m.faixas, pct: total ? cob / total : 0, naTabela: pts.flatMap((p) => p.dentro), faltando: pts.flatMap((p) => p.fora), metodos })
  }
  const porUfMap = new Map<string, ResumoUf>()
  for (const c of cidades) {
    const r = porUfMap.get(c.uf) ?? { uf: c.uf, total: 0, cobertas: 0, parciais: 0, descobertas: 0 }
    r.total++
    const s = situacao(c)
    if (s === 'coberta') r.cobertas++
    else if (s === 'parcial') r.parciais++
    else r.descobertas++
    porUfMap.set(c.uf, r)
  }
  const porUf = [...porUfMap.values()].sort((a, b) => a.uf.localeCompare(b.uf))
  const soma = (k: keyof Omit<ResumoUf, 'uf'>) => porUf.reduce((s, r) => s + r[k], 0)
  return {
    origem,
    metodos: comTabela.map((l) => l.metodo.metodo).sort(),
    ufs: porUf.map((r) => r.uf),
    cidades,
    porUf,
    total: soma('total'),
    cobertas: soma('cobertas'),
    parciais: soma('parciais'),
    descobertas: soma('descobertas'),
  }
}

/** Cobertura geral (Brasil inteiro) e de cada origem (só os estados que as tabelas da origem atendem). */
export function coberturaPorOrigem(lidas: TabelaLida[], base: LinhaCidade[]): CoberturaOrigem[] {
  const municipios = new Map<string, { uf: string; cidade: string; faixas: Faixa[] }>()
  for (const [uf, cidade, a, b] of base) {
    const k = `${uf}|${cidade}`
    const m = municipios.get(k) ?? { uf, cidade, faixas: [] }
    m.faixas.push([a, b])
    municipios.set(k, m)
  }
  const out = [analisar('Todas as origens', lidas, municipios, true)]
  for (const f of FILIAIS) {
    const daOrigem = lidas.filter((l) => filialDoMetodo(l.metodo.metodo_id) === f)
    if (daOrigem.some((l) => l.lida)) out.push(analisar(f, daOrigem, municipios, false))
  }
  return out
}
