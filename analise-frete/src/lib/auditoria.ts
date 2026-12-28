// Auditoria de faturas de frete: lê a fatura no padrão SSW ("Composição dos fretes dos CTRCs"), descobre o método de
// cada CT-e pela série da NF e recalcula o frete pela tabela vigente da Intelipost guardada no KiwiSystem.
import { origemDaNota } from './cotacao'
import type { TabelaLida } from './leilao'
import { UF_FILIAL } from './leilao'
import { filialDoMetodo, type Filial } from './prazosManuseio'
import { aliquotaIcms, linhaDoCep, simularFrete, type AjusteSimulacao, type ItemCalculo } from './tabelaIntelipost'

/** Uma linha (CT-e) da fatura. Os valores da composição vêm pelo nome da coluna do SSW. */
export interface CteFatura {
  ctrc: string
  cte: string
  chave: string
  tipo: string
  emissao: string // AAAA-MM-DD
  serie: string
  nf: string
  cepOrigem: string
  cepDestino: string
  cidade: string
  uf: string
  valorNf: number
  volumes: number
  pesoReal: number
  m3: number
  pesoCalc: number
  aliquota: number
  cobrado: number
  fatura: string
  pedido: string
  /** Colunas de valor da composição do frete preenchidas (FRETE PESO, FRETE VALOR, GRIS, DESPACHO…). */
  composicao: Record<string, number>
}

/** Colunas de valor que formam o frete no SSW, na ordem do arquivo. */
const COMPOSICAO = [
  'FRETE PESO', 'FRETE VALOR', 'FRETE ENTREGA', 'SEPARACAO', 'CAPATAZIA', 'VEICULO DEDICADO', 'PALETIZACAO', 'DESPACHO', 'CAT', 'ITR', 'GRIS', 'POS', 'RDC',
  'SEGURO FLUVIAL', 'REDESP FLUVIAL', 'PEDAGIO', 'TAS', 'TDA', 'SUFRAMA', 'DEV CANH NF', 'REEMBOLSO', 'OUTROS', 'COLETA', 'ENTREGA', 'TDC', 'TDE', 'ADIC FRETE',
  'TRT', 'TAR', 'AGENDAMENTO', 'IMPOSTOS REPAS',
]

const num = (s: string | undefined) => {
  const t = String(s ?? '').trim()
  if (!t) return 0
  const x = parseFloat(t.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(x) ? x : 0
}
const dataIso = (s: string | undefined) => {
  const m = String(s ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}
const so = (s: string | undefined) => String(s ?? '').trim()

/** Texto do arquivo: o SSW gera em Latin-1 (Windows-1252); se for UTF-8 válido, usa UTF-8. */
export async function textoDoArquivo(arquivo: File): Promise<string> {
  const buf = await arquivo.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('windows-1252').decode(buf)
  }
}

/** Lê a fatura SSW em CSV (";" como separador; linha "1" = cabeçalho, linhas "2" = CT-es). */
export function lerFaturaSsw(texto: string): CteFatura[] {
  const linhas = texto.split(/\r?\n/).map((l) => l.split(';'))
  const iCab = linhas.findIndex((l) => l.some((c) => c.trim().toUpperCase() === 'NUMERO CTRC') && l.some((c) => /VAL RECEBER/i.test(c)))
  if (iCab < 0) throw new Error('Não reconheci o arquivo como fatura do SSW (não achei as colunas "NUMERO CTRC" e "VAL RECEBER").')
  const cab = linhas[iCab].map((c) => c.trim().toUpperCase())
  const col = (nome: string) => cab.indexOf(nome)
  const pega = (l: string[], nome: string) => (col(nome) >= 0 ? l[col(nome)] : undefined)
  const out: CteFatura[] = []
  for (const l of linhas.slice(iCab + 1)) {
    if (l.length < 10 || l[0].trim() !== '2') continue
    const composicao: Record<string, number> = {}
    for (const c of COMPOSICAO) {
      const v = num(pega(l, c))
      if (v) composicao[c] = v
    }
    const cepEntrega = so(pega(l, 'CEP ENTREGA')).replace(/\D/g, '')
    out.push({
      ctrc: so(pega(l, 'NUMERO CTRC')),
      cte: so(pega(l, 'NUMERO CT-E')).replace(/^0+/, ''),
      chave: so(pega(l, 'CODIGO DE BARRAS DACTE')),
      tipo: so(pega(l, 'TIPO DOCUMENTO')).toUpperCase(),
      emissao: dataIso(pega(l, 'DATA EMISSAO')),
      serie: so(pega(l, 'SERIE DA NOTA FISCAL')).replace(/^0+(?=\d)/, ''),
      nf: so(pega(l, 'NOTA FISCAL')).replace(/^0+(?=\d)/, ''),
      cepOrigem: so(pega(l, 'CEP REMETENTE')).replace(/\D/g, ''),
      cepDestino: cepEntrega || so(pega(l, 'CEP DESTINATARIO')).replace(/\D/g, ''),
      cidade: so(pega(l, 'CIDADE ENTREGA')) || so(pega(l, 'CIDADE DESTINATARIO')),
      uf: (so(pega(l, 'UF ENTREGA')) || so(pega(l, 'UF DESTINATARIO'))).toUpperCase(),
      valorNf: num(pega(l, 'VAL MERCADORIA')),
      volumes: num(pega(l, 'QTDE VOL')),
      pesoReal: num(pega(l, 'PESO REAL')),
      m3: num(pega(l, 'M3')),
      pesoCalc: num(pega(l, 'PESO CALC')),
      aliquota: num(pega(l, 'ALIQUOTA')),
      cobrado: num(pega(l, 'VAL RECEBER')),
      fatura: so(pega(l, 'NUMERO DA FATURA')),
      pedido: so(pega(l, 'NUMERO DO PEDIDO')),
      composicao,
    })
  }
  if (!out.length) throw new Error('A fatura não tem nenhuma linha de CT-e.')
  return out
}

/** CNPJ do emitente do CT-e: posições 7 a 20 da chave de acesso (44 dígitos). */
export function cnpjEmitente(chave: string): string {
  const d = chave.replace(/\D/g, '')
  return d.length >= 20 ? d.slice(6, 20) : ''
}

/**
 * Transportadoras já conhecidas pelo CNPJ do emitente do CT-e (nome como está em Minhas Transportadoras).
 * Cada fatura nova de outra transportadora é ligada pelo usuário na tela e fica guardada no navegador.
 */
const CNPJ_CONHECIDOS: Record<string, string> = {
  '18247063000102': 'Dominalog',
}

export function transportadoraDoCnpj(cnpj: string): string | null {
  if (!cnpj) return null
  try {
    const salvos = JSON.parse(localStorage.getItem('auditoria_cnpj_transportadora') ?? '{}') as Record<string, string>
    if (salvos[cnpj]) return salvos[cnpj]
  } catch {
    /* ignora */
  }
  return CNPJ_CONHECIDOS[cnpj] ?? null
}

export function lembrarCnpj(cnpj: string, transportadora: string) {
  if (!cnpj) return
  try {
    const salvos = JSON.parse(localStorage.getItem('auditoria_cnpj_transportadora') ?? '{}') as Record<string, string>
    salvos[cnpj] = transportadora
    localStorage.setItem('auditoria_cnpj_transportadora', JSON.stringify(salvos))
  } catch {
    /* ignora */
  }
}

/** Regra específica de uma transportadora: taxa que ela cobra no CT-e e que não está na tabela da Intelipost. */
interface TaxaExtra {
  nome: string
  valor: number
  /** Tipos de documento em que vale (ex.: só NORMAL = notas de entrega). */
  tipos: RegExp
  de: string
  ate: string
}

const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()

/** Chave da transportadora nas regras (sem acento, maiúsculas). */
export const chaveTransportadora = sem

/** Regras por transportadora (nome em Minhas Transportadoras, sem acento). */
const TAXAS_EXTRAS: Record<string, TaxaExtra[]> = {
  // Daniel, 23/12/2026: Dominalog cobra R$ 10,00 por CT-e de entrega (tipo NORMAL) de 23/11 a 31/12/2026.
  DOMINALOG: [{ nome: 'Taxa Dominalog (23/11 a 31/12)', valor: 10, tipos: /^NORMAL/, de: '2026-11-23', ate: '2026-12-31' }],
}

/** Texto dos ajustes da tabela guardados para a transportadora (aba Auditoria > Regras). */
export function descreverAjuste(ajuste: AjusteSimulacao | null | undefined): string[] {
  const r: string[] = []
  if (ajuste?.descontoFretePeso) r.push(`Frete peso da tabela − ${moeda(ajuste.descontoFretePeso)} em todas as faixas`)
  if (ajuste?.semTaxas?.length) r.push(`Taxas da tabela que ficam de fora: ${ajuste.semTaxas.join(', ')}`)
  return r
}

export function regrasDaTransportadora(transportadora: string, ajuste?: AjusteSimulacao | null): string[] {
  return [...(TAXAS_EXTRAS[sem(transportadora)] ?? []).map((t) => `${t.nome}: R$ ${t.valor.toFixed(2).replace('.', ',')} por CT-e (${t.tipos.source.replace(/[\^$]/g, '')})`), ...descreverAjuste(ajuste)]
}

export type ResultadoCte = 'ok' | 'a_mais' | 'a_menos' | 'nao_auditado'

export interface CteAuditado extends CteFatura {
  resultado: ResultadoCte
  esperado: number | null
  diferenca: number | null
  metodo: string
  filial: Filial | null
  pesoUsado: number
  motivo: string
  detalhe: ItemCalculo[]
}

// Dropshipping (série 35): sai da Filial SP ou da Matriz, conforme a transportadora (Daniel, 28/12/2026); aparece como DROP no método.
const FILIAL_DA_ORIGEM: Record<string, Filial> = { MATRIZ: 'Matriz', 'FILIAL SP': 'Filial SP', 'FILIAL RJ': 'Filial RJ', 'FILIAL MG': 'Filial MG', 'FILIAL PE': 'Filial PE' }

/** Diferença até este valor (R$) conta como igual: arredondamentos do SSW. */
export const TOLERANCIA = 0.1

const r2 = (x: number) => Math.round(x * 100) / 100
const moeda = (x: number) => `R$ ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Recalcula cada CT-e: série da NF → filial → métodos da transportadora nessa filial com tabela vigente. Se houver mais de
 * um método (ex.: Matriz com Express e Sul), usa os que atendem o CEP e fica com o valor mais próximo do cobrado.
 * Peso = maior entre o real e o cubado (m³ × cubagem da tabela). Taxas extras da transportadora entram antes do ICMS.
 */
export function auditarFatura(ctes: CteFatura[], transportadora: string, lidas: TabelaLida[], ajuste: AjusteSimulacao = {}): CteAuditado[] {
  const prov = sem(transportadora)
  const daTransp = lidas.filter((l) => l.lida && sem(l.metodo.transportadora ?? '') === prov)
  const extras = TAXAS_EXTRAS[prov] ?? []
  return ctes.map((c): CteAuditado => {
    const base = { ...c, esperado: null, diferenca: null, metodo: '', filial: null, pesoUsado: c.pesoReal, detalhe: [] as ItemCalculo[] }
    if (/DEVOL|REVERS/.test(c.tipo)) return { ...base, resultado: 'nao_auditado', motivo: `Tipo ${c.tipo}: regra de cálculo de devolução/reversa ainda não definida.` }
    const { origem } = origemDaNota(`${c.nf}-${c.serie}`, c.uf)
    // DROP: Filial SP se a transportadora tem tabela vigente saindo de lá; senão, Matriz.
    const filial: Filial | null =
      origem === 'DROPSHIPPING' ? (daTransp.some((l) => filialDoMetodo(l.metodo.metodo_id) === 'Filial SP') ? 'Filial SP' : 'Matriz') : (FILIAL_DA_ORIGEM[origem] ?? null)
    if (!filial) return { ...base, resultado: 'nao_auditado', motivo: `Série ${c.serie || '—'} sem filial conhecida (${origem}).` }
    const candidatos = daTransp.filter((l) => filialDoMetodo(l.metodo.metodo_id) === filial)
    if (!candidatos.length) return { ...base, filial, resultado: 'nao_auditado', motivo: `Nenhuma tabela vigente de ${transportadora} saindo de ${filial} guardada no KiwiSystem.` }
    const cep = parseInt(c.cepDestino, 10)
    const atendem = candidatos.filter((l) => linhaDoCep(l.lida!, cep))
    if (!atendem.length)
      return { ...base, filial, metodo: candidatos.map((l) => l.metodo.metodo).join(', '), resultado: 'nao_auditado', motivo: `CEP ${c.cepDestino} fora da tabela vigente (${candidatos.map((l) => l.metodo.metodo).join(', ')}).` }
    const icmsPct = aliquotaIcms(UF_FILIAL[filial], c.uf)
    const taxas = extras.filter((t) => t.tipos.test(c.tipo) && c.emissao >= t.de && c.emissao <= t.ate)
    const extra = taxas.reduce((s, t) => s + t.valor, 0)
    const contas = atendem.map((l) => {
      const t = l.lida!
      const cubado = t.cubagem && c.m3 ? c.m3 * t.cubagem : 0
      const peso = Math.max(c.pesoReal, cubado)
      const f = simularFrete(t, cep, peso, c.valorNf, icmsPct, true, ajuste)!
      // A taxa interna de transferência da Filial SP é custo nosso: a transportadora não cobra (Daniel, 23/12/2026).
      const semIcms = f.frete + f.adValorem + f.taxas - f.taxaInterna + extra
      const comIcms = t.icmsIncluso === false && icmsPct > 0 ? semIcms / (1 - icmsPct / 100) : semIcms
      const detalhe = (f.detalhe ?? []).filter((d) => !/^ICMS|^Subtotal|transferência interna/.test(d.item))
      if (cubado > c.pesoReal) detalhe.splice(1, 0, { item: 'Peso usado', conta: `cubado ${c.m3} m³ × ${t.cubagem} kg/m³ = ${r2(cubado)} kg (real ${c.pesoReal} kg)`, valor: 0, info: true })
      for (const tx of taxas) detalhe.push({ item: tx.nome, conta: `regra da transportadora, CT-e ${c.tipo} emitido em ${c.emissao.split('-').reverse().join('/')}`, valor: tx.valor })
      detalhe.push({ item: 'Subtotal sem ICMS', conta: 'frete peso + ad valorem + taxas', valor: r2(semIcms), info: true })
      if (t.icmsIncluso === false && icmsPct > 0) detalhe.push({ item: `ICMS ${icmsPct}% (por dentro)`, conta: `${moeda(semIcms)} ÷ (1 − ${icmsPct}%) − ${moeda(semIcms)}`, valor: r2(comIcms - semIcms) })
      return { l, peso, total: r2(comIcms), detalhe }
    })
    contas.sort((a, b) => Math.abs(a.total - c.cobrado) - Math.abs(b.total - c.cobrado))
    const melhor = contas[0]
    const dif = r2(c.cobrado - melhor.total)
    const resultado: ResultadoCte = Math.abs(dif) <= TOLERANCIA ? 'ok' : dif > 0 ? 'a_mais' : 'a_menos'
    const motivo =
      (contas.length > 1 ? `Mais de um método atende (${contas.map((x) => `${x.l.metodo.metodo} ${moeda(x.total)}`).join('; ')}); usado o mais próximo do cobrado. ` : '') +
      (Math.abs(icmsPct - c.aliquota) > 0.01 && c.aliquota ? `Alíquota de ICMS na fatura ${c.aliquota}% e na conta ${icmsPct}%.` : '')
    return { ...base, filial, metodo: melhor.l.metodo.metodo + (origem === 'DROPSHIPPING' ? ' (DROP)' : ''), pesoUsado: r2(melhor.peso), esperado: melhor.total, diferenca: dif, resultado, motivo: motivo.trim(), detalhe: melhor.detalhe }
  })
}
