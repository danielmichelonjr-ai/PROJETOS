// Conversor de tabela Intelipost para o modelo de importação de frete da VTEX (loja própria multimoveis.com).
// Cada faixa de CEP da tabela vira uma linha por faixa de peso (em gramas), com o frete total já calculado.
import { aliquotaIcms, simularFrete, type TabelaIntelipost } from './tabelaIntelipost'

export const CABECALHO_VTEX = [
  'ZipCodeStart',
  'ZipCodeEnd',
  'PolygonName',
  'WeightStart',
  'WeightEnd',
  'AbsoluteMoneyCost',
  'PricePercent',
  'PriceByExtraWeight',
  'MaxVolume',
  'TimeCost',
  'Country',
  'MinimumValueInsurance',
]

/** Peso máximo (kg) da tabela VTEX: depois da última faixa da Intelipost, faixas de 200 em 200 kg pelo excedente até aqui. */
export const PESO_MAXIMO_VTEX = 900
export const PASSO_EXTRA_VTEX = 200

/** Colunas G, H e L do modelo, formatadas com 6 casas decimais. */
const COLUNAS_6_CASAS = [6, 7, 11]

/** Limite de linhas de uma aba do Excel 97-2003 (65.536 menos o cabeçalho). */
export const LINHAS_POR_ARQUIVO_XLS = 65535

/** Faixas de peso (kg, limite superior) da tabela VTEX: as da Intelipost e depois +200 kg até 900 kg. */
export function faixasPesoVtex(pesos: number[]): number[] {
  const faixas = [...new Set(pesos.filter((p) => p > 0))].sort((a, b) => a - b)
  let ult = faixas[faixas.length - 1] ?? 0
  while (ult + PASSO_EXTRA_VTEX <= PESO_MAXIMO_VTEX) faixas.push((ult += PASSO_EXTRA_VTEX))
  if (ult < PESO_MAXIMO_VTEX) faixas.push(PESO_MAXIMO_VTEX)
  return faixas
}

/** Valor de nota usado nas taxas em % sobre a NF (ad valorem, GRIS etc.), definido pelo Daniel em 22/12/2026. */
export const NF_REFERENCIA_VTEX = 1000

const r2 = (x: number) => Math.round(x * 100) / 100
const cep8 = (c: number) => String(c).padStart(8, '0')

export interface ConversaoVtex {
  linhas: (string | number)[][]
  faixasCep: number
  faixasPeso: number[]
}

/**
 * Converte a tabela: frete total de cada faixa calculado no peso final dela, com a mesma conta do simulador (faixa ou
 * excedente, mínimo, ad valorem e taxas com nota fixa de R$ 1.000, e ICMS por dentro quando a tabela não traz o ICMS
 * incluso, com a alíquota da origem do método). PricePercent fica 0: as taxas sobre a nota já estão no valor.
 * O prazo é o da tabela somado ao prazo adicional (manuseio) do método, da aba Prazos de Manuseio.
 */
export function converterParaVtex(t: TabelaIntelipost, ufOrigem: string, diasManuseio = 0): ConversaoVtex {
  const faixas = faixasPesoVtex(t.pesos)
  const linhas: (string | number)[][] = []
  for (const l of t.linhas) {
    const icmsPct = aliquotaIcms(ufOrigem, l.uf)
    const prazo = `${Math.max(0, Math.round(l.prazo + diasManuseio))}.00:00:00`
    let inicio = 0
    for (const kg of faixas) {
      const f = simularFrete(t, l.cepi, kg, NF_REFERENCIA_VTEX, icmsPct)
      const fim = Math.round(kg * 1000)
      if (f) linhas.push([cep8(l.cepi), cep8(l.cepf), '', inicio, fim, r2(f.total), 0, 0, 9999999999, prazo, 'BRA', 0])
      inicio = fim + 1
    }
  }
  return { linhas, faixasCep: t.linhas.length, faixasPeso: faixas }
}

/** Baixa a tabela VTEX em Excel 97-2003 (.xls), que é o único formato que a importação da VTEX aceita. Acima de 65.535 linhas, divide em partes. */
export async function baixarXlsVtex(nomeBase: string, nomeAba: string, linhas: (string | number)[][]) {
  const XLSX = await import('xlsx')
  const partes = Math.max(1, Math.ceil(linhas.length / LINHAS_POR_ARQUIVO_XLS))
  for (let p = 0; p < partes; p++) {
    const trecho = linhas.slice(p * LINHAS_POR_ARQUIVO_XLS, (p + 1) * LINHAS_POR_ARQUIVO_XLS)
    const ws = XLSX.utils.aoa_to_sheet([CABECALHO_VTEX, ...trecho])
    // Mesmas casas decimais do modelo da VTEX: PricePercent, PriceByExtraWeight e MinimumValueInsurance com 6 casas.
    for (let r = 1; r <= trecho.length; r++) {
      for (const c of COLUNAS_6_CASAS) {
        const cel = ws[XLSX.utils.encode_cell({ r, c })]
        if (cel) cel.z = '0.000000'
      }
    }
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, nomeAba.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Tabela')
    const buf = XLSX.write(wb, { bookType: 'biff8', type: 'array' })
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.ms-excel' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${nomeBase}${partes > 1 ? ` - parte ${p + 1} de ${partes}` : ''}.xls`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return partes
}
