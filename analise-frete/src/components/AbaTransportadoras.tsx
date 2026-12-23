import { Fragment, useEffect, useMemo, useState } from 'react'
import CoberturaTabelas from './CoberturaTabelas'
import ConferenciaEloggia from './ConferenciaEloggia'
import LeilaoFrete from './LeilaoFrete'
import { baixarArquivoTabela, enviarArquivoTabela, linkArquivoTabela, listarPrazosManuseio, listarTransportadoras } from '../lib/dados'
import { UF_FILIAL } from '../lib/leilao'
import { lerArquivo } from '../lib/planilha'
import { lerTabelaIntelipost, type TabelaIntelipost } from '../lib/tabelaIntelipost'
import { baixarBytes, converterParaVtex, gerarArquivoVtex, zipar, type AjusteVtex } from '../lib/vtex'
import type { PrazoMetodo } from '../lib/prazosManuseio'
import { dataHora, num } from '../lib/formato'
import { FILIAIS, filialDoMetodo, logoMetodo, type Filial } from '../lib/prazosManuseio'
import { agruparTabelas, cepBr, dataBr, linkContratos, type MetodoTransportadora, type TabelaFrete } from '../lib/transportadoras'

type Filtro = 'ativos' | 'inativos' | 'todos'

const mb = (b: number) => (b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })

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
  const [convertendo, setConvertendo] = useState<number | null>(null)
  const [lote, setLote] = useState<{ feitas: number; total: number } | null>(null)
  // Acréscimo no frete das tabelas VTEX: em % ou em R$ fixo, só um dos dois por vez. Fica guardado neste navegador.
  const [acrescPct, setAcrescPct] = useState(() => localStorage.getItem('vtex_acrescimo_pct') ?? '')
  const [acrescFixo, setAcrescFixo] = useState(() => localStorage.getItem('vtex_acrescimo_fixo') ?? '')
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
    const t = setTimeout(() => setToast(''), /^Tabela VTEX/.test(toast) ? 12000 : 3500)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    localStorage.setItem('vtex_acrescimo_pct', acrescPct)
    localStorage.setItem('vtex_acrescimo_fixo', acrescFixo)
  }, [acrescPct, acrescFixo])

  const lerValor = (v: string) => {
    const x = parseFloat(v.replace(/\s|%|R\$/g, '').replace(',', '.'))
    return Number.isFinite(x) ? x : 0
  }
  const ajusteVtex: AjusteVtex | null = lerValor(acrescPct) ? { tipo: 'pct', valor: lerValor(acrescPct) } : lerValor(acrescFixo) ? { tipo: 'fixo', valor: lerValor(acrescFixo) } : null
  const textoAjuste = (a: AjusteVtex | null) =>
    !a ? '' : a.tipo === 'pct' ? `+${a.valor.toLocaleString('pt-BR')}%` : `+R$ ${a.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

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

  /** Acha a tabela vigente de um arquivo baixado da Intelipost (Meus arquivos > Tabelas de frete).
   *  O arquivo vem como "<ID do contrato>_<nome original>.xlsx"; se não vier, compara pelo nome. */
  function tabelaDoArquivo(nome: string): TabelaFrete | undefined {
    const limpo = nome.trim()
    const id = /^(\d{5,})[_ -]/.exec(limpo)?.[1]
    if (id) return vigentes.find((t) => t.contrato_id === Number(id))
    return vigentes.find((t) => t.arquivo === limpo)
  }

  async function enviarVarias(lista: FileList | null) {
    const arquivos = Array.from(lista ?? [])
    if (!arquivos.length) return
    let ok = 0
    const falhas: string[] = []
    const ignorados: string[] = []
    for (let i = 0; i < arquivos.length; i++) {
      const a = arquivos[i]
      const t = tabelaDoArquivo(a.name)
      if (!t) {
        ignorados.push(a.name)
        continue
      }
      setStatus({ tipo: 'carregando', texto: `Guardando ${i + 1} de ${arquivos.length}: ${a.name}` })
      try {
        const nova = await enviarArquivoTabela(t, a, email)
        setTabelas((l) => l.map((x) => (x.contrato_id === nova.contrato_id ? nova : x)))
        ok++
      } catch (e) {
        falhas.push(`${a.name} (${(e as Error).message})`)
      }
    }
    const partes = [`${num(ok)} tabela(s) vigente(s) guardada(s) no KiwiSystem.`]
    if (ignorados.length) partes.push(`${num(ignorados.length)} arquivo(s) ignorado(s) por não serem de tabela vigente: ${ignorados.join(', ')}.`)
    if (falhas.length) partes.push(`Falharam: ${falhas.join('; ')}.`)
    setStatus({ tipo: falhas.length ? 'erro' : 'ok', texto: partes.join(' ') })
  }

  async function baixar(t: TabelaFrete) {
    try {
      window.open(await linkArquivoTabela(t.storage_path!), '_blank', 'noopener')
    } catch (e) {
      setToast(`Não consegui baixar: ${(e as Error).message}`)
    }
  }

  /** Lê a tabela guardada (modelo Intelipost) e monta o arquivo no modelo de importação da VTEX. */
  async function converterVtex(t: TabelaFrete, prazos: PrazoMetodo[]) {
    const abas = await lerArquivo(await baixarArquivoTabela(t.storage_path!))
    let lida: TabelaIntelipost | null = null
    let erro = 'Arquivo sem abas.'
    for (const a of abas) {
      try {
        lida = lerTabelaIntelipost(a.linhas, t.arquivo)
        break
      } catch (e) {
        erro = (e as Error).message
      }
    }
    if (!lida) throw new Error(erro)
    const metodo = metodos.find((m) => m.metodo_id === t.metodo_id)
    const nome = (metodo?.metodo ?? t.arquivo.replace(/\.[^.]+$/, '')).trim()
    // Prazo da VTEX já com o manuseio: soma o prazo adicional do método (aba Prazos de Manuseio).
    const manuseio = prazos.find((p) => p.metodo_id === t.metodo_id)?.prazo_atual ?? null
    const conv = converterParaVtex(lida, UF_FILIAL[filialDoMetodo(t.metodo_id)], manuseio ?? 0, ajusteVtex)
    const sufixo = ajusteVtex ? ` (${textoAjuste(ajusteVtex)})` : ''
    const arq = await gerarArquivoVtex(`VTEX - ${nome} - ${t.contrato_id}${sufixo}`, nome.toUpperCase(), conv.linhas)
    return { arq, conv, manuseio }
  }

  /** Converte uma tabela e baixa o arquivo VTEX. */
  async function baixarVtex(t: TabelaFrete) {
    setConvertendo(t.contrato_id)
    try {
      const { arq, conv, manuseio } = await converterVtex(t, await listarPrazosManuseio())
      baixarBytes(arq.nome, arq.dados)
      setToast(
        `Tabela VTEX gerada${ajusteVtex ? ` com acréscimo de ${textoAjuste(ajusteVtex)}` : ''}: ${num(conv.linhas.length)} linhas (${num(conv.linhasSemJuntar)} antes de juntar faixas repetidas), pesos até ${num(conv.faixasPeso[conv.faixasPeso.length - 1])} kg${arq.abas > 1 ? ` em ${arq.abas} abas` : ''}; arquivo de ${mb(arq.bytes)} MB${arq.zip ? ' compactado em .zip (a VTEX aceita .zip; acima de 10 MB em .xls ela recusa)' : ''}. ${manuseio === null ? 'Método sem manuseio cadastrado: prazo só da tabela.' : `Prazo da tabela + ${manuseio} dia(s) de manuseio.`}`,
      )
    } catch (e) {
      setToast(`Não consegui converter: ${(e as Error).message}`)
    } finally {
      setConvertendo(null)
    }
  }

  /**
   * Converte de uma vez as tabelas vigentes dos métodos que estão na lista (respeita os filtros de situação, filial e busca)
   * e baixa um .zip só. Dentro dele, cada tabela é um .xls, ou um .zip quando o .xls passa do limite de 10 MB da VTEX.
   */
  async function baixarTodasVtex() {
    const ids = new Set(visiveis.map((m) => m.metodo_id))
    const alvo = tabelas.filter((t) => t.vigente && t.storage_path && ids.has(t.metodo_id))
    if (!alvo.length) return setToast('Nenhuma tabela vigente guardada nos métodos da lista.')
    setLote({ feitas: 0, total: alvo.length })
    try {
      const prazos = await listarPrazosManuseio()
      const arquivos: { nome: string; dados: Uint8Array }[] = []
      const falhas: string[] = []
      const semManuseio: string[] = []
      for (const t of alvo) {
        try {
          const { arq, manuseio } = await converterVtex(t, prazos)
          arquivos.push({ nome: arq.nome, dados: arq.dados })
          if (manuseio === null) semManuseio.push(String(t.metodo_id))
        } catch (e) {
          falhas.push(`${t.contrato_id} (${(e as Error).message})`)
        }
        setLote({ feitas: arquivos.length + falhas.length, total: alvo.length })
      }
      if (arquivos.length) {
        const hoje = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')
        baixarBytes(`Tabelas VTEX ${hoje}${ajusteVtex ? ` (${textoAjuste(ajusteVtex)})` : ''}.zip`, await zipar(arquivos))
      }
      const partes = [`${num(arquivos.length)} tabela(s) convertida(s) para o modelo VTEX em um .zip${ajusteVtex ? `, com acréscimo de ${textoAjuste(ajusteVtex)} no frete` : ', sem acréscimo no frete'}.`]
      const grandes = arquivos.filter((a) => a.nome.endsWith('.zip')).length
      if (grandes) partes.push(`${num(grandes)} delas passaram de 10 MB e estão como .zip dentro do arquivo (suba o .zip direto na VTEX).`)
      if (semManuseio.length) partes.push(`Sem prazo de manuseio cadastrado (prazo só da tabela): métodos ${semManuseio.join(', ')}.`)
      if (falhas.length) partes.push(`Falharam: ${falhas.join('; ')}.`)
      setStatus({ tipo: falhas.length ? 'erro' : 'ok', texto: partes.join(' ') })
    } finally {
      setLote(null)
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
        {t.storage_path && (
          <>
            <button className="btn" disabled={convertendo !== null || lote !== null} onClick={() => baixarVtex(t)} title="Converte esta tabela para o modelo de importação da VTEX (Excel 97-2003, pesos em gramas, faixas de 200 em 200 kg até 900 kg pelo excedente, taxas sobre a nota com NF de R$ 1.000)">
              {convertendo === t.contrato_id ? 'Convertendo…' : 'Baixar VTEX'}
            </button>{' '}
          </>
        )}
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
        em <b>Tabela de frete</b> para ver a tabela vigente e o arquivo guardado no KiwiSystem.
      </p>

      <div className="linha" style={{ marginBottom: 14, alignItems: 'flex-end' }}>
        <label className="btn primario" title="Selecione os .xlsx baixados em Intelipost > Transportadoras > Meus arquivos > Tabelas de frete">
          <input type="file" accept=".xlsx,.xls,.csv" multiple hidden onChange={(e) => (enviarVarias(e.target.files), (e.target.value = ''))} />
          Enviar várias tabelas
        </label>
        <span style={{ flex: 1 }} />
        <div className="campo" style={{ flex: '0 0 150px', minWidth: 0 }} title="Acréscimo em % sobre o frete de todas as faixas das tabelas VTEX. Use este OU o valor fixo.">
          <label>Acréscimo VTEX (%)</label>
          <input value={acrescPct} disabled={!!lerValor(acrescFixo)} placeholder={lerValor(acrescFixo) ? 'use só um' : 'ex.: 10'} onChange={(e) => setAcrescPct(e.target.value)} />
        </div>
        <div className="campo" style={{ flex: '0 0 150px', minWidth: 0 }} title="Acréscimo em R$ somado ao frete de todas as faixas das tabelas VTEX. Use este OU o percentual.">
          <label>Acréscimo VTEX (R$)</label>
          <input value={acrescFixo} disabled={!!lerValor(acrescPct)} placeholder={lerValor(acrescPct) ? 'use só um' : 'ex.: 5,00'} onChange={(e) => setAcrescFixo(e.target.value)} />
        </div>
        <button
          className="btn"
          disabled={lote !== null || convertendo !== null}
          onClick={baixarTodasVtex}
          title="Converte para o modelo VTEX as tabelas vigentes dos métodos que estão na lista abaixo (segue os filtros) e baixa tudo num .zip"
        >
          {lote ? `Convertendo ${lote.feitas} de ${lote.total}…` : `Baixar todas no modelo VTEX${ajusteVtex ? ` (${textoAjuste(ajusteVtex)})` : ''}`}
        </button>
      </div>
      <p className="suave" style={{ marginTop: -6 }}>
        Selecione de uma vez os arquivos baixados da Intelipost. Cada um vai para o método certo pelo ID do contrato no nome; os que não são vigentes ficam de fora. O
        acréscimo VTEX (em % ou em R$, só um dos dois) vale para o "Baixar todas" e para o "Baixar VTEX" de cada tabela.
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

      {metodos.length > 0 && <LeilaoFrete metodos={metodos} tabelas={tabelas} />}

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

      {metodos.length > 0 && <CoberturaTabelas metodos={metodos} tabelas={tabelas} />}
      {metodos.length > 0 && <ConferenciaEloggia metodos={metodos} tabelas={tabelas} />}

      {toast && <div className="toast">{toast}</div>}
    </>
  )
}
