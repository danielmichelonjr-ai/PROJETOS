import { useEffect, useMemo, useState } from 'react'
import { listarPrazosManuseio, salvarColetaPrazos, salvarNovosPrazos } from '../lib/dados'
import { dataHora, num } from '../lib/formato'
import { baixarXlsx, lerArquivo } from '../lib/planilha'
import { FILIAIS, filialDoMetodo, lerDias, lerPlanilhaPrazos, logoMetodo, textoPedido, type Filial, type PrazoMetodo } from '../lib/prazosManuseio'

type Filtro = 'ativos' | 'inativos' | 'todos'

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export default function AbaPrazosManuseio({ email }: { email: string }) {
  const [lista, setLista] = useState<PrazoMetodo[]>([])
  const [status, setStatus] = useState<{ tipo: 'ok' | 'carregando' | 'erro'; texto: string }>({ tipo: 'carregando', texto: 'Carregando prazos…' })
  // Valores digitados na coluna "Novo prazo" que ainda não foram subidos.
  const [edicoes, setEdicoes] = useState<Map<number, string>>(new Map())
  const [filtro, setFiltro] = useState<Filtro>('ativos')
  const [filial, setFilial] = useState<Filial | 'todas'>('todas')
  const [busca, setBusca] = useState('')
  const [soAjustes, setSoAjustes] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [toast, setToast] = useState('')

  useEffect(() => {
    listarPrazosManuseio()
      .then((l) => {
        setLista(l)
        setStatus({ tipo: 'ok', texto: '' })
      })
      .catch((e) => setStatus({ tipo: 'erro', texto: e.message }))
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const valorCampo = (p: PrazoMetodo) => edicoes.get(p.metodo_id) ?? (p.novo_prazo != null ? String(p.novo_prazo) : '')
  const novoDe = (p: PrazoMetodo) => lerDias(valorCampo(p))
  const temAjuste = (p: PrazoMetodo) => {
    const n = novoDe(p)
    return n != null && n !== p.prazo_atual
  }

  const naoSalvas = useMemo(
    () => lista.filter((p) => edicoes.has(p.metodo_id) && lerDias(edicoes.get(p.metodo_id)) !== p.novo_prazo).length,
    [lista, edicoes],
  )
  const pendentes = useMemo(() => lista.filter((p) => p.novo_prazo != null), [lista])
  const ultimaColeta = useMemo(
    () => lista.reduce<string | null>((m, p) => (p.coletado_em && (!m || p.coletado_em > m) ? p.coletado_em : m), null),
    [lista],
  )

  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim())
    return lista.filter(
      (p) =>
        (filtro === 'todos' || (filtro === 'ativos') === p.ativo) &&
        (filial === 'todas' || filialDoMetodo(p.metodo_id) === filial) &&
        (!termo || semAcento(`${p.metodo_id} ${p.metodo} ${p.transportadora ?? ''}`).includes(termo)) &&
        (!soAjustes || temAjuste(p)),
    )
  }, [lista, filtro, filial, busca, soAjustes, edicoes])

  async function coletar(arquivo?: File) {
    if (!arquivo) return
    if (naoSalvas && !window.confirm('Há novos prazos digitados que ainda não foram subidos. Continuar a coleta mesmo assim? Eles serão mantidos na tela.')) return
    setStatus({ tipo: 'carregando', texto: `Lendo ${arquivo.name}…` })
    try {
      const coleta = lerPlanilhaPrazos(await lerArquivo(arquivo))
      const { lista: nova, aplicados } = await salvarColetaPrazos(coleta)
      setLista(nova)
      setStatus({ tipo: 'ok', texto: '' })
      setToast(`${num(coleta.length)} métodos coletados${aplicados ? ` · ${aplicados} ajuste(s) confirmado(s) na Intelipost` : ''}`)
    } catch (e) {
      setStatus({ tipo: 'erro', texto: (e as Error).message })
    }
  }

  async function subir() {
    const invalidos = lista.filter((p) => {
      const v = edicoes.get(p.metodo_id)
      return v != null && v.trim() !== '' && lerDias(v) == null
    })
    if (invalidos.length) return setStatus({ tipo: 'erro', texto: `Novo prazo inválido em: ${invalidos.map((p) => p.metodo).join(', ')}. Use dias úteis inteiros.` })
    setSalvando(true)
    try {
      const novos = new Map<number, number | null>()
      edicoes.forEach((v, id) => novos.set(id, lerDias(v)))
      const atualizada = await salvarNovosPrazos(lista, novos, email)
      setLista(atualizada)
      setEdicoes(new Map())
      setStatus({ tipo: 'ok', texto: '' })
      const n = atualizada.filter((p) => p.novo_prazo != null).length
      if (n) {
        await copiar(textoPedido(atualizada.filter((p) => p.novo_prazo != null)), false)
        setToast(`${n} ajuste(s) registrado(s). Pedido copiado: cole no chat com o Claude para aplicar na Intelipost.`)
      } else setToast('Nenhum ajuste pendente.')
    } catch (e) {
      setStatus({ tipo: 'erro', texto: (e as Error).message })
    } finally {
      setSalvando(false)
    }
  }

  async function copiar(texto: string, avisar = true) {
    try {
      await navigator.clipboard.writeText(texto)
      if (avisar) setToast('Pedido copiado.')
    } catch {
      if (avisar) setToast('Não consegui copiar. Selecione o texto e copie manualmente.')
    }
  }

  function baixar() {
    baixarXlsx(`Prazos de manuseio Intelipost ${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`, [
      {
        nome: 'Prazos de manuseio',
        cabecalho: ['ID do método', 'Nome do método', 'Transportadora', 'Filial', 'Ativo', 'Prazo adicional (dias úteis)', 'Novo prazo pedido'],
        linhas: lista.map((p) => [p.metodo_id, p.metodo, p.transportadora, filialDoMetodo(p.metodo_id), p.ativo ? 'Sim' : 'Não', p.prazo_atual, p.novo_prazo]),
      },
    ])
  }

  const ativos = lista.filter((p) => p.ativo).length

  return (
    <>
      <h2>Prazos de manuseio</h2>
      <p className="suave" style={{ maxWidth: 820 }}>
        Prazo adicional (em dias úteis) de cada método de entrega cadastrado na Intelipost, em Minhas Transportadoras. Informe um novo
        prazo só nos métodos que devem mudar e clique em <b>Subir novos prazos</b>.
      </p>

      <div className="kpis">
        <div className="kpi">
          <div className="rotulo">Métodos de entrega</div>
          <div className="valor">{num(lista.length)}</div>
          <div className="suave">{num(ativos)} ativos · {num(lista.length - ativos)} inativos</div>
        </div>
        <div className="kpi">
          <div className="rotulo">Ajustes aguardando aplicação</div>
          <div className={`valor ${pendentes.length ? 'destaque' : ''}`}>{num(pendentes.length)}</div>
          <div className="suave">{naoSalvas ? `${naoSalvas} digitado(s) ainda não subido(s)` : 'pedidos já registrados'}</div>
        </div>
        <div className="kpi">
          <div className="rotulo">Última coleta na Intelipost</div>
          <div className="valor" style={{ fontSize: '1.1rem' }}>{ultimaColeta ? dataHora(ultimaColeta) : '—'}</div>
        </div>
      </div>

      <div className="card">
        <div className="linha" style={{ justifyContent: 'space-between' }}>
          <div className="linha">
            <div className="campo" style={{ minWidth: 240 }}>
              <label>Buscar método, transportadora ou ID</label>
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: Zelog" />
            </div>
            <div className="alternar" role="group" aria-label="Situação do método">
              {(['ativos', 'inativos', 'todos'] as Filtro[]).map((f) => (
                <button key={f} className={filtro === f ? 'ativo' : ''} onClick={() => setFiltro(f)}>
                  {f[0].toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.9rem', paddingBottom: 8 }}>
              <input type="checkbox" checked={soAjustes} onChange={(e) => setSoAjustes(e.target.checked)} />
              Só com novo prazo
            </label>
          </div>
          <div className="linha">
            <label className="btn" title="Importa a planilha de prazos coletada na Intelipost">
              <input type="file" accept=".xlsx,.csv" hidden onChange={(e) => (coletar(e.target.files?.[0]), (e.target.value = ''))} />
              Coletar prazos atuais
            </label>
            <button className="btn" onClick={baixar} disabled={!lista.length}>
              Baixar Excel
            </button>
          </div>
        </div>

        <div className="linha" style={{ marginTop: 10 }}>
          <div className="alternar" role="group" aria-label="Filial">
            {(['todas', ...FILIAIS] as (Filial | 'todas')[]).map((f) => {
              const n = lista.filter((p) => (filtro === 'todos' || (filtro === 'ativos') === p.ativo) && (f === 'todas' || filialDoMetodo(p.metodo_id) === f)).length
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

        {status.tipo !== 'carregando' && !lista.length ? (
          <div className="aviso" style={{ marginTop: 14 }}>
            Nenhum prazo carregado ainda. Clique em <b>Coletar prazos atuais</b> e escolha a planilha de prazos da Intelipost (colunas ID
            do método, Nome do método, Transportadora, Ativo e Prazo adicional).
          </div>
        ) : (
          <div className="tabela-wrap" style={{ marginTop: 14, maxHeight: 620 }}>
            <table>
              <thead>
                <tr>
                  <th className="num">ID</th>
                  <th>Logo</th>
                  <th>Método de entrega</th>
                  <th>Transportadora</th>
                  <th>Situação</th>
                  <th className="num">Prazo atual</th>
                  <th className="num">Novo prazo</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visiveis.map((p) => {
                  const ajuste = temAjuste(p)
                  const editado = edicoes.has(p.metodo_id) && lerDias(edicoes.get(p.metodo_id)) !== p.novo_prazo
                  return (
                    <tr key={p.metodo_id}>
                      <td className="num suave">{p.metodo_id}</td>
                      <td style={{ padding: '4px 10px' }}>
                        <span className="logo-transp">
                          <img
                            src={logoMetodo(p.metodo_id)}
                            alt={p.transportadora ?? ''}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(e) => (e.currentTarget.parentElement!.style.visibility = 'hidden')}
                          />
                        </span>
                      </td>
                      <td>{p.metodo}</td>
                      <td className="suave">{p.transportadora ?? '—'}</td>
                      <td>
                        <span className={`chip ${p.ativo ? 'ok' : ''}`}>{p.ativo ? 'Ativo' : 'Inativo'}</span>
                      </td>
                      <td className="num">{p.prazo_atual ?? '—'}</td>
                      <td className="num">
                        <input
                          inputMode="numeric"
                          aria-label={`Novo prazo de ${p.metodo}`}
                          style={{ width: 70, textAlign: 'right', padding: '4px 8px', borderColor: ajuste ? 'var(--amarelo)' : undefined }}
                          value={valorCampo(p)}
                          placeholder="—"
                          onChange={(e) => {
                            const v = e.target.value.replace(/\D/g, '')
                            setEdicoes((m) => new Map(m).set(p.metodo_id, v))
                          }}
                        />
                      </td>
                      <td>
                        {editado ? (
                          <span className="chip alerta">não subido</span>
                        ) : p.novo_prazo != null ? (
                          <span className="chip alerta" title={p.pedido_em ? `Pedido em ${dataHora(p.pedido_em)}${p.pedido_por ? ` por ${p.pedido_por}` : ''}` : undefined}>
                            aguardando aplicação
                          </span>
                        ) : null}
                      </td>
                    </tr>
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

        <div className="linha" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
          <button className="btn" disabled={!edicoes.size || salvando} onClick={() => setEdicoes(new Map())}>
            Descartar alterações
          </button>
          <button className="btn primario" disabled={!naoSalvas || salvando} onClick={subir}>
            {salvando ? 'Subindo…' : 'Subir novos prazos'}
          </button>
        </div>
      </div>

      {pendentes.length > 0 && (
        <div className="card">
          <h3>Pedido de ajuste na Intelipost</h3>
          <p className="suave">
            Cole este pedido no chat com o Claude (com o Chrome logado na Intelipost). Ele altera um método por vez e confere depois de
            salvar. Depois, clique em <b>Coletar prazos atuais</b> com a planilha nova: os ajustes confirmados saem desta lista sozinhos.
          </p>
          <textarea readOnly rows={Math.min(12, pendentes.length + 2)} value={textoPedido(pendentes)} />
          <div className="linha" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
            <button className="btn primario" onClick={() => copiar(textoPedido(pendentes))}>
              Copiar pedido
            </button>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </>
  )
}
