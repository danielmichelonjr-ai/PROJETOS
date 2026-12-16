import { detectarCabecalho, type Aba, type Celula } from './planilha'

/** Um método de entrega da Intelipost e o seu "Prazo adicional (em dias úteis)". */
export interface PrazoMetodo {
  metodo_id: number
  metodo: string
  transportadora: string | null
  ativo: boolean
  prazo_atual: number | null
  coletado_em: string | null
  /** Pedido de ajuste ainda não aplicado na Intelipost. */
  novo_prazo: number | null
  pedido_em: string | null
  pedido_por: string | null
}

export type PrazoColetado = Pick<PrazoMetodo, 'metodo_id' | 'metodo' | 'transportadora' | 'ativo' | 'prazo_atual'>

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/**
 * Lê a planilha de prazos coletada na Intelipost
 * (colunas: ID do método, Nome do método, Transportadora, Ativo, Prazo adicional).
 */
export function lerPlanilhaPrazos(abas: Aba[]): PrazoColetado[] {
  for (const aba of abas) {
    const iCab = detectarCabecalho(aba.linhas)
    const cab = (aba.linhas[iCab] ?? []).map((c) => semAcento(String(c ?? '')))
    const col = (teste: (h: string) => boolean) => cab.findIndex(teste)
    const cId = col((h) => h === 'id' || h.startsWith('id ') || h.includes('id do metodo'))
    const cMetodo = col((h) => h.includes('metodo') && !h.startsWith('id'))
    const cTransp = col((h) => h.includes('transportadora'))
    const cAtivo = col((h) => h.startsWith('ativo') || h === 'status')
    const cPrazo = col((h) => h.includes('prazo'))
    if (cId < 0 || cMetodo < 0 || cPrazo < 0) continue

    const lista: PrazoColetado[] = []
    for (const l of aba.linhas.slice(iCab + 1)) {
      const id = Number(l[cId])
      if (!Number.isInteger(id) || id <= 0) continue
      lista.push({
        metodo_id: id,
        metodo: String(l[cMetodo] ?? '').trim(),
        transportadora: cTransp >= 0 && l[cTransp] != null ? String(l[cTransp]).trim() : null,
        ativo: cAtivo < 0 ? true : lerAtivo(l[cAtivo]),
        prazo_atual: lerDias(l[cPrazo]),
      })
    }
    if (lista.length) return lista
  }
  throw new Error('Não encontrei as colunas "ID do método", "Nome do método" e "Prazo adicional" na planilha.')
}

function lerAtivo(v: Celula | undefined): boolean {
  const s = semAcento(String(v ?? ''))
  return !(s === 'nao' || s === 'n' || s === 'inativo' || s === 'false' || s === '0')
}

export function lerDias(v: Celula | undefined): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

/** Logo do método de entrega, servido pela própria Intelipost (o mesmo de Minhas Transportadoras). */
export const logoMetodo = (id: number) => `https://assets.intelipost.com.br/images/delivery_method/${id}.png`

/** Texto do pedido de ajuste, para colar no chat com o Claude que aplica na Intelipost. */
export function textoPedido(pendentes: PrazoMetodo[]): string {
  return [
    `Aplicar na Intelipost (Minhas Transportadoras > Editar > Prazo adicional em dias úteis), ${pendentes.length} método(s):`,
    ...pendentes.map((p) => `- ID ${p.metodo_id} · ${p.metodo}: de ${p.prazo_atual ?? '—'} para ${p.novo_prazo}`),
  ].join('\n')
}

/** Filial que coleta cada método de entrega (definido pelo Daniel em 16/12/2026). Os demais são da Matriz. */
export type Filial = 'Matriz' | 'Filial SP' | 'Filial RJ' | 'Filial MG' | 'Filial PE'
export const FILIAIS: Filial[] = ['Matriz', 'Filial SP', 'Filial RJ', 'Filial MG', 'Filial PE']

const METODOS_FILIAL: Record<Exclude<Filial, 'Matriz'>, number[]> = {
  // Anjun Express Filial SP, Atual Cargas Filial SP, Dominalog Filial SP, FLOG Filial SP, Formato Transportes Standard,
  // IDH Transportes, MF Transportes, Passaro transportes, Petrymar MS - Filial SP, Petrymar MT - Filial SP, Prolog - Filial SP,
  // RAJLOG SERVICO LOGISTICO, Rapido Alem Paraiba Filial SP, TRADICIONAL LOG, Trans Sua Log - Standard, TRANSIGA FILIAL SP,
  // Transvanio, Trilog Express, TSL Filial SP, VM TRANSPORTES, Zafer Standard, Zelog Standard
  'Filial SP': [23677, 22615, 22614, 22576, 880, 15578, 21601, 19507, 23736, 23733, 23732, 23558, 22579, 17241, 15128, 22575, 20062, 21211, 22577, 601, 22950, 19536],
  'Filial RJ': [17301], // PROLOG TRANSPORTES FILIAL RJ
  'Filial MG': [17467], // Dominalog - Filial MG
  'Filial PE': [18383], // Dominalog - Filial PE
}

export function filialDoMetodo(id: number): Filial {
  for (const [filial, ids] of Object.entries(METODOS_FILIAL)) if (ids.includes(id)) return filial as Filial
  return 'Matriz'
}
