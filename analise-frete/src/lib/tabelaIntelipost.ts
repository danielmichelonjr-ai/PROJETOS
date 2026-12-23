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
  /** Fator de cubagem (kg/m³) do parâmetro CUBAGEM; 0 ou null quando a tabela não cobra peso cubado. */
  cubagem: number | null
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
  const cub = n(param(/CUBAGEM/))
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
    cubagem: Number.isFinite(cub) ? cub : null,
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

/** Taxa interna de transferência (R$ por kg) das coletas na Filial SP: vai em OUTRA TAXA FIXO, a cada 1 kg. A transportadora não cobra. */
export const TAXA_TRANSFERENCIA_SP = 0.45

/** A "Outra taxa" da linha é a taxa interna de transferência da Filial SP? */
export function ehTaxaTransferencia(v: Record<string, number>): boolean {
  return Math.abs((v['OUTRA TAXA FIXO'] ?? 0) - TAXA_TRANSFERENCIA_SP) < 1e-9 && (v['FAIXA DE PESO (KG) DA OUTRA TAXA FIXO'] ?? 0) === 1 && !v['OUTRA TAXA (%) - SOBRE A NF']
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

/** Nomes das taxas do modelo Intelipost, na ordem do cálculo. */
export const NOMES_TAXAS = TAXAS.map((t) => t.nome)

for (const t of TAXAS) for (const k of [t.pct, t.fixo, t.faixa, t.min, t.max]) if (k) CONHECIDAS.add(k)

/** Uma parcela do cálculo, para conferência: o que é, como foi calculada e quanto deu. */
export interface ItemCalculo {
  item: string
  conta: string
  valor: number
  /** Linhas que só explicam (faixa de CEP, subtotal) e não somam. */
  info?: boolean
}

export interface FreteSimulado {
  total: number
  frete: number
  adValorem: number
  taxas: number
  icms: number
  prazo: number
  linha: LinhaTabela
  /** Parte de `taxas` que é a taxa interna de transferência da Filial SP (custo nosso, a transportadora não cobra). */
  taxaInterna: number
  /** Só com `detalhar`: cada parcela do cálculo. */
  detalhe?: ItemCalculo[]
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
/** Ajustes de uma conta específica (ex.: auditoria de fatura): tirar a gordura do frete peso e deixar taxas de fora. */
export interface AjusteSimulacao {
  /** R$ a tirar do frete peso (gordura que a Multimóveis pôs na tabela e a transportadora não cobra). */
  descontoFretePeso?: number
  /** Taxas da tabela a ignorar, pelo nome (ex.: 'Entrega'). */
  semTaxas?: string[]
}

export function simularFrete(t: TabelaIntelipost, cep: number, peso: number, valorNf: number, icmsPct: number, detalhar = false, ajuste: AjusteSimulacao = {}): FreteSimulado | null {
  const l = linhaDoCep(t, cep)
  if (!l) return null
  const v = l.v
  const d: ItemCalculo[] | undefined = detalhar ? [] : undefined
  const kg = (x: number) => `${x.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`
  const pc = (x: number) => `${x.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`
  d?.push({ item: 'Faixa de CEP da tabela', conta: `${cepTxt(l.cepi)} a ${cepTxt(l.cepf)} · ${l.cidade || '—'} (${l.uf || '—'}) · prazo ${l.prazo || '—'} dia(s)`, valor: 0, info: true })
  // Frete por peso: primeira faixa que comporta o peso; acima da última, excedente por kg.
  let frete = NaN
  let contaFrete = ''
  for (let i = 0; i < t.pesos.length; i++) {
    if (peso <= t.pesos[i] && Number.isFinite(l.precos[i])) {
      frete = l.precos[i]
      contaFrete = `peso ${kg(peso)} cai na faixa até ${kg(t.pesos[i])}`
      break
    }
  }
  if (!Number.isFinite(frete)) {
    let ult = -1
    for (let i = t.pesos.length - 1; i >= 0; i--) if (Number.isFinite(l.precos[i])) (ult = i), (i = -1)
    if (ult >= 0) {
      const exc = v['VALOR EXCEDENTE'] ?? 0
      frete = l.precos[ult] + Math.max(0, peso - t.pesos[ult]) * exc
      contaFrete = `faixa até ${kg(t.pesos[ult])} ${moeda(l.precos[ult])} + excedente ${kg(r2(Math.max(0, peso - t.pesos[ult])))} × ${moeda(exc)}/kg`
    }
  }
  // Sem faixas de peso: tabela por comparação (maior entre valor por kg, % sobre a NF e frete mínimo).
  if (!Number.isFinite(frete)) {
    frete = Math.max((v['VALOR POR KG'] ?? 0) * peso, ((v['% SOBRE A NF'] ?? 0) * valorNf) / 100, v['FRETE MÍNIMO'] ?? 0)
    contaFrete = `maior entre ${kg(peso)} × ${moeda(v['VALOR POR KG'] ?? 0)}/kg, ${pc(v['% SOBRE A NF'] ?? 0)} da NF e mínimo ${moeda(v['FRETE MÍNIMO'] ?? 0)}`
  }
  if (l.minimo > frete) {
    contaFrete += ` = ${moeda(frete)}, abaixo do frete mínimo; vale o mínimo ${moeda(l.minimo)}`
    frete = l.minimo
  }
  if (ajuste.descontoFretePeso) {
    contaFrete += ` = ${moeda(frete)} − ${moeda(ajuste.descontoFretePeso)} de gordura da tabela`
    frete = Math.max(0, frete - ajuste.descontoFretePeso)
  }
  d?.push({ item: 'Frete peso', conta: contaFrete, valor: r2(frete) })
  const adValorem = ((v['FRETE VALOR (%)'] ?? 0) * valorNf) / 100
  if (v['FRETE VALOR (%)']) d?.push({ item: 'Ad valorem (frete valor)', conta: `${pc(v['FRETE VALOR (%)'])} × NF ${moeda(valorNf)}`, valor: r2(adValorem) })
  let taxas = 0
  let taxaInterna = 0
  const interna = ehTaxaTransferencia(v)
  let posTrt = -1
  const calcTaxa = (tx: (typeof TAXAS)[number], baseFrete: number, rotuloFrete: string): { x: number; conta: string } | null => {
    const pct = tx.pct ? v[tx.pct] ?? 0 : 0
    const fixo = tx.fixo ? v[tx.fixo] ?? 0 : 0
    const min = tx.min ? v[tx.min] ?? 0 : 0
    if (!pct && !fixo && !min) return null
    const faixa = tx.faixa ? v[tx.faixa] ?? 0 : 0
    const vezes = faixa > 0 ? Math.ceil(peso / faixa) : 1
    const baseX = tx.base === 'frete' ? baseFrete : valorNf
    let x = (pct * baseX) / 100 + fixo * vezes
    const partes: string[] = []
    if (pct) partes.push(`${pc(pct)} × ${tx.base === 'frete' ? rotuloFrete : 'NF'} ${moeda(baseX)}`)
    if (fixo) partes.push(faixa > 0 ? `${moeda(fixo)} a cada ${kg(faixa)} × ${vezes}` : `${moeda(fixo)} fixo`)
    if (tx.min && v[tx.min] && v[tx.min] > x) (x = v[tx.min]), partes.push(`ficou abaixo do mínimo; vale ${moeda(v[tx.min])}`)
    if (tx.max && v[tx.max] && v[tx.max] < x) (x = v[tx.max]), partes.push(`passou do máximo; vale ${moeda(v[tx.max])}`)
    if (!pct && !fixo) partes.splice(0, partes.length, `valor mínimo ${moeda(min)}`)
    return { x, conta: partes.join(' + ').replace(/ \+ (ficou|passou)/, '; $1') || `mínimo ${moeda(min)}` }
  }
  for (const tx of TAXAS) {
    // TRT (Daniel, 23/12/2026): calculado por último, sobre frete peso + ad valorem + todas as outras taxas.
    if (tx.nome === 'TRT') {
      posTrt = d ? d.length : 0
      continue
    }
    if (ajuste.semTaxas?.includes(tx.nome)) continue
    const r = calcTaxa(tx, frete, 'frete peso')
    if (!r) continue
    taxas += r.x
    if (interna && tx.nome === 'Outra taxa') taxaInterna = r.x
    d?.push({ item: interna && tx.nome === 'Outra taxa' ? 'Outra taxa (transferência interna Filial SP)' : tx.nome, conta: r.conta, valor: r2(r.x) })
  }
  // Taxa cobrada só em pedidos acima de 200 kg (modelo antigo: "OUTRA TAXA VALOR FIXO – acima de 200kg").
  if (peso > 200 && v['OUTRA TAXA FIXO ACIMA DE 200 KG']) {
    taxas += v['OUTRA TAXA FIXO ACIMA DE 200 KG']
    d?.push({ item: 'Outra taxa acima de 200 kg', conta: `${moeda(v['OUTRA TAXA FIXO ACIMA DE 200 KG'])} fixo (pedido com ${kg(peso)})`, valor: r2(v['OUTRA TAXA FIXO ACIMA DE 200 KG']) })
  }
  const trtTx = TAXAS.find((tx) => tx.nome === 'TRT')!
  const baseTrt = frete + adValorem + taxas - taxaInterna
  const trt = calcTaxa(trtTx, baseTrt, 'frete peso + ad valorem + taxas')
  if (trt) {
    taxas += trt.x
    d?.splice(posTrt, 0, { item: 'TRT', conta: trt.conta, valor: r2(trt.x) })
  }
  const semIcms = frete + adValorem + taxas
  const total = t.icmsIncluso === false && icmsPct > 0 ? semIcms / (1 - icmsPct / 100) : semIcms
  if (d) {
    d.push({ item: 'Subtotal sem ICMS', conta: 'frete peso + ad valorem + taxas', valor: r2(semIcms), info: true })
    if (t.icmsIncluso === false && icmsPct > 0) d.push({ item: `ICMS ${pc(icmsPct)} (por dentro)`, conta: `${moeda(semIcms)} ÷ (1 − ${pc(icmsPct)}) − ${moeda(semIcms)}`, valor: r2(total - semIcms) })
    else d.push({ item: 'ICMS', conta: t.icmsIncluso === false ? 'alíquota zero' : t.icmsIncluso ? 'já incluso nos preços da tabela' : 'tabela não informa; preços usados como estão', valor: 0, info: true })
  }
  return { total: r2(total), frete: r2(frete), adValorem: r2(adValorem), taxas: r2(taxas), icms: r2(total - semIcms), prazo: l.prazo, linha: l, taxaInterna: r2(taxaInterna), detalhe: d }
}

const moeda = (x: number) => `R$ ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const cepTxt = (c: number) => {
  const s = String(c).padStart(8, '0')
  return `${s.slice(0, 5)}-${s.slice(5)}`
}
