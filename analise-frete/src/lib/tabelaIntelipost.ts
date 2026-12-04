// Lê uma tabela de frete no modelo oficial da Intelipost e calcula o frete de um pedido com ela,
// do mesmo jeito que a Intelipost cotaria: faixa de peso (ou excedente), mínimo, ad valorem, taxas e ICMS.
import { ufDoCep } from './cep'
import type { Celula } from './planilha'

export interface LinhaTabela {
  uf: string
  cidade: string
  cepi: number
  cepf: number
  prazo: number
  minimo: number
  /** Preço de cada faixa de peso, na ordem de `pesos` (NaN quando vazio). */
  precos: number[]
  /** Demais colunas preenchidas, pelo nome do cabeçalho. */
  v: Record<string, number>
}

export interface TabelaIntelipost {
  nome: string
  arquivo: string
  icmsIncluso: boolean | null
  cepOrigem: [number, number] | null
  pesos: number[]
  linhas: LinhaTabela[]
  ufs: string[]
  /** Colunas preenchidas que o simulador não considera (variações). */
  ignoradas: string[]
}

const norm = (c: Celula | undefined) => String(c ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
const n = (c: Celula | undefined) => {
  if (c === null || c === undefined || c === '') return NaN
  if (typeof c === 'number') return c
  const t = String(c).replace(/R\$|%/g, '').trim()
  return parseFloat(/,/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t)
}

/**
 * Nome padronizado da coluna. Aceita também o modelo antigo da Intelipost (planilha "2.5"), que escreve
 * "GRIS(%)", "TAS VALOR FIXO", "FRETE TOTAL MÍNIMO", "PRAZO(DIAS ÚTEIS)", "PEDÁGIO FRAÇÃO A CADA x KG" etc.
 */
function canon(c: string): string {
  let s = c.replace(/\s*\(\s*/g, ' (').replace(/\s*\)/g, ')').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim()
  if (/^PRAZO\b/.test(s)) return 'PRAZO'
  if (/^(FRETE TOTAL MÍNIMO|FRETE MÍNIMO TOTAL|VALOR MÍNIMO)$/.test(s)) return 'VALOR MÍNIMO DO FRETE'
  if (/^FRETE VALOR SOBRE A NOTA/.test(s)) return 'FRETE VALOR (%)'
  if (/^OUTRA TAXA/.test(s) && /ACIMA DE 200 ?KG/.test(s)) return 'OUTRA TAXA FIXO ACIMA DE 200 KG'
  if (/^OUTRA TAXA \(POR CTE\)$/.test(s)) return 'OUTRA TAXA FIXO'
  const fr = s.match(/^(PEDÁGIO|CTE|OUTRA TAXA|EMEX) FRAÇÃO A CADA X (100 ?)?KG$/)
  if (fr) {
    if (fr[2]) return `${fr[1]} POR 100 KG`
    return fr[1] === 'OUTRA TAXA' ? 'FAIXA DE PESO (KG) DA OUTRA TAXA FIXO' : `FAIXA DE PESO (KG) DO ${fr[1]} FIXO`
  }
  s = s.replace(/ VALOR FIXO$/, ' FIXO')
  return s
}

/** Colunas que o simulador usa; as demais preenchidas viram aviso (para nada ser ignorado em silêncio). */
const CONHECIDAS = new Set<string>([
  'VALOR EXCEDENTE', 'FRETE VALOR (%)', 'VALOR POR KG', '% SOBRE A NF', 'FRETE MÍNIMO', 'PEDÁGIO POR 100 KG', 'OUTRA TAXA FIXO ACIMA DE 200 KG',
])

export function lerTabelaIntelipost(linhas: Celula[][], arquivo: string): TabelaIntelipost {
  const h = linhas.slice(0, 30).findIndex((l) => (l ?? []).map(norm).includes('CEPI') && (l ?? []).map(norm).includes('CEPF'))
  if (h < 0) throw new Error(`${arquivo} não parece uma tabela no modelo Intelipost (não achei as colunas CEPI e CEPF).`)
  const cab = linhas[h].map((c) => canon(norm(c)))
  const col = (nome: string) => cab.indexOf(nome)
  const [cUf, cI, cF, cPrazo, cMin, cExc] = ['UF', 'CEPI', 'CEPF', 'PRAZO', 'VALOR MÍNIMO DO FRETE', 'VALOR EXCEDENTE'].map(col)
  // No modelo antigo o nome da cidade fica na coluna REGIÃO.
  const cCid = col('CIDADE') >= 0 ? col('CIDADE') : col('REGIÃO')
  // Faixas de peso: cabeçalhos numéricos entre o valor mínimo e o excedente.
  const colsPeso: [number, number][] = []
  for (let i = Math.max(cMin, cF) + 1; i < (cExc > 0 ? cExc : cab.length); i++) {
    const p = n(linhas[h][i])
    if (p > 0) colsPeso.push([i, p])
  }
  colsPeso.sort((a, b) => a[1] - b[1])
  // Colunas repetidas (as de "faixa" do modelo antigo) valem só na primeira ocorrência.
  const outras = cab
    .map((c, i) => [c, i] as const)
    .filter(([c, i]) => c && i > Math.max(cPrazo, cF) && !colsPeso.some(([j]) => j === i) && i !== cMin && cab.indexOf(c) === i)

  // Parâmetros na coluna A: rótulo numa linha, valor na de baixo.
  const param = (re: RegExp) => {
    // Na linha do cabeçalho só vale rótulo curto (modelo antigo: "ICMS Incluso?(S/N)" em A); no modelo novo a A4 tem um texto longo de instruções.
    for (let r = h; r < Math.min(linhas.length, h + 60); r++) {
      const t = norm(linhas[r]?.[0])
      if (re.test(t) && (r > h || t.length <= 40)) return linhas[r + 1]?.[0]
    }
    return undefined
  }
  const icms = norm(param(/ICMS/))
  const oi = n(param(/CEP ORIGEM INICIAL/))
  const of = n(param(/CEP ORIGEM FINAL/))

  const out: LinhaTabela[] = []
  const ignoradas = new Set<string>()
  for (const l of linhas.slice(h + 1)) {
    const cepi = n(l?.[cI])
    const cepf = n(l?.[cF])
    if (!(cepi >= 0 && cepf >= cepi) || !l) continue
    const v: Record<string, number> = {}
    for (const [c, i] of outras) {
      const x = n(l[i])
      if (Number.isFinite(x) && x !== 0) {
        v[c] = x
        if (/VARIAÇÃO/.test(c) || !CONHECIDAS.has(c)) ignoradas.add(c)
      } else if (typeof l[i] === 'string' && /VARIAÇÃO/.test(c) && String(l[i]).trim()) ignoradas.add(c)
    }
    // Pedágio informado "a cada 100 kg" (modelo antigo): valor por fração de 100 kg.
    if (v['PEDÁGIO POR 100 KG'] && !v['PEDÁGIO FIXO']) {
      v['PEDÁGIO FIXO'] = v['PEDÁGIO POR 100 KG']
      v['FAIXA DE PESO (KG) DO PEDÁGIO FIXO'] = 100
    }
    out.push({
      uf: (cUf >= 0 ? norm(l[cUf]).slice(0, 2) : '') || ufDoCep(String(cepi).padStart(8, '0')),
      cidade: String(l[cCid] ?? '').trim(),
      cepi,
      cepf,
      prazo: n(l[cPrazo]) || 0,
      minimo: n(l[cMin]) || 0,
      precos: colsPeso.map(([i]) => n(l[i])),
      v,
    })
  }
  if (!out.length) throw new Error(`${arquivo}: a tabela não tem nenhuma linha com CEPI e CEPF.`)
  out.sort((a, b) => a.cepi - b.cepi)
  const nome = String(param(/NOME DA TABELA/) ?? '').trim() || arquivo.replace(/\.[^.]+$/, '')
  return {
    nome,
    arquivo,
    icmsIncluso: icms === 'S' ? true : icms === 'N' ? false : null,
    cepOrigem: oi >= 0 && of >= oi ? [oi, of] : null,
    pesos: colsPeso.map(([, p]) => p),
    linhas: out,
    ufs: [...new Set(out.map((l) => l.uf).filter(Boolean))].sort(),
    ignoradas: [...ignoradas],
  }
}

/** Linha da tabela que atende o CEP (busca binária pelo CEP inicial). */
export function linhaDoCep(t: TabelaIntelipost, cep: number): LinhaTabela | null {
  const L = t.linhas
  let lo = 0
  let hi = L.length - 1
  let i = -1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (L[m].cepi <= cep) (i = m), (lo = m + 1)
    else hi = m - 1
  }
  // Faixas podem se sobrepor: volta enquanto houver alguma que ainda cubra o CEP.
  for (let k = i; k >= 0 && k > i - 50; k--) if (L[k].cepf >= cep) return L[k]
  return null
}

// Taxas do modelo: percentual (sobre a NF ou sobre o frete), valor fixo (por CT-e ou por faixa de peso), mínimo e máximo.
const TAXAS: { nome: string; pct?: string; base?: 'nf' | 'frete'; fixo?: string; faixa?: string; min?: string; max?: string }[] = [
  { nome: 'GRIS', pct: 'GRIS (%)', base: 'nf', fixo: 'GRIS FIXO', min: 'GRIS MÍNIMO', max: 'GRIS MÁXIMO' },
  { nome: 'TAS', fixo: 'TAS FIXO' },
  { nome: 'TRT', pct: 'TRT (%)', base: 'frete', fixo: 'TRT FIXO', min: 'TRT MÍNIMO', max: 'TRT MÁXIMO' },
  { nome: 'TDE', pct: 'TDE (%)', base: 'frete', fixo: 'TDE FIXO', min: 'TDE MÍNIMO', max: 'TDE MÁXIMO' },
  { nome: 'TDA', pct: 'TDA (%)', base: 'frete', fixo: 'TDA FIXO', min: 'TDA MÍNIMO', max: 'TDA MÁXIMO' },
  { nome: 'TSB', pct: 'TSB (%)', base: 'nf', fixo: 'TSB FIXO' },
  { nome: 'SUFRAMA', fixo: 'SUFRAMA FIXO' },
  { nome: 'Seguro fluvial', pct: 'SEGURO FLUVIAL (%)', base: 'nf', fixo: 'SEGURO FLUVIAL FIXO', min: 'SEGURO FLUVIAL MÍNIMO', max: 'SEGURO FLUVIAL MÁXIMO' },
  { nome: 'Pedágio', fixo: 'PEDÁGIO FIXO', faixa: 'FAIXA DE PESO (KG) DO PEDÁGIO FIXO' },
  { nome: 'Coleta', fixo: 'COLETA FIXO' },
  { nome: 'Entrega', fixo: 'ENTREGA FIXO' },
  { nome: 'SECCAT', fixo: 'SECCAT FIXO' },
  { nome: 'Seguro', pct: 'SEGURO (%)', base: 'nf', fixo: 'SEGURO FIXO', min: 'SEGURO MÍNIMO', max: 'SEGURO MÁXIMO' },
  { nome: 'ADEME', pct: 'ADEME (%)', base: 'nf', fixo: 'ADEME FIXO', min: 'ADEME MÍNIMO', max: 'ADEME MÁXIMO' },
  { nome: 'CT-e', pct: 'CTE (%)', base: 'nf', fixo: 'CTE FIXO', faixa: 'FAIXA DE PESO (KG) DO CTE FIXO', min: 'CTE MÍNIMO', max: 'CTE MÁXIMO' },
  { nome: 'Outra taxa', pct: 'OUTRA TAXA (%) - SOBRE A NF', base: 'nf', fixo: 'OUTRA TAXA FIXO', faixa: 'FAIXA DE PESO (KG) DA OUTRA TAXA FIXO', min: 'OUTRA TAXA MÍNIMO', max: 'OUTRA TAXA MÁXIMO' },
]

for (const t of TAXAS) for (const k of [t.pct, t.fixo, t.faixa, t.min, t.max]) if (k) CONHECIDAS.add(k)

export interface FreteSimulado {
  total: number
  frete: number
  adValorem: number
  taxas: number
  icms: number
  prazo: number
  linha: LinhaTabela
}

/** Alíquota de ICMS do frete: 12% dentro do estado; entre estados, 7% de Sul/Sudeste (menos ES) para N/NE/CO/ES, 12% nos demais. */
export function aliquotaIcms(ufOrigem: string, ufDestino: string): number {
  if (!ufOrigem || ufOrigem === ufDestino) return 12
  const sulSudeste = ['SP', 'RJ', 'MG', 'PR', 'SC', 'RS']
  return sulSudeste.includes(ufOrigem) && !sulSudeste.includes(ufDestino) ? 7 : 12
}

const r2 = (x: number) => Math.round(x * 100) / 100

/**
 * Frete do pedido pela tabela, ou null se o CEP não é atendido.
 * `icmsPct` só é somado quando a tabela diz que o ICMS não está incluso (por dentro: total / (1 − alíquota)).
 */
export function simularFrete(t: TabelaIntelipost, cep: number, peso: number, valorNf: number, icmsPct: number): FreteSimulado | null {
  const l = linhaDoCep(t, cep)
  if (!l) return null
  const v = l.v
  // Frete por peso: primeira faixa que comporta o peso; acima da última, excedente por kg.
  let frete = NaN
  for (let i = 0; i < t.pesos.length; i++) {
    if (peso <= t.pesos[i] && Number.isFinite(l.precos[i])) {
      frete = l.precos[i]
      break
    }
  }
  if (!Number.isFinite(frete)) {
    let ult = -1
    for (let i = t.pesos.length - 1; i >= 0; i--) if (Number.isFinite(l.precos[i])) (ult = i), (i = -1)
    if (ult >= 0) frete = l.precos[ult] + Math.max(0, peso - t.pesos[ult]) * (v['VALOR EXCEDENTE'] ?? 0)
  }
  // Sem faixas de peso: tabela por comparação (maior entre valor por kg, % sobre a NF e frete mínimo).
  if (!Number.isFinite(frete)) frete = Math.max((v['VALOR POR KG'] ?? 0) * peso, ((v['% SOBRE A NF'] ?? 0) * valorNf) / 100, v['FRETE MÍNIMO'] ?? 0)
  frete = Math.max(frete, l.minimo)
  const adValorem = ((v['FRETE VALOR (%)'] ?? 0) * valorNf) / 100
  let taxas = 0
  for (const tx of TAXAS) {
    const pct = tx.pct ? v[tx.pct] ?? 0 : 0
    const fixo = tx.fixo ? v[tx.fixo] ?? 0 : 0
    const min = tx.min ? v[tx.min] ?? 0 : 0
    if (!pct && !fixo && !min) continue
    const faixa = tx.faixa ? v[tx.faixa] ?? 0 : 0
    let x = (pct * (tx.base === 'frete' ? frete : valorNf)) / 100 + fixo * (faixa > 0 ? Math.ceil(peso / faixa) : 1)
    if (tx.min && v[tx.min]) x = Math.max(x, v[tx.min])
    if (tx.max && v[tx.max]) x = Math.min(x, v[tx.max])
    taxas += x
  }
  // Taxa cobrada só em pedidos acima de 200 kg (modelo antigo: "OUTRA TAXA VALOR FIXO – acima de 200kg").
  if (peso > 200) taxas += v['OUTRA TAXA FIXO ACIMA DE 200 KG'] ?? 0
  const semIcms = frete + adValorem + taxas
  const total = t.icmsIncluso === false && icmsPct > 0 ? semIcms / (1 - icmsPct / 100) : semIcms
  return { total: r2(total), frete: r2(frete), adValorem: r2(adValorem), taxas: r2(taxas), icms: r2(total - semIcms), prazo: l.prazo, linha: l }
}
