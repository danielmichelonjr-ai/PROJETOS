import { Fragment, useEffect, useMemo, useState } from 'react'
import { enviarArquivoTabela, linkArquivoTabela, listarTransportadoras } from '../lib/dados'
import { dataHora, num } from '../lib/formato'
import { FILIAIS, filialDoMetodo, logoMetodo, type Filial } from '../lib/prazosManuseio'
import { agruparTabelas, cepBr, dataBr, linkContratos, type MetodoTransportadora, type TabelaFrete } from '../lib/transportadoras'

type Filtro = 'ativos' | 'inativos' | 'todos'

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export default function AbaTransportadoras({ email }: { email: string }) {
  const [metodos, setMetodos] = useState<MetodoTransportadora[]>([])
  const [tabelas, setTabelas] = useState<TabelaFrete[]>([])
  const [status, setStatus] = useState<{ tipo: 'ok' | 'carregando' | 'erro'; texto: string }>({ tipo: 'carregando', texto: 'Carregando transportadoras…' })
  const [filtro, setFiltro] = useState<Filtro>('ativos')
  const [filial, setFilial] = useState<Filial | 'todas'>('todas')
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<number | null>(null)
  const [enviando, setEnviando] = useState<number | null>(null)
  const [toast, setToast] = useState('')

  useEffect(() => {
    listarTransportadoras()
      .then(({ metodos, tabelas }) => {
        setMetodos(metodos)
        setTabelas(tabelas)
        setStatus({ tipo: 'ok', texto: '' })
      })
      .catch((e) => setStatus({ tipo: 'erro', texto: e.message }))
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const porMetodo = useMemo(() => agruparTabelas(tabelas), [tabelas])
  const vigentesDe = (id: number) => (porMetodo.get(id) ?? []).filter((t) => t.vigente)

  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim())
    return metodos.filter(
      (m) =>
        (filtro === 'todos' || (filtro === 'ativos') === m.ativo) &&
        (filial === 'todas' || filialDoMetodo(m.metodo_id) === filial) &&
        (!termo || semAcento(`${m.metodo_id} ${m.metodo} ${m.transportadora ?? ''}`).includes(termo)),
    )
  }, [metodos, filtro, filial, busca])

  const ativos = metodos.filter((m) => m.ativo)
  const comVigente = ativos.filter((m) => vigentesDe(m.metodo_id).length).length
  const vigentes = tabelas.filter((t) => t.vigente)
  const guardadas = vigentes.filter((t) => t.storage_path).length
  const ultimaColeta = metodos.reduce<string | null>((u, m) => (m.atualizado_em && (!u || m.atualizado_em > u) ? m.atualizado_em : u), null)

  async function enviar(t: TabelaFrete, arquivo?: File) {
    if (!arquivo) return
    setEnviando(t.contrato_id)
    try {
      const nova = await enviarArquivoTabela(t, arquivo, email)
      setTabelas((l) => l.map((x) => (x.contrato_id === nova.contrato_id ? nova : x)))
      setToast('Tabela guardada no KiwiSystem.')
    } catch (e) {
      setToast(`Não consegui enviar: ${(e as Error).message}`)
    } finally {
      setEnviando(null)
    }
  }

  async function baixar(t: TabelaFrete) {
    try {
      window.open(await linkArquivoTabela(t.storage_path!), '_blank', 'noopener')
    } catch (e) {
      setToast(`Não consegui baixar: ${(e as Error).message}`)
    }
  }

  const linhaTabela = (t: TabelaFrete) => (
    <tr key={t.contrato_id}>
      <td className="num suave">{t.contrato_id}</td>
      <td style={{ wordBreak: 'break-word' }}>{t.arquivo}</td>
      <td className="suave" style={{ whiteSpace: 'nowrap' }}>
        {cepBr(t.cep_origem_ini)} a {cepBr(t.cep_origem_fim)}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>{dataBr(t.inicio_vigencia)}</td>
      <td className="suave" style={{ whiteSpace: 'nowrap' }}>{dataBr(t.ultima_atualizacao)}</td>
      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
        {t.storage_path && (
          <button className="btn" onClick={() => baixar(t)} title={t.enviado_em ? `Enviada em ${dataHora(t.enviado_em)}${t.enviado_por ? ` por ${t.enviado_por}` : ''}` : undefined}>
            Baixar
          </button>
        )}{' '}
        <label className="btn" title="Guardar o .xlsx desta tabela no KiwiSystem">
          <input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => (enviar(t, e.target.files?.[0]), (e.target.value = ''))} />
          {enviando === t.contrato_id ? 'Enviando…' : t.storage_path ? 'Substituir' : 'Enviar arquivo'}
        </label>
      </td>
    </tr>
  )

  return (
    <>
      <h2>Transportadoras</h2>
      <p className="suave" style={{ maxWidth: 820 }}>
        Todos os métodos de entrega cadastrados em Minhas Transportadoras, na Intelipost, com a tabela de frete em vigência de cada um. Clique
        em <b>Tabela de frete</b> para ver a tabela vigente, as históricas e o arquivo guardado no KiwiSystem.
      </p>

      <div className="kpis">
        <div className="kpi">
          <div className="rotulo">Métodos de entrega</div>
          <div className="valor">{num(metodos.length)}</div>
          <div className="suave">
            {num(ativos.length)} ativos · {num(metodos.length - ativos.length)} inativos
          </div>
        </div>
        <div className="kpi">
          <div className="rotulo">Ativos com tabela vigente</div>
          <div className="valor">{num(comVigente)}</div>
          <div className="suave">{num(vigentes.length)} tabelas vigentes no total</div>
        </div>
        <div className="kpi">
          <div className="rotulo">Tabelas guardadas no KiwiSystem</div>
          <div className={`valor ${guardadas < vigentes.length ? 'destaque' : ''}`}>
            {num(guardadas)} <span className="suave" style={{ fontSize: '1rem' }}>de {num(vigentes.length)}</span>
          </div>
          <div className="suave">arquivos .xlsx das vigentes</div>
        </div>
        <div className="kpi">
          <div className="rotulo">Última leitura na Intelipost</div>
          <div className="valor" style={{ fontSize: '1.1rem' }}>{ultimaColeta ? dataHora(ultimaColeta) : '—'}</div>
        </div>
      </div>

      <div className="card">
        <div className="linha">
          <div className="campo" style={{ minWidth: 240 }}>
            <label>Buscar método, transportadora ou ID</label>
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: Jadlog" />
          </div>
          <div className="alternar" role="group" aria-label="Situação do método">
            {(['ativos', 'inativos', 'todos'] as Filtro[]).map((f) => (
              <button key={f} className={filtro === f ? 'ativo' : ''} onClick={() => setFiltro(f)}>
                {f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="linha" style={{ marginTop: 10 }}>
          <div className="alternar" role="group" aria-label="Filial">
            {(['todas', ...FILIAIS] as (Filial | 'todas')[]).map((f) => {
              const n = metodos.filter((m) => (filtro === 'todos' || (filtro === 'ativos') === m.ativo) && (f === 'todas' || filialDoMetodo(m.metodo_id) === f)).length
              return (
                <button key={f} className={filial === f ? 'ativo' : ''} onClick={() => setFilial(f)}>
                  {f === 'todas' ? 'Todas as filiais' : f} <span className="suave">({n})</span>
                </button>
              )
            })}
          </div>
        </div>

        {status.texto && (
          <p className={status.tipo === 'erro' ? 'erro' : 'suave'} style={{ marginTop: 12 }}>
            {status.texto}
          </p>
        )}

        {status.tipo !== 'carregando' && !metodos.length ? (
          <div className="aviso" style={{ marginTop: 14 }}>
            Nenhuma transportadora carregada ainda. A lista é lida da Intelipost pelo Claude: peça no chat para atualizar as transportadoras.
          </div>
        ) : (
          <div className="tabela-wrap" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr>
                  <th className="num">ID</th>
                  <th>Logo</th>
                  <th>Nome</th>
                  <th>Transportadora</th>
                  <th>Filial</th>
                  <th>Situação</th>
                  <th>Tabela vigente</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visiveis.map((m) => {
                  const lista = porMetodo.get(m.metodo_id) ?? []
                  const vig = lista.filter((t) => t.vigente)
                  const hist = lista.filter((t) => !t.vigente)
                  const abrir = aberto === m.metodo_id
                  return (
                    <Fragment key={m.metodo_id}>
                      <tr className={abrir ? 'linha-aberta' : undefined}>
                        <td className="num suave">{m.metodo_id}</td>
                        <td style={{ padding: '4px 10px' }}>
                          <span className="logo-transp">
                            <img
                              src={logoMetodo(m.metodo_id)}
                              alt={m.transportadora ?? ''}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => (e.currentTarget.parentElement!.style.visibility = 'hidden')}
                            />
                          </span>
                        </td>
                        <td>{m.metodo}</td>
                        <td className="suave">{m.transportadora ?? '—'}</td>
                        <td className="suave">{filialDoMetodo(m.metodo_id)}</td>
                        <td>
                          <span className={`chip ${m.ativo ? 'ok' : ''}`}>{m.ativo ? 'Ativo' : 'Inativo'}</span>
                        </td>
                        <td>
                          {vig.length ? (
                            <>
                              desde {dataBr(vig[0].inicio_vigencia)}
                              {vig.length > 1 && <span className="suave"> · {vig.length} tabelas</span>}
                            </>
                          ) : (
                            <span className="chip alerta">sem tabela</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button className={`btn ${abrir ? '' : 'primario'}`} aria-expanded={abrir} onClick={() => setAberto(abrir ? null : m.metodo_id)}>
                            {abrir ? 'Fechar' : 'Tabela de frete'}
                          </button>
                        </td>
                      </tr>
                      {abrir && (
                        <tr className="detalhe-tabela">
                          <td colSpan={8}>
                            <div className="linha" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                              <b>Tabela atual em vigência</b>
                              <a className="btn" href={linkContratos(m)} target="_blank" rel="noreferrer">
                                Abrir na Intelipost ↗
                              </a>
                            </div>
                            {vig.length ? (
                              <table className="sub">
                                <thead>
                                  <tr>
                                    <th className="num">ID</th>
                                    <th>Arquivo</th>
                                    <th>CEP de origem</th>
                                    <th>Início da vigência</th>
                                    <th>Última atualização</th>
                                    <th />
                                  </tr>
                                </thead>
                                <tbody>{vig.map(linhaTabela)}</tbody>
                              </table>
                            ) : (
                              <p className="suave">Nenhuma tabela em vigência na Intelipost para este método.</p>
                            )}
                            {hist.length > 0 && (
                              <details style={{ marginTop: 10 }}>
                                <summary>Tabelas históricas ({hist.length})</summary>
                                <table className="sub">
                                  <thead>
                                    <tr>
                                      <th className="num">ID</th>
                                      <th>Arquivo</th>
                                      <th>CEP de origem</th>
                                      <th>Início da vigência</th>
                                      <th>Última atualização</th>
                                      <th />
                                    </tr>
                                  </thead>
                                  <tbody>{hist.map(linhaTabela)}</tbody>
                                </table>
                              </details>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
                {!visiveis.length && (
                  <tr>
                    <td colSpan={8} className="suave">
                      Nenhum método com esses filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {toast && <div className="toast">{toast}</div>}
    </>
  )
}
