// Conexão com o E-loggia (eloggia-multimoveis.vercel.app), que tem a base de pedidos faturados, e conferência de cada
// pedido contra a tabela de frete vigente da transportadora que faturou, guardada no KiwiSystem.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { TabelaLida } from './leilao'
import { filialDoMetodo, type Filial } from './prazosManuseio'
import { linhaDoCep } from './tabelaIntelipost'
import type { MetodoTransportadora } from './transportadoras'

// Projeto Supabase do E-loggia. A chave é a pública (anon), a mesma que o site do E-loggia publica; quem lê os pedidos
// é o usuário que entra com o login dele no E-loggia, com as permissões que já tem lá.
const URL_ELOGGIA = 'https://qncselfuymeximgmetjp.supabase.co'
const CHAVE_ELOGGIA =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFuY3NlbGZ1eW1leGltZ21ldGpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQzMjczNDMsImV4cCI6MjEwOTkwMzM0M30.jQ7BgYlV5ddfOP4IxrB-qVzkKmD0C3K4DCkUA4bJyKo'

let cliente: SupabaseClient | null = null
export function eloggia(): SupabaseClient {
  // Sessão guardada separada da do KiwiSystem.
  if (!cliente) cliente = createClient(URL_ELOGGIA, CHAVE_ELOGGIA, { auth: { storageKey: 'eloggia-auth', persistSession: true, autoRefreshToken: true } })
  return cliente
}

export async function emailEloggia(): Promise<string | null> {
  const { data } = await eloggia().auth.getSession()
  return data.session?.user.email ?? null
}

export async function entrarEloggia(email: string, senha: string): Promise<string> {
  const { data, error } = await eloggia().auth.signInWithPassword({ email, password: senha })
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'E-mail ou senha do E-loggia incorretos.' : error.message)
  return data.user.email ?? email
}

export async function sairEloggia() {
  await eloggia().auth.signOut()
}

export interface PedidoEloggia {
  pedido: string
  nf: string | null
  canal: string | null
  origem: string | null
  transportadora: string | null
  uf: string | null
  cidade: string | null
  data_expedicao: string | null
  status_intelipost: string | null
  cep: string | null
}

/** Pedidos expedidos no período (pela data de expedição), em páginas de 1.000. Cancelados ficam de fora. */
export async function lerPedidosEloggia(de: string, ate: string, progresso: (lidos: number) => void): Promise<PedidoEloggia[]> {
  const out: PedidoEloggia[] = []
  const pagina = 1000
  for (let ini = 0; ; ini += pagina) {
    const { data, error } = await eloggia()
      .from('base_pedidos')
      .select('pedido,nf,canal,origem,transportadora,uf,cidade,data_expedicao,status_intelipost,cep:extra->>cep')
      .gte('data_expedicao', de)
      .lte('data_expedicao', ate)
      .order('pedido')
      .range(ini, ini + pagina - 1)
    if (error) throw new Error(`E-loggia: ${error.message}`)
    out.push(...((data ?? []) as unknown as PedidoEloggia[]))
    progresso(out.length)
    if (!data || data.length < pagina) break
  }
  return out.filter((p) => !/cancel/i.test(p.status_intelipost ?? ''))
}

export interface ApelidoTransp {
  h: string
  chave: string | null
  id_metodo: number | null
}

/** Cadastro de apelidos do E-loggia: liga o nome da transportadora no ERP ao ID do método na Intelipost. */
export async function lerApelidosEloggia(): Promise<ApelidoTransp[]> {
  const { data, error } = await eloggia().from('apelidos_transp').select('h,chave,id_metodo')
  if (error) throw new Error(`E-loggia (apelidos): ${error.message}`)
  return (data ?? []) as ApelidoTransp[]
}

const PALAVRAS_GENERICAS = new Set(['ltda', 'me', 'sa', 'eireli', 'e', 'de', 'da', 'do', 'transportes', 'transporte', 'transportadora', 'logistica', 'logisticas', 'logisticos', 'servicos', 'operacoes', 'solucoes'])
const palavras = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !PALAVRAS_GENERICAS.has(w))
const chaveNome = (s: string) => palavras(s).join(' ')

/** Acha o apelido da transportadora do pedido: nome igual (sem acento, maiúsculas e palavras como "Ltda"), ou mesma primeira palavra. */
export function apelidoDe(nome: string, apelidos: ApelidoTransp[]): ApelidoTransp | null {
  const k = chaveNome(nome)
  if (!k) return null
  const com = apelidos.filter((a) => a.id_metodo)
  const igual = com.find((a) => chaveNome(a.h) === k || (a.chave && chaveNome(a.chave) === k))
  if (igual) return igual
  const p = k.split(' ')[0]
  if (p.length < 3) return null
  return com.find((a) => chaveNome(a.h).split(' ')[0] === p) ?? null
}

/** Origem do pedido no E-loggia ("Matriz", "Filial SP (rajlog)", "Filiais/FAT-MG"…) na filial do KiwiSystem. */
export function filialDaOrigem(origem: string | null): Filial | null {
  const o = (origem ?? '').toUpperCase()
  if (/MATRIZ/.test(o)) return 'Matriz'
  if (/\bSP\b/.test(o)) return 'Filial SP'
  if (/\bMG\b/.test(o)) return 'Filial MG'
  if (/\bPE\b/.test(o)) return 'Filial PE'
  if (/\bRJ\b/.test(o)) return 'Filial RJ'
  return null
}

export type SituacaoPedido = 'atende' | 'fora' | 'sem_apelido' | 'sem_tabela' | 'sem_cep'

export interface PedidoConferido extends PedidoEloggia {
  situacao: SituacaoPedido
  /** Métodos (com tabela vigente) cujas tabelas foram consultadas. */
  conferidos: string[]
  observacao: string
}

const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * Para cada pedido: transportadora → apelido no E-loggia → método da Intelipost → todos os métodos dessa transportadora
 * com tabela vigente no KiwiSystem que saem da mesma origem do pedido (se não houver nenhum nessa origem, usa os das outras).
 * O pedido está "fora" quando o CEP não cai em nenhuma faixa dessas tabelas.
 */
export function conferirPedidos(pedidos: PedidoEloggia[], apelidos: ApelidoTransp[], metodos: MetodoTransportadora[], lidas: TabelaLida[]): PedidoConferido[] {
  const lidasPorMetodo = new Map<number, TabelaLida[]>()
  for (const l of lidas) if (l.lida) lidasPorMetodo.set(l.metodo.metodo_id, [...(lidasPorMetodo.get(l.metodo.metodo_id) ?? []), l])
  const porId = new Map(metodos.map((m) => [m.metodo_id, m]))
  const cacheApelido = new Map<string, ApelidoTransp | null>()
  return pedidos.map((p): PedidoConferido => {
    const base = { ...p, conferidos: [] as string[], observacao: '' }
    const cep = parseInt(String(p.cep ?? '').replace(/\D/g, ''), 10)
    if (!(cep > 0)) return { ...base, situacao: 'sem_cep', observacao: 'Pedido sem CEP no E-loggia.' }
    const nome = p.transportadora ?? ''
    if (!cacheApelido.has(nome)) cacheApelido.set(nome, apelidoDe(nome, apelidos))
    const ap = cacheApelido.get(nome)
    if (!ap?.id_metodo) return { ...base, situacao: 'sem_apelido', observacao: 'Transportadora sem apelido com método da Intelipost no E-loggia.' }
    const m = porId.get(ap.id_metodo)
    const prov = m?.transportadora ? sem(m.transportadora) : ''
    const daTransp = metodos.filter((x) => (prov ? sem(x.transportadora ?? '') === prov : x.metodo_id === ap.id_metodo) && lidasPorMetodo.has(x.metodo_id))
    if (!daTransp.length) return { ...base, situacao: 'sem_tabela', observacao: `Nenhuma tabela vigente guardada no KiwiSystem para ${m?.transportadora ?? `o método ${ap.id_metodo}`}.` }
    const filial = filialDaOrigem(p.origem)
    const mesmaOrigem = filial ? daTransp.filter((x) => filialDoMetodo(x.metodo_id) === filial) : []
    const alvo = mesmaOrigem.length ? mesmaOrigem : daTransp
    const obs = filial && !mesmaOrigem.length ? `Sem método dessa transportadora saindo de ${filial}; conferido nos de outras origens.` : !filial ? `Origem "${p.origem ?? '—'}" sem filial no KiwiSystem; conferido em todos os métodos da transportadora.` : ''
    const conferidos = alvo.map((x) => x.metodo)
    const atende = alvo.some((x) => (lidasPorMetodo.get(x.metodo_id) ?? []).some((l) => linhaDoCep(l.lida!, cep)))
    return { ...base, situacao: atende ? 'atende' : 'fora', conferidos, observacao: obs }
  })
}
