import { useEffect, useMemo, useState } from 'react'
import {
  conferirPedidos,
  emailEloggia,
  entrarEloggia,
  lerApelidosEloggia,
  lerPedidosEloggia,
  sairEloggia,
  type PedidoConferido,
  type SituacaoPedido,
} from '../lib/eloggia'
import { num } from '../lib/formato'
import { lerTabelasVigentes } from '../lib/leilao'
import { baixarXlsx } from '../lib/planilha'
import type { MetodoTransportadora, TabelaFrete } from '../lib/transportadoras'

// Pedidos faturados no E-loggia cujo CEP não está na tabela vigente da transportadora que faturou.

const ROTULO: Record<SituacaoPedido, string> = {
  atende: 'Na tabela',
  fora: 'CEP fora da tabela',
  sem_apelido: 'Transportadora sem apelido',
  sem_tabela: 'Sem tabela no KiwiSystem',
  sem_cep: 'Sem CEP',
}
const iso = (d: Date) => d.toISOString().slice(0, 10)
const dataBr = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—')

export default function ConferenciaEloggia({ metodos, tabelas }: { metodos: MetodoTransportadora[]; tabelas: TabelaFrete[] }) {
  const [conta, setConta] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [de, setDe] = useState(() => iso(new Date(Date.now() - 30 * 864e5)))
  const [ate, setAte] = useState(() => iso(new Date()))
  const [lendo, setLendo] = useState('')
  const [erro, setErro] = useState('')
  const [res, setRes] = useState<PedidoConferido[] | null>(null)
  const [ver, setVer] = useState<SituacaoPedido>('fora')

  useEffect(() => {
    emailEloggia().then(setConta).catch(() => setConta(null))
  }, [])

  async function entrar() {
    setErro('')
    try {
      setConta(await entrarEloggia(email.trim(), senha))
      setSenha('')
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  async function sair() {
    await sairEloggia()
    setConta(null)
    setRes(null)
  }

  async function conferir() {
    setErro('')
    setRes(null)
    try {
      const lidas = await lerTabelasVigentes(metodos, tabelas, (f, t) => setLendo(`Lendo as tabelas de frete: ${f} de ${t}…`))
      setLendo('Lendo os apelidos das transportadoras no E-loggia…')
      const apelidos = await lerApelidosEloggia()
      const pedidos = await lerPedidosEloggia(de, ate, (n) => setLendo(`Lendo os pedidos do E-loggia: ${num(n)}…`))
      setLendo('Conferindo os CEPs…')
      await new Promise((r) => setTimeout(r, 30))
      const r = conferirPedidos(pedidos, apelidos, metodos, lidas)
      setRes(r)
      setVer(r.some((p) => p.situacao === 'fora') ? 'fora' : 'atende')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setLendo('')
    }
  }

  const contagem = useMemo(() => {
    const c: Record<SituacaoPedido, number> = { atende: 0, fora: 0, sem_apelido: 0, sem_tabela: 0, sem_cep: 0 }
    res?.forEach((p) => c[p.situacao]++)
    return c
  }, [res])

  const porTransp = useMemo(() => {
    const m = new Map<string, { total: number; fora: number }>()
    res?.forEach((p) => {
      const k = p.transportadora ?? '—'
      const x = m.get(k) ?? { total: 0, fora: 0 }
      x.total++
      if (p.situacao === 'fora') x.fora++
      m.set(k, x)
    })
    return [...m.entries()].filter(([, x]) => x.fora).sort((a, b) => b[1].fora - a[1].fora)
  }, [res])

  const lista = useMemo(() => (res ?? []).filter((p) => p.situacao === ver), [res, ver])

  async function exportar() {
    if (!res) return
    const cab = ['Situação', 'Pedido', 'NF', 'Canal', 'Expedição', 'Transportadora', 'Origem', 'UF', 'Cidade', 'CEP', 'Métodos conferidos', 'Observação']
    const linha = (p: PedidoConferido) => [ROTULO[p.situacao], p.pedido, p.nf, p.canal, dataBr(p.data_expedicao), p.transportadora, p.origem, p.uf, p.cidade, p.cep, p.conferidos.join(', '), p.observacao]
    await baixarXlsx(`Conferência E-loggia x tabelas ${dataBr(de).replace(/\//g, '-')} a ${dataBr(ate).replace(/\//g, '-')}.xlsx`, [
      { nome: 'CEP fora da tabela', cabecalho: cab, linhas: res.filter((p) => p.situacao === 'fora').map(linha) },
      { nome: 'Não conferidos', cabecalho: cab, linhas: res.filter((p) => p.situacao !== 'fora' && p.situacao !== 'atende').map(linha) },
      { nome: 'Por transportadora', cabecalho: ['Transportadora', 'Pedidos', 'CEP fora da tabela'], linhas: porTransp.map(([t, x]) => [t, x.total, x.fora]) },
    ])
  }

  return (
    <div className="card" style={{ marginTop: 18 }}>
      <h3 style={{ marginTop: 0 }}>Conferência com o E-loggia</h3>
      <p className="suave" style={{ marginTop: 0 }}>
        Lê os pedidos expedidos no E-loggia e confere se o CEP de cada um está na tabela vigente da transportadora que faturou, saindo da mesma origem (Matriz ou
        filial). A transportadora do pedido é ligada ao método da Intelipost pelo cadastro de apelidos do E-loggia.
      </p>

      {!conta ? (
        <div className="linha" style={{ alignItems: 'flex-end' }}>
          <div className="campo" style={{ flex: '0 0 240px' }}>
            <label>E-mail do E-loggia</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </div>
          <div className="campo" style={{ flex: '0 0 180px' }}>
            <label>Senha do E-loggia</label>
            <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" onKeyDown={(e) => e.key === 'Enter' && entrar()} />
          </div>
          <button className="btn primario" disabled={!email || !senha} onClick={entrar}>
            Conectar E-loggia
          </button>
          <span className="suave">O acesso é o mesmo que você tem no E-loggia e fica guardado só neste navegador.</span>
        </div>
      ) : (
        <div className="linha" style={{ alignItems: 'flex-end' }}>
          <div className="campo" style={{ flex: '0 0 160px' }}>
            <label>Expedidos de</label>
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </div>
          <div className="campo" style={{ flex: '0 0 160px' }}>
            <label>até</label>
            <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
          </div>
          <button className="btn primario" disabled={!!lendo || !de || !ate} onClick={conferir}>
            Conferir pedidos
          </button>
          {res && (
            <button className="btn" onClick={exportar}>
              Baixar Excel
            </button>
          )}
          <span style={{ flex: 1 }} />
          <span className="suave">
            Conectado ao E-loggia como {conta}.{' '}
            <button className="btn" onClick={sair}>
              Desconectar
            </button>
          </span>
        </div>
      )}

      {lendo && <p className="suave">{lendo}</p>}
      {erro && <p className="erro">{erro}</p>}

      {res && (
        <>
          <div className="kpis" style={{ marginTop: 14 }}>
            {(['fora', 'atende', 'sem_apelido', 'sem_tabela', 'sem_cep'] as SituacaoPedido[]).map((s) => (
              <div key={s} className="kpi" style={{ cursor: 'pointer', outline: ver === s ? '2px solid var(--amarelo, #EBC743)' : undefined }} onClick={() => setVer(s)}>
                <div className="rotulo">{ROTULO[s]}</div>
                <div className="valor" style={{ color: s === 'fora' && contagem.fora ? '#ff6b6b' : undefined }}>{num(contagem[s])}</div>
                <div className="suave">{res.length ? `${((contagem[s] / res.length) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% dos ${num(res.length)} pedidos` : ''}</div>
              </div>
            ))}
          </div>

          {ver === 'fora' && porTransp.length > 0 && (
            <p className="suave">
              Por transportadora: {porTransp.map(([t, x]) => `${t} ${num(x.fora)} de ${num(x.total)}`).join(' · ')}
            </p>
          )}

          {lista.length ? (
            <div style={{ overflowX: 'auto', marginTop: 8 }}>
              <table>
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>NF</th>
                    <th>Expedição</th>
                    <th>Transportadora</th>
                    <th>Origem</th>
                    <th>Cidade</th>
                    <th>CEP</th>
                    <th>Métodos conferidos</th>
                    <th>Observação</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.slice(0, 1000).map((p) => (
                    <tr key={`${p.pedido}-${p.nf}`}>
                      <td>{p.pedido}</td>
                      <td className="suave">{p.nf}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{dataBr(p.data_expedicao)}</td>
                      <td>{p.transportadora}</td>
                      <td className="suave">{p.origem}</td>
                      <td>
                        {p.cidade} ({p.uf})
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.cep}</td>
                      <td className="suave">{p.conferidos.join(', ') || '—'}</td>
                      <td className="suave">{p.observacao}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {lista.length > 1000 && <p className="suave">Mostrando 1.000 de {num(lista.length)}. O Excel traz todos.</p>}
            </div>
          ) : (
            <p className="suave">Nenhum pedido nessa situação.</p>
          )}
        </>
      )}
    </div>
  )
}
