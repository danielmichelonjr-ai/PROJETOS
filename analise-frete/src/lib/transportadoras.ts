/** Um método de entrega cadastrado em Minhas Transportadoras, na Intelipost. */
export interface MetodoTransportadora {
  metodo_id: number
  metodo: string
  transportadora: string | null
  /** ID da transportadora na Intelipost (usado nos links de Minhas Transportadoras). */
  provider_id: number | null
  ativo: boolean
  atualizado_em: string | null
}

/** Uma tabela de frete (contrato) de um método, como aparece em "Gerenciar Contratos" na Intelipost. */
export interface TabelaFrete {
  contrato_id: number
  metodo_id: number
  arquivo: string
  cep_origem_ini: string | null
  cep_origem_fim: string | null
  inicio_vigencia: string | null
  ultima_atualizacao: string | null
  /** true = "Tabela Atual em Vigência"; false = "Tabelas Históricas". */
  vigente: boolean
  /** Caminho do .xlsx guardado no KiwiSystem (Supabase Storage), quando já foi enviado. */
  storage_path: string | null
  enviado_em: string | null
  enviado_por: string | null
}

export const INTELIPOST = 'https://secure.intelipost.com.br'

/** Tela "Gerenciar Contratos" do método na Intelipost (tabela vigente e históricas). */
export const linkContratos = (m: Pick<MetodoTransportadora, 'metodo_id' | 'provider_id'>) =>
  m.provider_id ? `${INTELIPOST}/settings/logistic-providers/${m.provider_id}/delivery-method-contracts/${m.metodo_id}` : `${INTELIPOST}/settings/logistic-providers`

/** Data 'AAAA-MM-DD' para 'DD/MM/AAAA' (sem passar por fuso horário). */
export function dataBr(iso: string | null): string {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return d ? `${d}/${m}/${a}` : iso
}

/** CEP só com dígitos para 00000-000. */
export function cepBr(cep: string | null): string {
  if (!cep) return '—'
  const s = cep.replace(/\D/g, '').padStart(8, '0')
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

/** Tabelas de cada método, vigentes primeiro e as mais novas no topo. */
export function agruparTabelas(tabelas: TabelaFrete[]): Map<number, TabelaFrete[]> {
  const m = new Map<number, TabelaFrete[]>()
  for (const t of tabelas) {
    const l = m.get(t.metodo_id) ?? []
    l.push(t)
    m.set(t.metodo_id, l)
  }
  for (const l of m.values())
    l.sort((a, b) => Number(b.vigente) - Number(a.vigente) || (b.inicio_vigencia ?? '').localeCompare(a.inicio_vigencia ?? '') || b.contrato_id - a.contrato_id)
  return m
}
