import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { BaseCidades } from './cidades'
import type { BasePedidos } from './pedidosBase'
import type { TabelaIntelipost } from './tabelaIntelipost'
import type { BaseCotacao } from './cotacao'
import type { PedidoIntelipost } from './pedidosIntelipost'
import type { BaseJadlog } from './jadlog'
import type { PrazoColetado, PrazoMetodo } from './prazosManuseio'
import type { MetodoTransportadora, TabelaFrete } from './transportadoras'
import type { Analise, Faixa, NovaProposta, Proposta } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const chave = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase: SupabaseClient | null = url && chave ? createClient(url, chave) : null

/** Sem Supabase configurado o app roda em modo demonstração, salvando no navegador. */
export const modoDemo = !supabase

export interface Usuario {
  email: string
}

// ---------- Autenticação ----------

export async function usuarioAtual(): Promise<Usuario | null> {
  if (!supabase) return lerLocal<Usuario | null>('demo_usuario', null)
  const { data } = await supabase.auth.getSession()
  return data.session?.user ? { email: data.session.user.email ?? '' } : null
}

export function aoMudarSessao(cb: (u: Usuario | null, recuperandoSenha: boolean) => void): () => void {
  if (!supabase) return () => {}
  const { data } = supabase.auth.onAuthStateChange((evento, sessao) =>
    cb(sessao?.user ? { email: sessao.user.email ?? '' } : null, evento === 'PASSWORD_RECOVERY'),
  )
  return () => data.subscription.unsubscribe()
}

export async function definirSenha(senha: string) {
  if (!supabase) return
  const { error } = await supabase.auth.updateUser({ password: senha })
  if (error) throw new Error(error.message)
}

export async function entrar(email: string, senha: string): Promise<Usuario> {
  if (!supabase) {
    const u = { email: email || 'demo@multimoveis' }
    gravarLocal('demo_usuario', u)
    return u
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha })
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'E-mail ou senha inválidos.' : error.message)
  return { email: data.user.email ?? email }
}

export async function recuperarSenha(email: string) {
  if (!supabase) return
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
  if (error) throw new Error(error.message)
}

export async function sair() {
  if (!supabase) return gravarLocal('demo_usuario', null)
  await supabase.auth.signOut()
}

// ---------- Propostas ----------

export async function listarPropostas(): Promise<Proposta[]> {
  if (!supabase) {
    const todas = lerLocal<(Proposta & { faixas: Faixa[] })[]>('demo_propostas', [])
    return todas.map(({ faixas, ...p }) => ({ ...p, total_faixas: faixas.length }))
  }
  const { data, error } = await supabase
    .from('propostas')
    .select('*, proposta_faixas(count)')
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []).map((p: Proposta & { proposta_faixas: { count: number }[] }) => {
    const { proposta_faixas, ...resto } = p
    return { ...resto, total_faixas: proposta_faixas?.[0]?.count ?? 0 }
  })
}

export async function obterFaixas(propostaId: string): Promise<Faixa[]> {
  if (!supabase) {
    return lerLocal<(Proposta & { faixas: Faixa[] })[]>('demo_propostas', []).find((p) => p.id === propostaId)?.faixas ?? []
  }
  // O Supabase limita 1000 linhas por consulta; busca em páginas.
  const faixas: Faixa[] = []
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase
      .from('proposta_faixas')
      .select(
        'uf_destino, cidade, cep_inicial, cep_final, peso_inicial, peso_final, valor_frete, valor_kg_excedente, frete_minimo, ad_valorem_pct, gris_pct, pedagio, taxa_fixa, prazo_dias',
      )
      .eq('proposta_id', propostaId)
      .order('id')
      .range(de, de + 999)
    if (error) throw new Error(error.message)
    for (const f of (data ?? []) as Record<string, unknown>[]) {
      const faixa = { ...f } as Record<string, unknown>
      for (const k of Object.keys(faixa)) if (!['uf_destino', 'cidade', 'cep_inicial', 'cep_final'].includes(k)) faixa[k] = Number(faixa[k])
      faixas.push(faixa as unknown as Faixa)
    }
    if (!data || data.length < 1000) break
  }
  return faixas
}

export async function salvarProposta(nova: NovaProposta): Promise<string> {
  const { faixas, ...cabecalho } = nova
  if (!supabase) {
    const todas = lerLocal<(Proposta & { faixas: Faixa[] })[]>('demo_propostas', [])
    const id = crypto.randomUUID()
    todas.unshift({ ...cabecalho, id, created_at: new Date().toISOString(), faixas })
    gravarLocal('demo_propostas', todas)
    return id
  }
  const { data, error } = await supabase.from('propostas').insert(cabecalho).select('id').single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  for (let i = 0; i < faixas.length; i += 500) {
    const lote = faixas.slice(i, i + 500).map((f) => ({ ...f, proposta_id: id }))
    const { error: e } = await supabase.from('proposta_faixas').insert(lote)
    if (e) {
      await supabase.from('propostas').delete().eq('id', id)
      throw new Error(e.message)
    }
  }
  return id
}

export async function excluirProposta(id: string) {
  if (!supabase) {
    gravarLocal(
      'demo_propostas',
      lerLocal<Proposta[]>('demo_propostas', []).filter((p) => p.id !== id),
    )
    return
  }
  const { error } = await supabase.from('propostas').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

// ---------- Histórico de análises ----------

export async function listarAnalises(): Promise<Analise[]> {
  if (!supabase) return lerLocal<Analise[]>('demo_analises', [])
  const { data, error } = await supabase.from('analises').select('*').order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  return data as Analise[]
}

export async function salvarAnalise(a: Pick<Analise, 'nome' | 'parametros' | 'resultado'>) {
  if (!supabase) {
    const todas = lerLocal<Analise[]>('demo_analises', [])
    todas.unshift({ ...a, id: crypto.randomUUID(), created_at: new Date().toISOString() })
    gravarLocal('demo_analises', todas.slice(0, 50))
    return
  }
  const { error } = await supabase.from('analises').insert(a)
  if (error) throw new Error(error.message)
}

export async function excluirAnalise(id: string) {
  if (!supabase) {
    gravarLocal(
      'demo_analises',
      lerLocal<Analise[]>('demo_analises', []).filter((a) => a.id !== id),
    )
    return
  }
  const { error } = await supabase.from('analises').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

// ---------- Base de SKUs da validação JADLOG ----------

/** Última base de cadastro enviada, compartilhada por toda a equipe. */
export async function ultimaBaseJadlog(): Promise<BaseJadlog | null> {
  if (!supabase) return lerLocal<BaseJadlog | null>('demo_jadlog_base', null)
  const { data: cab, error } = await supabase
    .from('jadlog_bases')
    .select('id, arquivo, created_at')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!cab) return null
  const { data: lotes, error: e } = await supabase.from('jadlog_base_lotes').select('skus').eq('base_id', cab.id).order('parte')
  if (e) throw new Error(e.message)
  // Cada SKU é gravado como [sku, desc, peso, qtd, vols]; JSON não guarda NaN, então vazio volta como null.
  const n = (v: number | null) => (v === null ? NaN : v)
  const skus = (lotes ?? []).flatMap((l) =>
    (l.skus as [string, string, number | null, number | null, (number | null)[][]][]).map(([sku, desc, peso, qtd, vols]) => ({
      sku,
      desc,
      peso: n(peso),
      qtd: n(qtd),
      vols: vols.map((v) => v.map(n) as [number, number, number]),
    })),
  )
  return { arquivo: cab.arquivo, enviada_em: cab.created_at, skus }
}

export async function salvarBaseJadlog(base: BaseJadlog) {
  if (!supabase) return gravarLocal('demo_jadlog_base', base)
  const { data, error } = await supabase
    .from('jadlog_bases')
    .insert({
      arquivo: base.arquivo,
      total_skus: base.skus.length,
      total_volumes: base.skus.reduce((t, s) => t + s.vols.length, 0),
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  // Grava em lotes para não passar do limite de tamanho de cada requisição.
  for (let i = 0, parte = 0; i < base.skus.length; i += 2000, parte++) {
    const skus = base.skus.slice(i, i + 2000).map((s) => [s.sku, s.desc, s.peso, s.qtd, s.vols])
    const { error: e } = await supabase.from('jadlog_base_lotes').insert({ base_id: data.id, parte, skus })
    if (e) {
      await supabase.from('jadlog_bases').delete().eq('id', data.id)
      throw new Error(e.message)
    }
  }
}

// ---------- Base de pedidos da Cotação x Faturamento ----------

export interface InfoBaseCotacao {
  arquivo: string
  enviada_em: string
  enviada_por: string | null
}

/** Última base de pedidos enviada, compartilhada por toda a equipe. */
export async function ultimaBaseCotacao(): Promise<{ base: BaseCotacao; info: InfoBaseCotacao } | null> {
  if (!supabase) return lerLocal<{ base: BaseCotacao; info: InfoBaseCotacao } | null>('demo_cotacao_base', null)
  const { data: cab, error } = await supabase
    .from('cotacao_bases')
    .select('id, arquivo, meta, dic, enviado_por, created_at')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!cab) return null
  const { data: lotes, error: e } = await supabase.from('cotacao_base_lotes').select('pedidos').eq('base_id', cab.id).order('parte')
  if (e) throw new Error(e.message)
  return {
    base: { meta: cab.meta, dic: cab.dic, pedidos: (lotes ?? []).flatMap((l) => l.pedidos) },
    info: { arquivo: cab.arquivo, enviada_em: cab.created_at, enviada_por: cab.enviado_por },
  }
}

/** Grava a base nova e apaga as anteriores (o relatório usa só a mais recente). */
export async function salvarBaseCotacao(base: BaseCotacao, email: string) {
  const { meta, dic, pedidos } = base
  if (!supabase) {
    gravarLocal('demo_cotacao_base', { base: { meta, dic, pedidos }, info: { arquivo: meta.fonte, enviada_em: new Date().toISOString(), enviada_por: email } })
    return
  }
  const { data, error } = await supabase
    .from('cotacao_bases')
    .insert({ arquivo: meta.fonte, total_pedidos: meta.pedidos, cancelados: meta.cancelados, meta, dic, enviado_por: email || null })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  // Grava em lotes para não passar do limite de tamanho de cada requisição.
  for (let i = 0, parte = 0; i < pedidos.length; i += 5000, parte++) {
    const { error: e } = await supabase.from('cotacao_base_lotes').insert({ base_id: data.id, parte, pedidos: pedidos.slice(i, i + 5000) })
    if (e) {
      await supabase.from('cotacao_bases').delete().eq('id', data.id)
      throw new Error(e.message)
    }
  }
  await supabase.from('cotacao_bases').delete().neq('id', data.id)
}

// ---------- Base de cidades por CEP (nomes usados na tabela Intelipost) ----------

/** Última base de cidades enviada pela equipe; null se ninguém enviou (vale a base inicial do sistema). */
export async function ultimaBaseCidades(): Promise<BaseCidades | null> {
  if (!supabase) return lerLocal<BaseCidades | null>('demo_cidades_base', null)
  const { data, error } = await supabase.from('cidades_bases').select('arquivo, linhas, enviado_por, created_at').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? { linhas: data.linhas, arquivo: data.arquivo, enviada_em: data.created_at, enviada_por: data.enviado_por } : null
}

/** Grava a base nova e apaga as anteriores. */
export async function salvarBaseCidades(base: BaseCidades) {
  if (!supabase) return gravarLocal('demo_cidades_base', base)
  const { data, error } = await supabase.from('cidades_bases').insert({ arquivo: base.arquivo, linhas: base.linhas, enviado_por: base.enviada_por }).select('id').single()
  if (error) throw new Error(error.message)
  await supabase.from('cidades_bases').delete().neq('id', data.id)
}

// ---------- Base de pedidos do estudo de competitividade ----------

export interface InfoBasePedidos {
  arquivo: string
  enviada_em: string
  enviada_por: string | null
}

/** Última base de pedidos enviada para o estudo de competitividade (compartilhada pela equipe). */
export async function ultimaBasePedidos(): Promise<{ base: BasePedidos; info: InfoBasePedidos } | null> {
  if (!supabase) return lerLocal<{ base: BasePedidos; info: InfoBasePedidos } | null>('demo_pedidos_base', null)
  const { data: cab, error } = await supabase.from('pedidos_bases').select('id, arquivo, meta, dic, enviado_por, created_at').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  if (!cab) return null
  const { data: lotes, error: e } = await supabase.from('pedidos_base_lotes').select('pedidos').eq('base_id', cab.id).order('parte')
  if (e) throw new Error(e.message)
  return {
    base: { meta: cab.meta, dic: cab.dic, pedidos: (lotes ?? []).flatMap((l) => l.pedidos) },
    info: { arquivo: cab.arquivo, enviada_em: cab.created_at, enviada_por: cab.enviado_por },
  }
}

/** Grava a base nova em lotes e apaga as anteriores. */
export async function salvarBasePedidos(base: BasePedidos, email: string, progresso?: (pct: number) => void) {
  const { meta, dic, pedidos } = base
  if (!supabase) {
    // No modo demonstração a base inteira não cabe no navegador: guarda só nesta sessão.
    return
  }
  const { data, error } = await supabase.from('pedidos_bases').insert({ arquivo: meta.fonte, total_pedidos: meta.pedidos, meta, dic, enviado_por: email || null }).select('id').single()
  if (error) throw new Error(error.message)
  const LOTE = 5000
  for (let i = 0, parte = 0; i < pedidos.length; i += LOTE, parte++) {
    const { error: e } = await supabase.from('pedidos_base_lotes').insert({ base_id: data.id, parte, pedidos: pedidos.slice(i, i + LOTE) })
    if (e) {
      await supabase.from('pedidos_bases').delete().eq('id', data.id)
      throw new Error(e.message)
    }
    progresso?.(Math.min(1, (i + LOTE) / pedidos.length))
  }
  await supabase.from('pedidos_bases').delete().neq('id', data.id)
}

/** Última tabela Intelipost usada no estudo de competitividade (a mesma para toda a equipe). */
export async function ultimaTabelaCompetitividade(): Promise<{ tabela: TabelaIntelipost; enviada_em: string; enviada_por: string | null } | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('competitividade_tabelas').select('tabela, enviado_por, created_at').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? { tabela: data.tabela, enviada_em: data.created_at, enviada_por: data.enviado_por } : null
}

export async function salvarTabelaCompetitividade(tabela: TabelaIntelipost, email: string) {
  if (!supabase) return
  const { data, error } = await supabase.from('competitividade_tabelas').insert({ nome: tabela.nome, arquivo: tabela.arquivo, tabela, enviado_por: email || null }).select('id').single()
  if (error) throw new Error(error.message)
  await supabase.from('competitividade_tabelas').delete().neq('id', data.id)
}

/** Troca o nome da transportadora da tabela guardada para a equipe (só existe uma). */
export async function renomearTabelaCompetitividade(tabela: TabelaIntelipost) {
  if (!supabase) return
  const { error } = await supabase.from('competitividade_tabelas').update({ nome: tabela.nome, tabela }).not('id', 'is', null)
  if (error) throw new Error(error.message)
}

// ---------- Prazos de manuseio (prazo adicional dos métodos da Intelipost) ----------

export async function listarPrazosManuseio(): Promise<PrazoMetodo[]> {
  if (!supabase) return lerLocal<PrazoMetodo[]>('demo_prazos_manuseio', [])
  const { data, error } = await supabase
    .from('prazos_manuseio')
    .select('metodo_id, metodo, transportadora, ativo, prazo_atual, coletado_em, novo_prazo, pedido_em, pedido_por')
    .order('metodo')
  if (error) throw new Error(error.message)
  return (data ?? []) as PrazoMetodo[]
}

async function gravarPrazos(lista: PrazoMetodo[]) {
  if (!supabase) return gravarLocal('demo_prazos_manuseio', lista)
  const agora = new Date().toISOString()
  const { error } = await supabase.from('prazos_manuseio').upsert(
    lista.map((p) => ({ ...p, updated_at: agora })),
    { onConflict: 'metodo_id' },
  )
  if (error) throw new Error(error.message)
}

/**
 * Grava a coleta dos prazos atuais. Pedidos de ajuste que já aparecem aplicados
 * (prazo coletado igual ao novo prazo) saem da lista de pendentes.
 */
export async function salvarColetaPrazos(coleta: PrazoColetado[]): Promise<{ lista: PrazoMetodo[]; aplicados: number }> {
  const atuais = new Map((await listarPrazosManuseio()).map((p) => [p.metodo_id, p]))
  const agora = new Date().toISOString()
  let aplicados = 0
  const novos = coleta.map((c): PrazoMetodo => {
    const antes = atuais.get(c.metodo_id)
    atuais.delete(c.metodo_id)
    const aplicado = antes?.novo_prazo != null && antes.novo_prazo === c.prazo_atual
    if (aplicado) aplicados++
    const manter = antes?.novo_prazo != null && !aplicado
    return {
      ...c,
      coletado_em: agora,
      novo_prazo: manter ? antes!.novo_prazo : null,
      pedido_em: manter ? antes!.pedido_em : null,
      pedido_por: manter ? antes!.pedido_por : null,
    }
  })
  await gravarPrazos(novos)
  // Métodos que não vieram na coleta continuam na lista, sem alteração.
  const lista = [...novos, ...atuais.values()].sort((a, b) => a.metodo.localeCompare(b.metodo, 'pt-BR'))
  if (!supabase) gravarLocal('demo_prazos_manuseio', lista)
  return { lista, aplicados }
}

/** Grava os novos prazos pedidos (null = sem ajuste) e devolve a lista atualizada. */
export async function salvarNovosPrazos(lista: PrazoMetodo[], novos: Map<number, number | null>, email: string): Promise<PrazoMetodo[]> {
  const agora = new Date().toISOString()
  const atualizada = lista.map((p): PrazoMetodo => {
    const n = novos.has(p.metodo_id) ? novos.get(p.metodo_id)! : p.novo_prazo
    if (n == null || n === p.prazo_atual) return { ...p, novo_prazo: null, pedido_em: null, pedido_por: null }
    if (n === p.novo_prazo) return p
    return { ...p, novo_prazo: n, pedido_em: agora, pedido_por: email || null }
  })
  await gravarPrazos(atualizada)
  return atualizada
}

// ---------- Transportadoras e tabelas de frete (espelho de Minhas Transportadoras da Intelipost) ----------

const BUCKET_TABELAS = 'tabelas-frete'

export async function listarTransportadoras(): Promise<{ metodos: MetodoTransportadora[]; tabelas: TabelaFrete[] }> {
  if (!supabase)
    return { metodos: lerLocal<MetodoTransportadora[]>('demo_transportadoras', []), tabelas: lerLocal<TabelaFrete[]>('demo_tabelas_frete', []) }
  const [m, t] = await Promise.all([
    supabase.from('transportadoras_metodos').select('metodo_id, metodo, transportadora, provider_id, ativo, atualizado_em').order('metodo'),
    supabase
      .from('tabelas_frete')
      .select('contrato_id, metodo_id, arquivo, cep_origem_ini, cep_origem_fim, inicio_vigencia, ultima_atualizacao, vigente, storage_path, enviado_em, enviado_por'),
  ])
  if (m.error) throw new Error(m.error.message)
  if (t.error) throw new Error(t.error.message)
  return { metodos: (m.data ?? []) as MetodoTransportadora[], tabelas: (t.data ?? []) as TabelaFrete[] }
}

/** Guarda o .xlsx de uma tabela de frete no KiwiSystem e devolve a tabela atualizada. */
export async function enviarArquivoTabela(tabela: TabelaFrete, arquivo: File, email: string): Promise<TabelaFrete> {
  if (!supabase) throw new Error('Envio de arquivos só funciona com o Supabase configurado.')
  const ext = (arquivo.name.split('.').pop() || 'xlsx').toLowerCase()
  const caminho = `${tabela.metodo_id}/${tabela.contrato_id}.${ext}`
  const up = await supabase.storage.from(BUCKET_TABELAS).upload(caminho, arquivo, { upsert: true, contentType: arquivo.type || undefined })
  if (up.error) throw new Error(up.error.message)
  const nova = { ...tabela, storage_path: caminho, enviado_em: new Date().toISOString(), enviado_por: email || null }
  const { error } = await supabase
    .from('tabelas_frete')
    .update({ storage_path: nova.storage_path, enviado_em: nova.enviado_em, enviado_por: nova.enviado_por })
    .eq('contrato_id', tabela.contrato_id)
  if (error) throw new Error(error.message)
  return nova
}

/** Link temporário (10 min) para baixar o arquivo da tabela guardado no KiwiSystem. */
export async function linkArquivoTabela(caminho: string): Promise<string> {
  if (!supabase) throw new Error('Supabase não configurado.')
  const { data, error } = await supabase.storage.from(BUCKET_TABELAS).createSignedUrl(caminho, 600)
  if (error) throw new Error(error.message)
  return data.signedUrl
}

/** Arquivo da tabela guardado no KiwiSystem, para ler o conteúdo. */
export async function baixarArquivoTabela(caminho: string): Promise<File> {
  if (!supabase) throw new Error('Supabase não configurado.')
  const { data, error } = await supabase.storage.from(BUCKET_TABELAS).download(caminho)
  if (error) throw new Error(error.message)
  return new File([data], caminho.split('/').pop() || 'tabela.xlsx')
}

// ---------- Armazenamento local (modo demonstração) ----------

/** Ajuste da tabela Intelipost na auditoria de uma transportadora (tabela auditoria_regras, fora do repositório). */
export interface RegraAuditoria {
  transportadora: string
  desconto_frete_peso: number
  sem_taxas: string[]
  updated_at?: string
  updated_by?: string | null
}

export async function listarRegrasAuditoria(): Promise<RegraAuditoria[]> {
  if (!supabase) return lerLocal<RegraAuditoria[]>('demo_auditoria_regras', [])
  const { data, error } = await supabase.from('auditoria_regras').select('transportadora, desconto_frete_peso, sem_taxas, updated_at, updated_by')
  if (error) throw new Error(error.message)
  return (data ?? []).map((r) => ({ ...r, desconto_frete_peso: Number(r.desconto_frete_peso) || 0, sem_taxas: r.sem_taxas ?? [] })) as RegraAuditoria[]
}

export async function salvarRegraAuditoria(regra: RegraAuditoria, email: string): Promise<void> {
  const linha = { transportadora: regra.transportadora, desconto_frete_peso: regra.desconto_frete_peso, sem_taxas: regra.sem_taxas, updated_at: new Date().toISOString(), updated_by: email || null }
  if (!supabase) {
    const lista = lerLocal<RegraAuditoria[]>('demo_auditoria_regras', []).filter((r) => r.transportadora !== regra.transportadora)
    return gravarLocal('demo_auditoria_regras', [...lista, linha])
  }
  const { error } = await supabase.from('auditoria_regras').upsert(linha, { onConflict: 'transportadora' })
  if (error) throw new Error(error.message)
}

// ---------- Histórico da Auditoria de Frete (tabelas auditoria_faturas e auditoria_ctes) ----------

export interface FaturaAuditada {
  id?: string
  transportadora: string
  fatura: string
  arquivo: string | null
  cnpj: string | null
  qtd_ctes: number
  total_cobrado: number
  total_tabela: number
  cobrado_auditado: number
  a_mais: number
  a_menos: number
  corretos: number
  nao_auditados: number
  auditado_em?: string
  auditado_por?: string | null
}

export interface CteAuditadoSalvo {
  id?: number
  fatura_id?: string
  transportadora: string
  fatura: string
  cte: string
  ctrc: string
  tipo: string
  emissao: string | null
  nf: string
  serie: string
  cep: string
  cidade: string
  uf: string
  valor_nf: number
  peso: number
  metodo: string
  cobrado: number
  tabela: number | null
  diferenca: number | null
  resultado: string
  composicao: Record<string, number>
  detalhe: unknown
  motivo: string
}

const precisaSupabase = () => {
  if (!supabase) throw new Error('O histórico da auditoria precisa do Supabase.')
  return supabase
}

/** Grava (ou substitui, se a mesma fatura da mesma transportadora já foi auditada) a fatura e os CT-es dela. */
export async function salvarFaturaAuditada(f: FaturaAuditada, ctes: CteAuditadoSalvo[], email: string): Promise<string> {
  const sb = precisaSupabase()
  const { data, error } = await sb
    .from('auditoria_faturas')
    .upsert({ ...f, auditado_em: new Date().toISOString(), auditado_por: email || null }, { onConflict: 'transportadora,fatura' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id as string
  const del = await sb.from('auditoria_ctes').delete().eq('fatura_id', id)
  if (del.error) throw new Error(del.error.message)
  for (let i = 0; i < ctes.length; i += 500) {
    const { error: e2 } = await sb.from('auditoria_ctes').insert(ctes.slice(i, i + 500).map((c) => ({ ...c, fatura_id: id })))
    if (e2) throw new Error(e2.message)
  }
  return id
}

/** CT-es já guardados no histórico com alguma dessas notas (número da NF sem zeros à esquerda). */
export async function buscarNotasAuditadas(nfs: string[]): Promise<(CteAuditadoSalvo & { auditado_em: string | null })[]> {
  const sb = precisaSupabase()
  const unicas = [...new Set(nfs.filter(Boolean))]
  const out: (CteAuditadoSalvo & { auditado_em: string | null })[] = []
  for (let i = 0; i < unicas.length; i += 200) {
    const { data, error } = await sb
      .from('auditoria_ctes')
      .select('fatura_id, transportadora, fatura, cte, ctrc, tipo, emissao, nf, serie, cobrado, tabela, diferenca, resultado, auditoria_faturas(auditado_em)')
      .in('nf', unicas.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const fat = r.auditoria_faturas as { auditado_em?: string } | null
      out.push({ ...(r as unknown as CteAuditadoSalvo), auditado_em: fat?.auditado_em ?? null })
    }
  }
  return out
}

export async function listarFaturasAuditadas(): Promise<FaturaAuditada[]> {
  const sb = precisaSupabase()
  const { data, error } = await sb.from('auditoria_faturas').select('*').order('auditado_em', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as FaturaAuditada[]
}

export async function listarCtesDaFatura(faturaId: string): Promise<CteAuditadoSalvo[]> {
  const sb = precisaSupabase()
  const out: CteAuditadoSalvo[] = []
  for (let de = 0; ; de += 1000) {
    const { data, error } = await sb.from('auditoria_ctes').select('*').eq('fatura_id', faturaId).order('id').range(de, de + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as CteAuditadoSalvo[]))
    if (!data || data.length < 1000) return out
  }
}

export async function excluirFaturaAuditada(faturaId: string): Promise<void> {
  const sb = precisaSupabase()
  const { error } = await sb.from('auditoria_faturas').delete().eq('id', faturaId)
  if (error) throw new Error(error.message)
}

function lerLocal<T>(chave: string, padrao: T): T {
  try {
    const v = localStorage.getItem(chave)
    return v ? (JSON.parse(v) as T) : padrao
  } catch {
    return padrao
  }
}

function gravarLocal(chave: string, valor: unknown) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor))
  } catch {
    // Sem armazenamento disponível: os dados ficam só na sessão.
  }
}

// ---------- Base de pedidos da Intelipost (conferência da auditoria) ----------
/** Grava (atualiza ou acrescenta) os pedidos da exportação da Intelipost, em lotes. */
export async function salvarPedidosIntelipost(pedidos: PedidoIntelipost[], progresso?: (feitos: number) => void): Promise<void> {
  const sb = precisaSupabase()
  const agora = new Date().toISOString()
  // A mesma chave repetida no mesmo lote faz o upsert falhar: fica a última.
  const unicos = [...new Map(pedidos.map((p) => [`${p.serie}|${p.nf}|${p.pedido}`, p])).values()]
  for (let i = 0; i < unicos.length; i += 2000) {
    const { error } = await sb.from('auditoria_pedidos').upsert(unicos.slice(i, i + 2000).map((p) => ({ ...p, atualizado_em: agora })), { onConflict: 'serie,nf,pedido' })
    if (error) throw new Error(error.message)
    progresso?.(Math.min(i + 2000, unicos.length))
  }
}

/** Quantos pedidos há na base, do mais antigo ao mais recente, e quando foi o último envio. */
export async function resumoPedidosIntelipost(): Promise<{ total: number; de: string | null; ate: string | null; atualizado: string | null }> {
  const sb = precisaSupabase()
  const [qtd, velho, novo, ult] = await Promise.all([
    sb.from('auditoria_pedidos').select('nf', { count: 'exact', head: true }),
    sb.from('auditoria_pedidos').select('criado_em').not('criado_em', 'is', null).order('criado_em').limit(1),
    sb.from('auditoria_pedidos').select('criado_em').not('criado_em', 'is', null).order('criado_em', { ascending: false }).limit(1),
    sb.from('auditoria_pedidos').select('atualizado_em').order('atualizado_em', { ascending: false }).limit(1),
  ])
  const erro = qtd.error ?? velho.error ?? novo.error ?? ult.error
  if (erro) throw new Error(erro.message)
  return { total: qtd.count ?? 0, de: velho.data?.[0]?.criado_em ?? null, ate: novo.data?.[0]?.criado_em ?? null, atualizado: ult.data?.[0]?.atualizado_em ?? null }
}

/** Pedidos da base com essas notas (número da NF sem zeros à esquerda). */
export async function buscarPedidosPorNf(nfs: string[]): Promise<PedidoIntelipost[]> {
  const sb = precisaSupabase()
  const unicas = [...new Set(nfs.filter(Boolean))]
  const out: PedidoIntelipost[] = []
  for (let i = 0; i < unicas.length; i += 200) {
    const { data, error } = await sb.from('auditoria_pedidos').select('serie, nf, pedido, cep, uf, cidade, valor_nf, peso, metodo, transportadora, criado_em').in('nf', unicas.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const r of data ?? []) out.push({ ...(r as PedidoIntelipost), valor_nf: r.valor_nf === null ? null : Number(r.valor_nf), peso: r.peso === null ? null : Number(r.peso) })
  }
  return out
}
