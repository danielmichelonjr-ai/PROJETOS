// Base de pedidos da Intelipost (Gestão de Pedidos > "Exportar todos os pedidos") para conferir as faturas.
// O Excel de 90 dias passa de 40 MB (mais de 300 MB de XML): em vez de abrir a planilha inteira na memória, lê o
// arquivo .xlsx como zip, descompacta a aba em fluxo e pega só as colunas usadas na conferência.

export interface PedidoIntelipost {
  serie: string
  nf: string
  pedido: string
  cep: string
  uf: string
  cidade: string
  valor_nf: number | null
  peso: number | null
  metodo: string
  transportadora: string
  criado_em: string | null // AAAA-MM-DD
}

/** Cabeçalhos da exportação da Intelipost (sem acento e em minúsculas) → campo. */
const COLUNAS: Record<string, keyof PedidoIntelipost> = {
  'serie nota': 'serie',
  'nota fiscal': 'nf',
  pedido: 'pedido',
  'cep do destinatario': 'cep',
  uf: 'uf',
  'cidade do destinatario': 'cidade',
  'valor da nota': 'valor_nf',
  'peso fisico': 'peso',
  'metodo de envio': 'metodo',
  transportadora: 'transportadora',
  'data criacao': 'criado_em',
}
const OBRIGATORIAS: (keyof PedidoIntelipost)[] = ['serie', 'nf', 'cep', 'valor_nf', 'peso', 'transportadora']

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
export const semZerosNf = (s: string) => (s || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '')

// ---------- zip ----------
interface EntradaZip {
  nome: string
  metodo: number
  tamanho: number
  inicio: number // posição do cabeçalho local
}

async function lerEntradasZip(arquivo: File): Promise<EntradaZip[]> {
  const fimTam = Math.min(arquivo.size, 65557)
  const fim = new DataView(await arquivo.slice(arquivo.size - fimTam).arrayBuffer())
  let eocd = -1
  for (let i = fimTam - 22; i >= 0; i--) if (fim.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('O arquivo não parece um Excel .xlsx.')
  const qtd = fim.getUint16(eocd + 10, true)
  const tamDir = fim.getUint32(eocd + 12, true)
  const iniDir = fim.getUint32(eocd + 16, true)
  const dir = new DataView(await arquivo.slice(iniDir, iniDir + tamDir).arrayBuffer())
  const dec = new TextDecoder()
  const out: EntradaZip[] = []
  let p = 0
  for (let k = 0; k < qtd; k++) {
    if (dir.getUint32(p, true) !== 0x02014b50) break
    const metodo = dir.getUint16(p + 10, true)
    const tamanho = dir.getUint32(p + 20, true)
    const nNome = dir.getUint16(p + 28, true)
    const nExtra = dir.getUint16(p + 30, true)
    const nComent = dir.getUint16(p + 32, true)
    const inicio = dir.getUint32(p + 42, true)
    const nome = dec.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nNome))
    out.push({ nome, metodo, tamanho, inicio })
    p += 46 + nNome + nExtra + nComent
  }
  return out
}

async function fluxoDaEntrada(arquivo: File, e: EntradaZip): Promise<ReadableStream<string>> {
  const loc = new DataView(await arquivo.slice(e.inicio, e.inicio + 30).arrayBuffer())
  const dados = e.inicio + 30 + loc.getUint16(26, true) + loc.getUint16(28, true)
  const bruto = arquivo.slice(dados, dados + e.tamanho).stream()
  const descomp = e.metodo === 8 ? bruto.pipeThrough(new DecompressionStream('deflate-raw')) : bruto
  return descomp.pipeThrough(new TextDecoderStream())
}

async function textoDaEntrada(arquivo: File, e: EntradaZip): Promise<string> {
  let s = ''
  const r = (await fluxoDaEntrada(arquivo, e)).getReader()
  for (;;) {
    const { done, value } = await r.read()
    if (done) return s
    s += value
  }
}

// ---------- xml ----------
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const desescapar = (s: string) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(parseInt(e[1] === 'x' || e[1] === 'X' ? e.slice(2) : e.slice(1), e[1] === 'x' || e[1] === 'X' ? 16 : 10)) : ENT[e.toLowerCase()]))
const textoDe = (xml: string) => desescapar([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

function colunaIdx(ref: string): number {
  let n = 0
  for (const ch of ref) {
    const c = ch.charCodeAt(0)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

/** Data do Excel (número serial) → AAAA-MM-DD. */
function dataExcel(v: string): string | null {
  const n = Number(v)
  if (!isFinite(n) || n <= 0) return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : /^\d{2}\/\d{2}\/\d{4}/.test(v) ? v.slice(6, 10) + '-' + v.slice(3, 5) + '-' + v.slice(0, 2) : null
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10)
}

const numeroBr = (v: string): number | null => {
  if (v === '') return null
  const n = /,/.test(v) ? Number(v.replace(/\./g, '').replace(',', '.')) : Number(v)
  return isFinite(n) ? n : null
}

/** Lê o Excel exportado da Intelipost e devolve os pedidos com nota fiscal. */
export async function lerPedidosIntelipost(arquivo: File, progresso?: (lidos: number) => void): Promise<PedidoIntelipost[]> {
  if (!/\.xlsx$/i.test(arquivo.name)) throw new Error('Envie o Excel (.xlsx) exportado da Gestão de Pedidos da Intelipost.')
  const entradas = await lerEntradasZip(arquivo)
  const aba = entradas.find((e) => /^xl\/worksheets\/sheet1\.xml$/i.test(e.nome)) ?? entradas.find((e) => /^xl\/worksheets\/.+\.xml$/i.test(e.nome))
  if (!aba) throw new Error('Não achei a planilha dentro do arquivo.')
  const ss = entradas.find((e) => /^xl\/sharedStrings\.xml$/i.test(e.nome))
  const compartilhados: string[] = []
  if (ss) for (const m of (await textoDaEntrada(arquivo, ss)).matchAll(/<si>([\s\S]*?)<\/si>/g)) compartilhados.push(textoDe(m[1]))

  let mapa: Map<number, keyof PedidoIntelipost> | null = null
  const out: PedidoIntelipost[] = []
  let resto = ''
  const r = (await fluxoDaEntrada(arquivo, aba)).getReader()

  const linha = (xml: string) => {
    const cel = new Map<number, string>()
    for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = m[1]
      const ref = /\br="([A-Z]+)\d*"/.exec(attrs)?.[1]
      if (!ref || m[2] === undefined) continue
      const idx = colunaIdx(ref)
      if (mapa && !mapa.has(idx)) continue
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1]
      let v: string
      if (t === 'inlineStr') v = textoDe(m[2])
      else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(m[2])?.[1] ?? ''
        v = t === 's' ? (compartilhados[Number(raw)] ?? '') : desescapar(raw)
      }
      cel.set(idx, v.trim())
    }
    if (!mapa) {
      const m2 = new Map<number, keyof PedidoIntelipost>()
      for (const [i, v] of cel) {
        const campo = COLUNAS[norm(v)]
        if (campo && ![...m2.values()].includes(campo)) m2.set(i, campo)
      }
      const faltam = OBRIGATORIAS.filter((c) => ![...m2.values()].includes(c))
      if (faltam.length) throw new Error(`O Excel não tem as colunas da exportação de pedidos da Intelipost (faltam: ${faltam.join(', ')}).`)
      mapa = m2
      return
    }
    const p: PedidoIntelipost = { serie: '', nf: '', pedido: '', cep: '', uf: '', cidade: '', valor_nf: null, peso: null, metodo: '', transportadora: '', criado_em: null }
    for (const [i, campo] of mapa) {
      const v = cel.get(i) ?? ''
      if (campo === 'valor_nf' || campo === 'peso') p[campo] = numeroBr(v)
      else if (campo === 'criado_em') p.criado_em = dataExcel(v)
      else p[campo] = v
    }
    p.nf = semZerosNf(p.nf)
    p.serie = semZerosNf(p.serie)
    p.cep = p.cep.replace(/\D/g, '').padStart(8, '0')
    if (!p.nf) return
    out.push(p)
    if (out.length % 5000 === 0) progresso?.(out.length)
  }

  for (;;) {
    const { done, value } = await r.read()
    if (value) resto += value
    let fimRow: number
    let ini = 0
    while ((fimRow = resto.indexOf('</row>', ini)) >= 0) {
      const abre = resto.lastIndexOf('<row', fimRow)
      if (abre >= ini) linha(resto.slice(abre, fimRow))
      ini = fimRow + 6
    }
    resto = resto.slice(ini)
    if (done) break
  }
  if (!mapa) throw new Error('A planilha está vazia.')
  progresso?.(out.length)
  return out
}

// ---------- conferência ----------
export type CampoConferido = 'nf' | 'peso' | 'valor' | 'cep' | 'transportadora'

export interface Divergencia {
  campo: CampoConferido
  fatura: string
  pedido: string
}

export const ROTULO_CAMPO: Record<CampoConferido, string> = { nf: 'Nota fiscal', peso: 'Peso', valor: 'Valor da NF', cep: 'CEP', transportadora: 'Transportadora / método' }

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const kg = (x: number) => `${x.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`
const reais = (x: number) => x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Mesma transportadora? Compara o começo do nome (ex.: "Dominalog" x "Dominalog"; "TSL Transportes" x "TSL"). */
export function mesmaTransportadora(a: string, b: string): boolean {
  const x = semAcento(a)
  const y = semAcento(b)
  if (!x || !y) return false
  if (x === y || x.startsWith(y) || y.startsWith(x)) return true
  return x.split(' ')[0] === y.split(' ')[0]
}

/**
 * Confere um CT-e da fatura com o pedido da Intelipost da mesma NF-série: peso, valor da nota, CEP do destinatário e
 * transportadora. Devolução/reversa não confere CEP (o destino é a Multimóveis).
 */
export function conferirComPedido(
  c: { nf: string; serie: string; pesoReal: number; valorNf: number; cepDestino: string; tipo: string },
  transportadora: string,
  pedidos: PedidoIntelipost[],
): { pedido: PedidoIntelipost | null; divergencias: Divergencia[] } {
  const nf = semZerosNf(c.nf)
  const serie = semZerosNf(c.serie)
  const daNota = pedidos.filter((p) => p.nf === nf && p.serie === serie)
  if (!daNota.length) return { pedido: null, divergencias: [{ campo: 'nf', fatura: `${nf}-${serie}`, pedido: 'não encontrada na base de pedidos' }] }
  // Mais de um pedido na mesma NF (raro): fica com o da mesma transportadora.
  const p = daNota.find((x) => mesmaTransportadora(x.transportadora, transportadora)) ?? daNota[0]
  const div: Divergencia[] = []
  if (p.peso !== null && Math.abs(p.peso - c.pesoReal) > 0.1) div.push({ campo: 'peso', fatura: kg(c.pesoReal), pedido: kg(p.peso) })
  if (p.valor_nf !== null && Math.abs(p.valor_nf - c.valorNf) > 0.05) div.push({ campo: 'valor', fatura: reais(c.valorNf), pedido: reais(p.valor_nf) })
  const cepF = c.cepDestino.replace(/\D/g, '').padStart(8, '0')
  if (!/DEVOL|REVERS/i.test(c.tipo) && p.cep && cepF !== p.cep) div.push({ campo: 'cep', fatura: cepF, pedido: p.cep })
  if (!mesmaTransportadora(p.transportadora, transportadora)) div.push({ campo: 'transportadora', fatura: transportadora, pedido: `${p.transportadora}${p.metodo ? ` (${p.metodo})` : ''}` })
  return { pedido: p, divergencias: div }
}
