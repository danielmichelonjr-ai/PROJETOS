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

/** Acréscimo no frete de todas as faixas: em % ou em R$ fixo (só um dos dois de cada vez). */
export interface AjusteVtex {
  tipo: 'pct' | 'fixo'
  valor: number
}

export function aplicarAjuste(total: number, ajuste: AjusteVtex | null): number {
  if (!ajuste || !ajuste.valor) return r2(total)
  return r2(ajuste.tipo === 'pct' ? total * (1 + ajuste.valor / 100) : total + ajuste.valor)
}

export type LinhaVtex = (string | number | null)[]

export interface ConversaoVtex {
  linhas: LinhaVtex[]
  faixasCep: number
  faixasPeso: number[]
  /** Linhas antes de juntar faixas repetidas (CEPs vizinhos com os mesmos valores e pesos vizinhos com o mesmo preço). */
  linhasSemJuntar: number
}

/**
 * Converte a tabela: frete total de cada faixa calculado no peso final dela, com a mesma conta do simulador (faixa ou
 * excedente, mínimo, ad valorem e taxas com nota fixa de R$ 1.000, e ICMS por dentro quando a tabela não traz o ICMS
 * incluso, com a alíquota da origem do método). PricePercent fica 0: as taxas sobre a nota já estão no valor.
 * `ajuste` soma um acréscimo em % ou em R$ fixo ao frete de cada faixa.
 * O prazo é o da tabela somado ao prazo adicional (manuseio) do método, da aba Prazos de Manuseio.
 *
 * Para caber no limite de 10 MB da importação da VTEX, junta sem perder informação: faixas de peso seguidas com o mesmo
 * preço viram uma só, e faixas de CEP seguidas (sem buraco entre elas) com o mesmo prazo e os mesmos preços viram uma só.
 */
export function converterParaVtex(t: TabelaIntelipost, ufOrigem: string, diasManuseio = 0, ajuste: AjusteVtex | null = null): ConversaoVtex {
  const faixas = faixasPesoVtex(t.pesos)
  // Cada faixa de CEP vira uma lista de [peso inicial, peso final, preço] já com pesos iguais juntados.
  const grupos: { cepi: number; cepf: number; prazo: string; pesos: [number, number, number][]; chave: string }[] = []
  let linhasSemJuntar = 0
  for (const l of t.linhas) {
    const icmsPct = aliquotaIcms(ufOrigem, l.uf)
    const prazo = `${Math.max(0, Math.round(l.prazo + diasManuseio))}.00:00:00`
    const pesos: [number, number, number][] = []
    let inicio = 0
    for (const kg of faixas) {
      const f = simularFrete(t, l.cepi, kg, NF_REFERENCIA_VTEX, icmsPct)
      const fim = Math.round(kg * 1000)
      if (f) {
        linhasSemJuntar++
        const preco = aplicarAjuste(f.total, ajuste)
        const ult = pesos[pesos.length - 1]
        if (ult && ult[2] === preco && ult[1] + 1 === inicio) ult[1] = fim
        else pesos.push([inicio, fim, preco])
      }
      inicio = fim + 1
    }
    if (!pesos.length) continue
    const chave = `${prazo}|${pesos.map((p) => p.join(',')).join(';')}`
    const ant = grupos[grupos.length - 1]
    if (ant && ant.chave === chave && ant.cepf + 1 === l.cepi) ant.cepf = l.cepf
    else grupos.push({ cepi: l.cepi, cepf: l.cepf, prazo, pesos, chave })
  }
  const linhas: LinhaVtex[] = []
  for (const g of grupos)
    for (const [ini, fim, preco] of g.pesos) linhas.push([cep8(g.cepi), cep8(g.cepf), null, ini, fim, preco, 0, 0, 9999999999, g.prazo, 'BRA', 0])
  return { linhas, faixasCep: grupos.length, faixasPeso: faixas, linhasSemJuntar }
}

/** Limite de tamanho do arquivo na importação da VTEX (10 MB), com folga. Acima disso a VTEX aceita o arquivo compactado em .zip. */
const BYTES_POR_ARQUIVO = 9.5 * 1024 * 1024

export interface ArquivoVtex {
  nome: string
  dados: Uint8Array
  abas: number
  bytes: number
  zip: boolean
}

const nomeDeArquivo = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Monta a tabela VTEX em Excel 97-2003 (.xls), que é o formato que a importação da VTEX aceita. Acima de 65.535 linhas,
 * usa mais de uma aba no mesmo arquivo (a VTEX aceita várias abas). Se passar de ~9,5 MB, entrega o .xls dentro de um
 * .zip, que a VTEX também aceita (help.vtex.com, "Shipping rate template").
 */
export async function gerarArquivoVtex(nomeBase: string, nomeAba: string, linhas: LinhaVtex[]): Promise<ArquivoVtex> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const base = nomeAba.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 25) || 'Tabela'
  const abas = Math.max(1, Math.ceil(linhas.length / LINHAS_POR_ARQUIVO_XLS))
  for (let p = 0; p < abas; p++) {
    const trecho = linhas.slice(p * LINHAS_POR_ARQUIVO_XLS, (p + 1) * LINHAS_POR_ARQUIVO_XLS)
    const ws = XLSX.utils.aoa_to_sheet([CABECALHO_VTEX, ...trecho])
    // Mesmas casas decimais do modelo da VTEX: PricePercent, PriceByExtraWeight e MinimumValueInsurance com 6 casas.
    for (let r = 1; r <= trecho.length; r++) {
      for (const c of COLUNAS_6_CASAS) {
        const cel = ws[XLSX.utils.encode_cell({ r, c })]
        if (cel) cel.z = '0.000000'
      }
    }
    XLSX.utils.book_append_sheet(wb, ws, abas > 1 ? `${base} ${p + 1}` : base)
  }
  const nome = nomeDeArquivo(nomeBase)
  const xls = new Uint8Array(XLSX.write(wb, { bookType: 'biff8', type: 'array' }) as ArrayBuffer)
  const zip = xls.byteLength > BYTES_POR_ARQUIVO
  const dados = zip ? await zipar([{ nome: `${nome}.xls`, dados: xls }]) : xls
  return { nome: `${nome}.${zip ? 'zip' : 'xls'}`, dados, abas, bytes: dados.byteLength, zip }
}

export function baixarBytes(nome: string, dados: Uint8Array) {
  const tipo = /\.zip$/i.test(nome) ? 'application/zip' : 'application/vnd.ms-excel'
  const url = URL.createObjectURL(new Blob([dados.buffer as ArrayBuffer], { type: tipo }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export async function baixarXlsVtex(nomeBase: string, nomeAba: string, linhas: LinhaVtex[]): Promise<ArquivoVtex> {
  const arq = await gerarArquivoVtex(nomeBase, nomeAba, linhas)
  baixarBytes(arq.nome, arq.dados)
  return arq
}

let tabelaCrc: Uint32Array | null = null
function crc32(d: Uint8Array): number {
  if (!tabelaCrc) {
    tabelaCrc = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      tabelaCrc[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < d.length; i++) c = tabelaCrc[(c ^ d[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Monta um .zip com os arquivos. Comprime com o deflate do próprio navegador; arquivo que já é .zip vai guardado sem
 * comprimir de novo.
 */
export async function zipar(arquivos: { nome: string; dados: Uint8Array }[]): Promise<Uint8Array> {
  const agora = new Date()
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1)
  const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate()
  const locais: Uint8Array[] = []
  const centrais: Uint8Array[] = []
  let off = 0
  for (const f of arquivos) {
    const guardar = /\.zip$/i.test(f.nome)
    const comp = guardar
      ? f.dados
      : new Uint8Array(await new Response(new Blob([f.dados.buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const nomeB = new TextEncoder().encode(f.nome)
    const crc = crc32(f.dados)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // nome em UTF-8
    local.setUint16(8, guardar ? 0 : 8, true)
    local.setUint16(10, hora, true)
    local.setUint16(12, dia, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, comp.length, true)
    local.setUint32(22, f.dados.length, true)
    local.setUint16(26, nomeB.length, true)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(4, 20, true)
    central.setUint16(6, 20, true)
    central.setUint16(8, 0x0800, true)
    central.setUint16(10, guardar ? 0 : 8, true)
    central.setUint16(12, hora, true)
    central.setUint16(14, dia, true)
    central.setUint32(16, crc, true)
    central.setUint32(20, comp.length, true)
    central.setUint32(24, f.dados.length, true)
    central.setUint16(28, nomeB.length, true)
    central.setUint32(42, off, true)
    locais.push(new Uint8Array(local.buffer), nomeB, comp)
    centrais.push(new Uint8Array(central.buffer), nomeB)
    off += 30 + nomeB.length + comp.length
  }
  const tamCentral = centrais.reduce((s, p) => s + p.length, 0)
  const fim = new DataView(new ArrayBuffer(22))
  fim.setUint32(0, 0x06054b50, true)
  fim.setUint16(8, arquivos.length, true)
  fim.setUint16(10, arquivos.length, true)
  fim.setUint32(12, tamCentral, true)
  fim.setUint32(16, off, true)
  const partes = [...locais, ...centrais, new Uint8Array(fim.buffer)]
  const out = new Uint8Array(partes.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const p of partes) {
    out.set(p, o)
    o += p.length
  }
  return out
}
