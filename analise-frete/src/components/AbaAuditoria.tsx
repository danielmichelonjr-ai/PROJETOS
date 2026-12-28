import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  auditarFatura,
  chaveTransportadora,
  cnpjEmitente,
  lembrarCnpj,
  lerFaturaSsw,
  regrasDaTransportadora,
  textoDoArquivo,
  transportadoraDoCnpj,
  TOLERANCIA,
  type CteAuditado,
  type CteFatura,
  type ResultadoCte,
} from '../lib/auditoria'
import { buscarNotasAuditadas, buscarPedidosPorNf, listarRegrasAuditoria, resumoPedidosIntelipost, salvarPedidosIntelipost, listarTransportadoras, salvarFaturaAuditada, salvarRegraAuditoria, type RegraAuditoria } from '../lib/dados'
import { NOMES_TAXAS, type AjusteSimulacao } from '../lib/tabelaIntelipost'
import { num } from '../lib/formato'
import { conferirComPedido, lerPedidosIntelipost, ROTULO_CAMPO, type CampoConferido, type Divergencia, type PedidoIntelipost } from '../lib/pedidosIntelipost'
import { lerTabelasVigentes } from '../lib/leilao'
import { baixarXlsx } from '../lib/planilha'
import type { MetodoTransportadora, TabelaFrete } from '../lib/transportadoras'

// Auditoria de faturas de frete: confere cada CT-e da fatura com a tabela vigente da Intelipost.

const ROTULO: Record<ResultadoCte, string> = { a_mais: 'Cobrado a mais', a_menos: 'Cobrado a menos', ok: 'Correto', nao_auditado: 'Não auditado' }
const CURTO: Record<ResultadoCte, string> = { a_mais: 'A mais', a_menos: 'A menos', ok: 'OK', nao_auditado: 'Não auditado' }
const COR: Partial<Record<ResultadoCte, string>> = { a_mais: '#ff6b6b', a_menos: '#EBC743', ok: '#4caf50' }
const moeda = (x: number | null) => (x === null ? '—' : x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const r2 = (x: number) => Math.round(x * 100) / 100
const dataBr = (s: string) => (s ? s.split('-').reverse().join('/') : '—')

interface Fatura {
  id: string
  nome: string
  ctes: CteFatura[]
  cnpj: string
  transp: string
}

/** CT-e auditado com o arquivo de origem, a transportadora e o número da fatura (do SSW, ou o nome do arquivo). */
type CteDaFatura = CteAuditado & { arquivo: string; transportadora: string; numFatura: string }

/** Nota que já apareceu em outra fatura (no histórico ou nesta mesma auditoria). */
interface NotaRepetida {
  chave: string
  nf: string
  serie: string
  atual: CteDaFatura
  outra: { transportadora: string; fatura: string; cte: string; tipo: string; cobrado: number | null; quando: string }
}

const semZeros = (s: string) => (s || '').replace(/^0+(?=\d)/, '')
const chaveCte = (c: { transportadora: string; numFatura: string; cte: string }) => `${c.transportadora}|${c.numFatura}|${c.cte}`

interface Resumo {
  qtd: Record<ResultadoCte, number>
  ctes: number
  faturas: Set<string>
  cobrado: number
  esperado: number
  cobradoAuditado: number
  aMais: number
  aMenos: number
}

const novoResumo = (): Resumo => ({ qtd: { ok: 0, a_mais: 0, a_menos: 0, nao_auditado: 0 }, ctes: 0, faturas: new Set(), cobrado: 0, esperado: 0, cobradoAuditado: 0, aMais: 0, aMenos: 0 })

function somar(r: Resumo, c: CteDaFatura) {
  r.qtd[c.resultado]++
  r.ctes++
  r.faturas.add(`${c.transportadora}|${c.numFatura}`)
  r.cobrado += c.cobrado
  if (c.esperado !== null) {
    r.esperado += c.esperado
    r.cobradoAuditado += c.cobrado
  }
  if (c.resultado === 'a_mais') r.aMais += c.diferenca!
  if (c.resultado === 'a_menos') r.aMenos += c.diferenca!
}

const cnpjTxt = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')

export default function AbaAuditoria({ email = '' }: { email?: string }) {
  const [metodos, setMetodos] = useState<MetodoTransportadora[]>([])
  const [tabelas, setTabelas] = useState<TabelaFrete[]>([])
  const [faturas, setFaturas] = useState<Fatura[]>([])
  const [res, setRes] = useState<CteDaFatura[] | null>(null)
  const [lendo, setLendo] = useState('')
  const [erro, setErro] = useState('')
  const [ver, setVer] = useState<ResultadoCte | 'todos'>('todos')
  const [filtroT, setFiltroT] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [regrasDb, setRegrasDb] = useState<Map<string, RegraAuditoria>>(new Map())
  const [regrasErro, setRegrasErro] = useState('')
  const [editando, setEditando] = useState<{ transp: string; desconto: string; sem: string[] } | null>(null)
  const [repetidas, setRepetidas] = useState<NotaRepetida[]>([])
  const [avisoAberto, setAvisoAberto] = useState(false)
  const [historico, setHistorico] = useState('')
  const [basePedidos, setBasePedidos] = useState<{ total: number; de: string | null; ate: string | null; atualizado: string | null } | null>(null)
  const [pedidosMsg, setPedidosMsg] = useState('')
  const [enviandoPedidos, setEnviandoPedidos] = useState(false)
  const [passos, setPassos] = useState(false)
  const [conferencia, setConferencia] = useState<Map<string, { pedido: PedidoIntelipost | null; divergencias: Divergencia[] }> | null>(null)
  const [verCampo, setVerCampo] = useState<CampoConferido | ''>('')

  const carregarBasePedidos = () =>
    resumoPedidosIntelipost()
      .then(setBasePedidos)
      .catch((e) => setPedidosMsg(`Base de pedidos indisponível: ${(e as Error).message}. Rode o SQL auditoria_pedidos.sql no Supabase.`))
  useEffect(() => {
    carregarBasePedidos()
  }, [])

  async function subirPedidos(arquivo?: File | null) {
    if (!arquivo || enviandoPedidos) return
    setEnviandoPedidos(true)
    try {
      setPedidosMsg('Lendo o Excel da Intelipost…')
      const ps = await lerPedidosIntelipost(arquivo, (n) => setPedidosMsg(`Lendo o Excel da Intelipost: ${num(n)} pedidos…`))
      if (!ps.length) throw new Error('Nenhum pedido com nota fiscal no arquivo.')
      await salvarPedidosIntelipost(ps, (n) => setPedidosMsg(`Guardando a base de pedidos: ${num(n)} de ${num(ps.length)}…`))
      setPedidosMsg(`${num(ps.length)} pedidos guardados.`)
      await carregarBasePedidos()
      if (res) await conferirPedidos(res)
    } catch (e) {
      setPedidosMsg((e as Error).message)
    } finally {
      setEnviandoPedidos(false)
    }
  }

  /** Confere cada CT-e com o pedido da Intelipost da mesma NF: nota, peso, valor da NF, CEP e transportadora. */
  async function conferirPedidos(todos: CteDaFatura[]) {
    setConferencia(null)
    setVerCampo('')
    try {
      const pedidos = await buscarPedidosPorNf(todos.map((c) => semZeros(c.nf)))
      if (!pedidos.length) return
      const porNf = new Map<string, PedidoIntelipost[]>()
      for (const p of pedidos) {
        if (!porNf.has(p.nf)) porNf.set(p.nf, [])
        porNf.get(p.nf)!.push(p)
      }
      const m = new Map<string, { pedido: PedidoIntelipost | null; divergencias: Divergencia[] }>()
      for (const c of todos) m.set(chaveCte(c), conferirComPedido(c, c.transportadora, porNf.get(semZeros(c.nf)) ?? []))
      setConferencia(m)
    } catch (e) {
      setPedidosMsg(`Conferência com os pedidos: ${(e as Error).message}`)
    }
  }

  const divergencias = useMemo(() => {
    if (!res || !conferencia) return []
    const out: { c: CteDaFatura; d: Divergencia; pedido: PedidoIntelipost | null }[] = []
    for (const c of res) {
      const r = conferencia.get(chaveCte(c))
      for (const d of r?.divergencias ?? []) out.push({ c, d, pedido: r!.pedido })
    }
    return out
  }, [res, conferencia])
  const qtdPorCampo = useMemo(() => {
    const q: Partial<Record<CampoConferido, number>> = {}
    for (const { d } of divergencias) q[d.campo] = (q[d.campo] ?? 0) + 1
    return q
  }, [divergencias])

  // Aviso simples: cada nota repetida uma vez, com as faturas em que aparece (transportadora só quando há mais de uma).
  const notasDuplicadas = useMemo(() => {
    const m = new Map<string, Map<string, string>>()
    for (const r of repetidas) {
      const nota = `${r.nf}-${r.serie}`
      if (!m.has(nota)) m.set(nota, new Map())
      const f = m.get(nota)!
      f.set(`${r.atual.transportadora}|${r.atual.numFatura}`, r.atual.transportadora)
      f.set(`${r.outra.transportadora}|${r.outra.fatura}`, r.outra.transportadora)
    }
    return [...m.entries()].map(([nota, f]) => {
      const varias = new Set(f.values()).size > 1
      const faturas = [...f.keys()]
        .map((k) => k.split('|'))
        .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR', { numeric: true }))
        .map(([t, n]) => (varias ? `${n} (${t})` : n))
        .join(', ')
      return { nota, faturas }
    })
  }, [repetidas])

  useEffect(() => {
    listarTransportadoras()
      .then(({ metodos, tabelas }) => (setMetodos(metodos), setTabelas(tabelas)))
      .catch((e) => setErro(e.message))
    listarRegrasAuditoria()
      .then((l) => setRegrasDb(new Map(l.map((r) => [r.transportadora, r]))))
      .catch((e) => setRegrasErro(`Regras da auditoria indisponíveis (${e.message}). Rode o SQL auditoria_regras.sql no Supabase.`))
  }, [])

  const ajusteDe = (t: string, mapa = regrasDb): AjusteSimulacao => {
    const r = mapa.get(chaveTransportadora(t))
    return r ? { descontoFretePeso: r.desconto_frete_peso || 0, semTaxas: r.sem_taxas ?? [] } : {}
  }

  async function salvarAjuste() {
    if (!editando) return
    const regra: RegraAuditoria = { transportadora: chaveTransportadora(editando.transp), desconto_frete_peso: Number(editando.desconto.replace(',', '.')) || 0, sem_taxas: editando.sem }
    try {
      await salvarRegraAuditoria(regra, email)
      const mapa = new Map(regrasDb).set(regra.transportadora, regra)
      setRegrasDb(mapa)
      setEditando(null)
      if (res) await auditarTodas(faturas, mapa)
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  const transportadoras = useMemo(() => [...new Set(metodos.map((m) => m.transportadora).filter((t): t is string => !!t))].sort((a, b) => a.localeCompare(b)), [metodos])

  async function abrir(arquivos?: FileList | null) {
    if (!arquivos?.length) return
    setErro('')
    const novas: Fatura[] = []
    const erros: string[] = []
    for (const f of Array.from(arquivos)) {
      try {
        const ctes = lerFaturaSsw(await textoDoArquivo(f))
        const cnpj = cnpjEmitente(ctes.find((c) => c.chave)?.chave ?? '')
        const conhecida = transportadoraDoCnpj(cnpj)
        const t = (conhecida && transportadoras.find((x) => x.toUpperCase() === conhecida.toUpperCase())) || ''
        novas.push({ id: `${f.name}-${f.size}-${f.lastModified}`, nome: f.name, ctes, cnpj, transp: t })
      } catch (e) {
        erros.push(`${f.name}: ${(e as Error).message}`)
      }
    }
    const ids = new Set(novas.map((n) => n.id))
    const lista = [...faturas.filter((f) => !ids.has(f.id)), ...novas]
    setFaturas(lista)
    if (erros.length) setErro(erros.join(' · '))
    if (lista.length && lista.every((f) => f.transp)) await auditarTodas(lista)
    else setRes(null)
  }

  function trocarTransp(id: string, t: string) {
    setFaturas((l) => l.map((f) => (f.id === id ? { ...f, transp: t } : f)))
    setRes(null)
  }

  function remover(id: string) {
    const lista = faturas.filter((f) => f.id !== id)
    setFaturas(lista)
    setRes((r) => (r ? r.filter((c) => c.arquivo !== faturas.find((f) => f.id === id)?.nome) : r))
    if (!lista.length) setRes(null)
  }

  // Uma auditoria por vez: duas rodando juntas gravariam os CT-es em dobro no histórico.
  const rodando = useRef(false)
  async function auditarTodas(lista = faturas, mapa = regrasDb) {
    const prontas = lista.filter((f) => f.transp)
    if (!prontas.length || rodando.current) return
    rodando.current = true
    setErro('')
    try {
      const lidas = await lerTabelasVigentes(metodos, tabelas, (f, n) => setLendo(`Lendo as tabelas de frete: ${f} de ${n}…`))
      const todos: CteDaFatura[] = []
      for (const f of prontas) {
        lembrarCnpj(f.cnpj, f.transp)
        for (const c of auditarFatura(f.ctes, f.transp, lidas, ajusteDe(f.transp, mapa))) todos.push({ ...c, arquivo: f.nome, transportadora: f.transp, numFatura: semZeros(c.fatura) || f.nome.replace(/\.[^.]+$/, '') })
      }
      setRes(todos)
      await guardarNoHistorico(todos)
      await conferirPedidos(todos)
      setVer('todos')
      setFiltroT('')
      const faltam = lista.length - prontas.length
      if (faltam) setErro(`${faltam} fatura(s) sem transportadora ficaram de fora: escolha a transportadora e audite de novo.`)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      rodando.current = false
      setLendo('')
    }
  }

  /** Confere notas já auditadas (histórico e esta auditoria) e grava cada fatura no histórico. */
  async function guardarNoHistorico(todos: CteDaFatura[]) {
    setRepetidas([])
    setHistorico('Conferindo o histórico de faturas auditadas…')
    try {
      const grupos = new Map<string, CteDaFatura[]>()
      for (const c of todos) {
        const k = `${c.transportadora}|${c.numFatura}`
        if (!grupos.has(k)) grupos.set(k, [])
        grupos.get(k)!.push(c)
      }
      const anteriores = await buscarNotasAuditadas(todos.map((c) => semZeros(c.nf)))
      const rep: NotaRepetida[] = []
      const vistas = new Map<string, CteDaFatura[]>()
      for (const c of todos) {
        const nf = semZeros(c.nf)
        const serie = semZeros(c.serie)
        const k = `${nf}-${serie}`
        for (const a of anteriores) {
          if (a.nf !== nf || semZeros(a.serie) !== serie) continue
          if (a.transportadora === c.transportadora && a.fatura === c.numFatura) continue
          rep.push({ chave: chaveCte(c), nf, serie, atual: c, outra: { transportadora: a.transportadora, fatura: a.fatura, cte: a.cte, tipo: a.tipo, cobrado: a.cobrado, quando: a.auditado_em ? new Date(a.auditado_em).toLocaleDateString('pt-BR') : '' } })
        }
        for (const o of vistas.get(k) ?? []) {
          rep.push({ chave: chaveCte(c), nf, serie, atual: c, outra: { transportadora: o.transportadora, fatura: o.numFatura, cte: o.cte, tipo: o.tipo, cobrado: o.cobrado, quando: o.transportadora === c.transportadora && o.numFatura === c.numFatura ? 'na mesma fatura' : 'nesta auditoria' } })
        }
        vistas.set(k, [...(vistas.get(k) ?? []), c])
      }
      for (const [, cs] of grupos) {
        const r = novoResumo()
        for (const c of cs) somar(r, c)
        const f0 = cs[0]
        const fat = faturas.find((f) => f.nome === f0.arquivo)
        await salvarFaturaAuditada(
          {
            transportadora: f0.transportadora, fatura: f0.numFatura, arquivo: f0.arquivo, cnpj: fat?.cnpj || null, qtd_ctes: r.ctes,
            total_cobrado: r2(r.cobrado), total_tabela: r2(r.esperado), cobrado_auditado: r2(r.cobradoAuditado), a_mais: r2(r.aMais), a_menos: r2(r.aMenos),
            corretos: r.qtd.ok, nao_auditados: r.qtd.nao_auditado,
          },
          cs.map((c) => ({
            transportadora: c.transportadora, fatura: c.numFatura, cte: c.cte, ctrc: c.ctrc, tipo: c.tipo, emissao: c.emissao || null, nf: semZeros(c.nf), serie: semZeros(c.serie),
            cep: c.cepDestino, cidade: c.cidade, uf: c.uf, valor_nf: c.valorNf, peso: c.pesoUsado, metodo: c.metodo, cobrado: c.cobrado, tabela: c.esperado, diferenca: c.diferenca,
            resultado: c.resultado, composicao: c.composicao, detalhe: c.detalhe, motivo: c.motivo,
          })),
          email,
        )
      }
      setRepetidas(rep)
      setAvisoAberto(rep.length > 0)
      setHistorico(`${grupos.size} fatura(s) guardada(s) no histórico.`)
    } catch (e) {
      setHistorico(`Histórico não gravado: ${(e as Error).message}. Rode o SQL auditoria_historico.sql no Supabase.`)
    }
  }

  const repetidasPorCte = useMemo(() => new Set(repetidas.map((r) => r.chave)), [repetidas])

  const porTransp = useMemo(() => {
    const m = new Map<string, Resumo>()
    for (const c of res ?? []) {
      if (!m.has(c.transportadora)) m.set(c.transportadora, novoResumo())
      somar(m.get(c.transportadora)!, c)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [res])

  const filtrados = useMemo(() => (res ?? []).filter((c) => !filtroT || c.transportadora === filtroT), [res, filtroT])

  const resumo = useMemo(() => {
    const r = novoResumo()
    for (const c of filtrados) somar(r, c)
    return r
  }, [filtrados])

  const lista = useMemo(() => {
    const l = filtrados.filter((c) => ver === 'todos' || c.resultado === ver)
    return [...l].sort((a, b) => (b.diferenca ?? -1e9) - (a.diferenca ?? -1e9))
  }, [filtrados, ver])

  async function exportar() {
    if (!res) return
    const cab = ['Transportadora', 'Fatura', 'Resultado', 'CT-e', 'CTRC', 'Tipo', 'Emissão', 'Série', 'NF', 'Pedido', 'Cidade', 'UF', 'CEP', 'Valor NF', 'Peso real', 'M3', 'Peso calc. transp.', 'Peso usado', 'Método', 'Cobrado', 'Tabela', 'Diferença', 'Alíquota fatura', 'Composição na fatura', 'Cálculo pela tabela', 'Observação']
    const nomes = [...new Set(res.map((c) => c.transportadora))]
    await baixarXlsx(`Auditoria ${nomes.length === 1 ? nomes[0] : `${nomes.length} transportadoras`} - ${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`, [
      {
        nome: 'Resumo',
        cabecalho: ['Transportadora', 'Faturas', 'CT-es', 'Total das faturas', 'Cobrado nos auditados', 'Pela tabela', 'Diferença', 'Cobrado a mais (R$)', 'Cobrado a menos (R$)', 'A mais (qtd)', 'A menos (qtd)', 'Corretos', 'Não auditados'],
        linhas: porTransp.map(([t, r]) => [t, r.faturas.size, r.ctes, r2(r.cobrado), r2(r.cobradoAuditado), r2(r.esperado), r2(r.cobradoAuditado - r.esperado), r2(r.aMais), r2(r.aMenos), r.qtd.a_mais, r.qtd.a_menos, r.qtd.ok, r.qtd.nao_auditado]),
      },
      ...(repetidas.length
        ? [
            {
              nome: 'Notas repetidas',
              cabecalho: ['NF', 'Série', 'Transportadora', 'Fatura', 'CT-e', 'Tipo', 'Cobrado', 'Já auditada na fatura', 'Da transportadora', 'CT-e anterior', 'Tipo anterior', 'Cobrado antes', 'Quando'],
              linhas: repetidas.map((r) => [r.nf, r.serie, r.atual.transportadora, r.atual.numFatura, r.atual.cte, r.atual.tipo, r.atual.cobrado, r.outra.fatura, r.outra.transportadora, r.outra.cte, r.outra.tipo, r.outra.cobrado, r.outra.quando]),
            },
          ]
        : []),
      ...(divergencias.length
        ? [
            {
              nome: 'Conferência pedidos',
              cabecalho: ['NF', 'Série', 'Pedido', 'Transportadora', 'Fatura', 'CT-e', 'Diferença em', 'Na fatura', 'No pedido Intelipost'],
              linhas: divergencias.map(({ c, d, pedido }) => [c.nf, c.serie, pedido?.pedido ?? '', c.transportadora, c.numFatura, c.cte, ROTULO_CAMPO[d.campo], d.fatura, d.pedido]),
            },
          ]
        : []),
      {
        nome: 'CT-es',
        cabecalho: cab,
        linhas: res.map((c) => [
          c.transportadora, c.numFatura, ROTULO[c.resultado], c.cte, c.ctrc, c.tipo, dataBr(c.emissao), c.serie, c.nf, c.pedido, c.cidade, c.uf, c.cepDestino, c.valorNf, c.pesoReal, c.m3, c.pesoCalc, c.pesoUsado,
          c.metodo, c.cobrado, c.esperado, c.diferenca, c.aliquota,
          Object.entries(c.composicao).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('; '),
          c.detalhe.filter((d) => !d.info).map((d) => `${d.item} ${d.valor.toFixed(2)}`).join('; '),
          c.motivo,
        ]),
      },
    ])
  }

  const transpsDasFaturas = [...new Set(faturas.map((f) => f.transp).filter(Boolean))]

  return (
    <>
      <h2>Auditoria de Frete</h2>
      <p className="suave" style={{ maxWidth: 860 }}>
        Suba uma ou várias faturas das transportadoras no padrão SSW (relatório "Composição dos fretes dos CTRCs", em CSV). Cada CT-e é recalculado pela tabela vigente da
        Intelipost guardada no KiwiSystem: o método sai da transportadora e da série da NF (ex.: série 25 = Filial SP), com o peso maior entre real e cubado, ad
        valorem e taxas sobre o valor da NF, as regras próprias da transportadora e o ICMS da origem. Diferenças de até {moeda(TOLERANCIA)} contam como corretas.
      </p>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="linha" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <b>Base de pedidos Intelipost</b>
          <span className="suave">
            {basePedidos
              ? basePedidos.total
                ? `${num(basePedidos.total)} pedidos${basePedidos.de ? ` criados de ${dataBr(basePedidos.de)} a ${dataBr(basePedidos.ate ?? '')}` : ''} · atualizada em ${basePedidos.atualizado ? new Date(basePedidos.atualizado).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}`
                : 'vazia: suba a exportação de pedidos antes de auditar'
              : ''}
          </span>
          <a className="btn" style={{ textDecoration: 'none' }} href="https://secure.intelipost.com.br/order/management" target="_blank" rel="noreferrer" onClick={() => setPassos(true)}>
            Coletar pedidos na Intelipost
          </a>
          <label className={`btn ${basePedidos && !basePedidos.total ? 'primario' : ''}`} style={{ opacity: enviandoPedidos ? 0.6 : 1 }}>
            <input type="file" accept=".xlsx" hidden disabled={enviandoPedidos} onChange={(e) => (subirPedidos(e.target.files?.[0]), (e.target.value = ''))} />
            Subir Excel de pedidos
          </label>
        </div>
        {passos && (
          <ol className="suave" style={{ margin: '8px 0 0', paddingLeft: 20 }}>
            <li>Na Intelipost (abriu em outra aba), em Gestão de Pedidos, clique em Personalizar e escolha 90 dias.</li>
            <li>Desça até a Lista de pedidos e clique em "Exportar todos os pedidos". Quando o relatório ficar pronto, clique em "Fazer download".</li>
            <li>Volte aqui e clique em "Subir Excel de pedidos" com o arquivo baixado (transactions_….xlsx). Pedidos que já estão na base são atualizados.</li>
          </ol>
        )}
        {pedidosMsg && <p className="suave" style={{ marginBottom: 0 }}>{pedidosMsg}</p>}
      </div>

      <div className="card">
        <div className="linha" style={{ alignItems: 'center' }}>
          <label className="btn primario">
            <input type="file" accept=".csv,.txt" multiple hidden onChange={(e) => (abrir(e.target.files), (e.target.value = ''))} />
            Subir faturas
          </label>
          <button className="btn" disabled={!faturas.length || !!lendo} onClick={() => auditarTodas()}>
            Auditar {faturas.length > 1 ? `as ${faturas.length} faturas` : ''}
          </button>
          {res && (
            <button className="btn" onClick={exportar}>
              Baixar Excel
            </button>
          )}
          {faturas.length > 0 && (
            <button className="btn" onClick={() => (setFaturas([]), setRes(null), setErro(''))}>
              Limpar
            </button>
          )}
          <span className="suave">Pode escolher vários arquivos de uma vez, de transportadoras diferentes.</span>
        </div>
        {faturas.length > 0 && (
          <table style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Fatura</th>
                <th className="num">CT-es</th>
                <th>Emitente</th>
                <th>Transportadora</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {faturas.map((f) => (
                <tr key={f.id}>
                  <td>{f.nome}</td>
                  <td className="num">{num(f.ctes.length)}</td>
                  <td className="suave">{f.cnpj ? cnpjTxt(f.cnpj) : '—'}</td>
                  <td>
                    <select value={f.transp} onChange={(e) => trocarTransp(f.id, e.target.value)} style={{ minWidth: 200 }}>
                      <option value="">Escolha (fica lembrada pelo CNPJ)…</option>
                      {transportadoras.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button className="btn pequeno" onClick={() => remover(f.id)}>
                      Tirar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {transpsDasFaturas.map((t) => {
          const regras = regrasDaTransportadora(t, ajusteDe(t))
          return (
            <p key={t} className="suave" style={{ marginBottom: 0 }}>
              Regras de {t}: {regras.length ? regras.join(' · ') : 'nenhuma'}{' '}
              {!editando && !regrasErro && (
                <button className="btn pequeno" style={{ marginLeft: 8 }} onClick={() => { const a = ajusteDe(t); setEditando({ transp: t, desconto: a.descontoFretePeso ? String(a.descontoFretePeso).replace('.', ',') : '', sem: a.semTaxas ?? [] }) }}>
                  Ajustes da tabela
                </button>
              )}
            </p>
          )
        })}
        {editando && (
          <div className="card" style={{ marginTop: 10, background: 'rgba(255,255,255,0.03)' }}>
            <p style={{ marginTop: 0 }}>
              <b>Ajustes da tabela Intelipost para {editando.transp}</b> <span className="suave">(guardados no Supabase, valem para toda a equipe)</span>
            </p>
            <div className="linha" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="campo" style={{ flex: '0 0 230px' }}>
                <label>Desconto em todas as faixas de frete peso (R$)</label>
                <input value={editando.desconto} placeholder="0,00" onChange={(e) => setEditando({ ...editando, desconto: e.target.value })} />
              </div>
            </div>
            <p className="suave" style={{ marginBottom: 4 }}>Taxas da tabela que a transportadora não cobra:</p>
            <div className="linha" style={{ flexWrap: 'wrap', gap: 12 }}>
              {NOMES_TAXAS.map((n) => (
                <label key={n} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" checked={editando.sem.includes(n)} onChange={(e) => setEditando({ ...editando, sem: e.target.checked ? [...editando.sem, n] : editando.sem.filter((x) => x !== n) })} />
                  {n}
                </label>
              ))}
            </div>
            <div className="linha" style={{ marginTop: 10 }}>
              <button className="btn primario" onClick={salvarAjuste}>Salvar e auditar de novo</button>
              <button className="btn" onClick={() => setEditando(null)}>Cancelar</button>
            </div>
          </div>
        )}
        {regrasErro && <p className="suave">{regrasErro}</p>}
        {lendo && <p className="suave">{lendo}</p>}
        {historico && !lendo && <p className="suave" style={{ marginBottom: 0 }}>{historico}</p>}
        {erro && <p className="erro">{erro}</p>}
      </div>

      {avisoAberto && repetidas.length > 0 && (
        <div className="modal-fundo">
          <div className="modal">
            <h3 style={{ marginTop: 0 }}>Notas fiscais duplicadas</h3>
            <div style={{ maxHeight: '55vh', overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Nota fiscal</th>
                    <th>Faturas relacionadas</th>
                  </tr>
                </thead>
                <tbody>
                  {notasDuplicadas.map((d, i) => (
                    <tr key={d.nota}>
                      <td>{i + 1}</td>
                      <td>
                        <b>{d.nota}</b>
                      </td>
                      <td>{d.faturas}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="linha" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
              <button className="btn primario" onClick={() => setAvisoAberto(false)}>
                OK, ciente
              </button>
            </div>
          </div>
        </div>
      )}

      {res && (
        <>
          {repetidas.length > 0 && (
            <div className="card" style={{ marginTop: 14, borderLeft: '3px solid #ff6b6b' }}>
              <b>Notas já auditadas em outra fatura ({num(repetidas.length)})</b> <span className="suave">para analisar se houve cobrança em duplicidade</span>
              <table style={{ marginTop: 8 }}>
                <thead>
                  <tr>
                    <th>NF-série</th>
                    <th>Nesta auditoria</th>
                    <th className="num">Cobrado</th>
                    <th>Já auditada em</th>
                    <th className="num">Cobrado antes</th>
                  </tr>
                </thead>
                <tbody>
                  {repetidas.map((r, i) => (
                    <tr key={i}>
                      <td>
                        {r.nf}-{r.serie}
                      </td>
                      <td className="quebra" style={{ whiteSpace: 'normal' }}>
                        {r.atual.transportadora} · fatura {r.atual.numFatura}
                        <div className="suave">
                          CT-e {r.atual.cte} · {r.atual.tipo}
                        </div>
                      </td>
                      <td className="num">{moeda(r.atual.cobrado)}</td>
                      <td style={{ whiteSpace: 'normal' }}>
                        {r.outra.transportadora} · fatura {r.outra.fatura}
                        <div className="suave">
                          CT-e {r.outra.cte}
                          {r.outra.tipo ? ` · ${r.outra.tipo}` : ''}
                          {r.outra.quando ? ` · ${r.outra.quando}` : ''}
                        </div>
                      </td>
                      <td className="num">{moeda(r.outra.cobrado)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {conferencia && (
            <div className="card" style={{ marginTop: 14, borderLeft: `3px solid ${divergencias.length ? '#EBC743' : '#4caf50'}` }}>
              <b>Conferência com os pedidos da Intelipost</b>{' '}
              <span className="suave">
                {divergencias.length
                  ? `${num(new Set(divergencias.map((x) => chaveCte(x.c))).size)} de ${num(res.length)} CT-es com diferença:`
                  : `os ${num(res.length)} CT-es batem com os pedidos (nota, peso, valor da NF, CEP e transportadora).`}
              </span>{' '}
              {(Object.keys(ROTULO_CAMPO) as CampoConferido[])
                .filter((k) => qtdPorCampo[k])
                .map((k) => (
                  <button key={k} className={`btn pequeno ${verCampo === k ? 'primario' : ''}`} style={{ marginLeft: 6 }} onClick={() => setVerCampo(verCampo === k ? '' : k)}>
                    {ROTULO_CAMPO[k]} ({num(qtdPorCampo[k]!)})
                  </button>
                ))}
              {divergencias.length > 0 && (
                <div style={{ maxHeight: 420, overflowY: 'auto', marginTop: 8 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>NF-série</th>
                        <th>CT-e / fatura</th>
                        <th>Diferença em</th>
                        <th>Na fatura</th>
                        <th>No pedido Intelipost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {divergencias
                        .filter((x) => !verCampo || x.d.campo === verCampo)
                        .map(({ c, d, pedido }, i) => (
                          <tr key={i}>
                            <td>
                              {c.nf}-{c.serie}
                              {pedido && <div className="suave">{pedido.pedido}</div>}
                            </td>
                            <td>
                              {c.cte}
                              <div className="suave">
                                {c.transportadora} · fatura {c.numFatura}
                              </div>
                            </td>
                            <td>{ROTULO_CAMPO[d.campo]}</td>
                            <td>{d.fatura}</td>
                            <td>{d.pedido}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          {porTransp.length > 1 && (
            <div className="card" style={{ marginTop: 14 }}>
              <b>Resultado por transportadora</b> <span className="suave">(clique numa linha para ver só ela)</span>
              <table style={{ marginTop: 8 }}>
                <thead>
                  <tr>
                    <th>Transportadora</th>
                    <th className="num">Faturas</th>
                    <th className="num">CT-es</th>
                    <th className="num">Total faturado</th>
                    <th className="num">Pela tabela</th>
                    <th className="num">Diferença</th>
                    <th className="num">A mais</th>
                    <th className="num">A menos</th>
                    <th className="num">OK</th>
                    <th className="num">Não aud.</th>
                  </tr>
                </thead>
                <tbody>
                  {porTransp.map(([t, r]) => (
                    <tr key={t} onClick={() => setFiltroT(filtroT === t ? '' : t)} style={{ cursor: 'pointer', background: filtroT === t ? 'rgba(235,199,67,0.12)' : undefined }}>
                      <td>{t}</td>
                      <td className="num">{r.faturas.size}</td>
                      <td className="num">{num(r.ctes)}</td>
                      <td className="num">{moeda(r.cobrado)}</td>
                      <td className="num">{moeda(r.esperado)}</td>
                      <td className="num" style={{ color: r.cobradoAuditado - r.esperado > TOLERANCIA ? '#ff6b6b' : undefined, fontWeight: 600 }}>{moeda(r.cobradoAuditado - r.esperado)}</td>
                      <td className="num" style={{ color: COR.a_mais }}>
                        {moeda(r.aMais)}
                      </td>
                      <td className="num" style={{ color: COR.a_menos }}>
                        {moeda(r.aMenos)}
                      </td>
                      <td className="num">{r.qtd.ok}</td>
                      <td className="num">{r.qtd.nao_auditado}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {filtroT && (
            <p className="suave" style={{ margin: '10px 0 0' }}>
              Mostrando só {filtroT}.{' '}
              <button className="btn pequeno" onClick={() => setFiltroT('')}>
                Ver todas
              </button>
            </p>
          )}
          <div className="kpis" style={{ marginTop: 14 }}>
            <div className="kpi">
              <div className="rotulo">Total {resumo.faturas.size > 1 ? 'das faturas' : 'da fatura'}</div>
              <div className="valor">{moeda(resumo.cobrado)}</div>
              <div className="suave">{num(resumo.ctes)} CT-e(s) em {resumo.faturas.size} fatura(s)</div>
            </div>
            <div className="kpi">
              <div className="rotulo">Pela tabela (auditados)</div>
              <div className="valor">{moeda(resumo.esperado)}</div>
              <div className="suave">cobrado nesses CT-es: {moeda(resumo.cobradoAuditado)}</div>
            </div>
            <div className="kpi">
              <div className="rotulo">Diferença</div>
              <div className="valor" style={{ color: resumo.cobradoAuditado - resumo.esperado > TOLERANCIA ? '#ff6b6b' : undefined }}>{moeda(resumo.cobradoAuditado - resumo.esperado)}</div>
              <div className="suave">
                a mais {moeda(resumo.aMais)} · a menos {moeda(resumo.aMenos)}
              </div>
            </div>
          </div>

          <div className="linha" style={{ margin: '12px 0' }}>
            {(['todos', 'a_mais', 'a_menos', 'ok', 'nao_auditado'] as const).map((k) => (
              <button key={k} className={`btn ${ver === k ? 'primario' : ''}`} onClick={() => setVer(k)}>
                {k === 'todos' ? `Todos (${num(filtrados.length)})` : `${ROTULO[k]} (${num(resumo.qtd[k])})`}
              </button>
            ))}
          </div>

          <div className="card auditoria" style={{ padding: '8px 6px' }}>
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>CT-e / emissão</th>
                  <th>NF-série</th>
                  <th>Destino</th>
                  <th className="num">Peso</th>
                  <th className="num">Valor NF</th>
                  <th>Método</th>
                  <th className="num">Cobrado</th>
                  <th className="num">Tabela</th>
                  <th className="num">Dif.</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.slice(0, 1500).map((c) => (
                  <Fragment key={chaveCte(c) + c.ctrc}>
                    <tr>
                      <td style={{ color: COR[c.resultado] }}>
                        {CURTO[c.resultado]}
                        {repetidasPorCte.has(chaveCte(c)) && <div className="chip" title="Nota já auditada em outra fatura">repetida</div>}
                        {!!conferencia?.get(chaveCte(c))?.divergencias.length && (
                          <div className="chip" title={conferencia.get(chaveCte(c))!.divergencias.map((d) => `${ROTULO_CAMPO[d.campo]}: fatura ${d.fatura} × pedido ${d.pedido}`).join('\n')}>
                            pedido ≠
                          </div>
                        )}
                      </td>
                      <td>
                        {c.cte}
                        <div className="suave">
                          {dataBr(c.emissao)}
                          {c.tipo && c.tipo !== 'NORMAL' ? ` · ${c.tipo}` : ''}
                        </div>
                      </td>
                      <td>
                        {c.nf}-{c.serie}
                      </td>
                      <td className="quebra">
                        {c.cidade} ({c.uf})<div className="suave">{c.cepDestino.replace(/^(\d{5})/, '$1-')}</div>
                      </td>
                      <td className="num">
                        {c.pesoUsado.toLocaleString('pt-BR')} kg
                        {c.pesoCalc && Math.abs(c.pesoCalc - c.pesoUsado) > 0.01 ? <div className="suave">transp.: {c.pesoCalc.toLocaleString('pt-BR')}</div> : null}
                      </td>
                      <td className="num">{moeda(c.valorNf)}</td>
                      <td className="suave quebra">{c.metodo || '—'}</td>
                      <td className="num">{moeda(c.cobrado)}</td>
                      <td className="num">{moeda(c.esperado)}</td>
                      <td className="num" style={{ color: COR[c.resultado], fontWeight: 600 }}>
                        {moeda(c.diferenca)}
                      </td>
                      <td>
                        <button className="btn pequeno" onClick={() => setAberto(aberto === c.ctrc + c.cte ? null : c.ctrc + c.cte)}>
                          {aberto === c.ctrc + c.cte ? 'Fechar' : 'Ver'}
                        </button>
                      </td>
                    </tr>
                    {c.motivo && aberto !== c.ctrc + c.cte && (
                      <tr>
                        <td />
                        <td colSpan={10} className="suave quebra" style={{ paddingTop: 0 }}>
                          {c.motivo}
                        </td>
                      </tr>
                    )}
                    {aberto === c.ctrc + c.cte && (
                      <tr>
                        <td colSpan={11} className="quebra">
                          <div className="linha" style={{ alignItems: 'flex-start', gap: 24, flexWrap: 'wrap' }}>
                            <div style={{ flex: '1 1 260px' }}>
                              <b>Na fatura (SSW)</b>
                              <table>
                                <tbody>
                                  {Object.entries(c.composicao).map(([k, v]) => (
                                    <tr key={k}>
                                      <td>{k}</td>
                                      <td className="num">{moeda(v)}</td>
                                    </tr>
                                  ))}
                                  <tr>
                                    <td>ICMS ({c.aliquota}%) e total cobrado</td>
                                    <td className="num">
                                      <b>{moeda(c.cobrado)}</b>
                                    </td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                            <div style={{ flex: '1.6 1 380px' }}>
                              <b>Pela tabela da Intelipost</b>
                              {c.detalhe.length ? (
                                <table>
                                  <tbody>
                                    {c.detalhe.map((d, i) => (
                                      <tr key={i} className={d.info ? 'suave' : undefined}>
                                        <td>{d.item}</td>
                                        <td className="suave">{d.conta}</td>
                                        <td className="num">{d.info && !d.valor ? '' : moeda(d.valor)}</td>
                                      </tr>
                                    ))}
                                    <tr>
                                      <td>Total pela tabela</td>
                                      <td />
                                      <td className="num">
                                        <b>{moeda(c.esperado)}</b>
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              ) : (
                                <p className="suave">{c.motivo}</p>
                              )}
                              {c.motivo && c.detalhe.length > 0 && <p className="suave">{c.motivo}</p>}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {lista.length > 1500 && <p className="suave">Mostrando 1.500 de {num(lista.length)}. O Excel traz todos.</p>}
          </div>
        </>
      )}
    </>
  )
}
