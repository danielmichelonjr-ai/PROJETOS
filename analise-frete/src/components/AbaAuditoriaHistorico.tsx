import { Fragment, useEffect, useMemo, useState } from 'react'
import { buscarNotasAuditadas, excluirFaturaAuditada, listarCtesDaFatura, listarFaturasAuditadas, type CteAuditadoSalvo, type FaturaAuditada } from '../lib/dados'
import { num } from '../lib/formato'
import { baixarXlsx } from '../lib/planilha'

// Histórico da Auditoria de Frete: todas as faturas auditadas, por transportadora, com os CT-es de cada uma.

const ROTULO: Record<string, string> = { a_mais: 'A mais', a_menos: 'A menos', ok: 'OK', nao_auditado: 'Não auditado' }
const COR: Record<string, string> = { a_mais: '#ff6b6b', a_menos: '#EBC743', ok: '#4caf50' }
const moeda = (x: number | null | undefined) => (x === null || x === undefined ? '—' : Number(x).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const dataBr = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—')
const quando = (s?: string) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export default function AbaAuditoriaHistorico() {
  const [faturas, setFaturas] = useState<FaturaAuditada[] | null>(null)
  const [erro, setErro] = useState('')
  const [filtro, setFiltro] = useState('')
  const [aberta, setAberta] = useState<{ id: string; ctes: CteAuditadoSalvo[] | null } | null>(null)
  const [busca, setBusca] = useState('')
  const [achadas, setAchadas] = useState<(CteAuditadoSalvo & { auditado_em: string | null })[] | null>(null)

  const carregar = () =>
    listarFaturasAuditadas()
      .then(setFaturas)
      .catch((e) => setErro(`${e.message}. Rode o SQL auditoria_historico.sql no Supabase.`))

  useEffect(() => {
    carregar()
  }, [])

  const transportadoras = useMemo(() => [...new Set((faturas ?? []).map((f) => f.transportadora))].sort((a, b) => a.localeCompare(b)), [faturas])

  const grupos = useMemo(() => {
    const m = new Map<string, FaturaAuditada[]>()
    for (const f of faturas ?? []) {
      if (filtro && f.transportadora !== filtro) continue
      if (!m.has(f.transportadora)) m.set(f.transportadora, [])
      m.get(f.transportadora)!.push(f)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [faturas, filtro])

  async function abrir(id: string) {
    if (aberta?.id === id) return setAberta(null)
    setAberta({ id, ctes: null })
    try {
      setAberta({ id, ctes: await listarCtesDaFatura(id) })
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  async function excel(f: FaturaAuditada) {
    try {
      const ctes = await listarCtesDaFatura(f.id!)
      await baixarXlsx(`Auditoria ${f.transportadora} - fatura ${f.fatura}.xlsx`, [
        {
          nome: 'CT-es',
          cabecalho: ['Resultado', 'CT-e', 'CTRC', 'Tipo', 'Emissão', 'NF', 'Série', 'Cidade', 'UF', 'CEP', 'Valor NF', 'Peso', 'Método', 'Cobrado', 'Tabela', 'Diferença', 'Composição na fatura', 'Observação'],
          linhas: ctes.map((c) => [
            ROTULO[c.resultado] ?? c.resultado, c.cte, c.ctrc, c.tipo, dataBr(c.emissao), c.nf, c.serie, c.cidade, c.uf, c.cep, c.valor_nf, c.peso, c.metodo, c.cobrado, c.tabela, c.diferenca,
            Object.entries(c.composicao ?? {}).map(([k, v]) => `${k} ${Number(v).toFixed(2)}`).join('; '),
            c.motivo,
          ]),
        },
      ])
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  async function excluir(f: FaturaAuditada) {
    if (!window.confirm(`Tirar do histórico a fatura ${f.fatura} da ${f.transportadora} (${f.qtd_ctes} CT-es)? Isso não pode ser desfeito.`)) return
    try {
      await excluirFaturaAuditada(f.id!)
      if (aberta?.id === f.id) setAberta(null)
      await carregar()
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  async function buscarNota() {
    const nf = busca.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
    if (!nf) return
    try {
      setAchadas(await buscarNotasAuditadas([nf]))
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  return (
    <>
      <h2>Auditoria de Frete · Histórico</h2>
      <p className="suave" style={{ maxWidth: 860 }}>
        Toda fatura auditada fica guardada aqui, por transportadora. Se a mesma fatura for auditada de novo, ela é substituída pela auditoria mais recente.
      </p>

      <div className="card">
        <div className="linha" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="campo" style={{ flex: '0 0 240px' }}>
            <label>Transportadora</label>
            <select value={filtro} onChange={(e) => setFiltro(e.target.value)}>
              <option value="">Todas</option>
              {transportadoras.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="campo" style={{ flex: '0 0 200px' }}>
            <label>Procurar nota fiscal</label>
            <input value={busca} placeholder="nº da NF" onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && buscarNota()} />
          </div>
          <button className="btn" onClick={buscarNota}>
            Procurar
          </button>
        </div>
        {achadas && (
          <div style={{ marginTop: 10 }}>
            {achadas.length === 0 ? (
              <p className="suave">Essa nota não aparece em nenhuma fatura auditada.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>NF-série</th>
                    <th>Transportadora</th>
                    <th>Fatura</th>
                    <th>CT-e</th>
                    <th>Tipo</th>
                    <th>Emissão</th>
                    <th className="num">Cobrado</th>
                    <th>Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {achadas.map((c, i) => (
                    <tr key={i}>
                      <td>
                        {c.nf}-{c.serie}
                      </td>
                      <td>{c.transportadora}</td>
                      <td>{c.fatura}</td>
                      <td>{c.cte}</td>
                      <td>{c.tipo}</td>
                      <td>{dataBr(c.emissao)}</td>
                      <td className="num">{moeda(c.cobrado)}</td>
                      <td style={{ color: COR[c.resultado] }}>{ROTULO[c.resultado] ?? c.resultado}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        {erro && <p className="erro">{erro}</p>}
      </div>

      {faturas === null && !erro && <p className="suave">Carregando…</p>}
      {faturas && !faturas.length && <p className="suave">Nenhuma fatura auditada ainda.</p>}

      {grupos.map(([t, lista]) => {
        const tot = lista.reduce(
          (s, f) => ({ ctes: s.ctes + f.qtd_ctes, cobrado: s.cobrado + Number(f.total_cobrado), tabela: s.tabela + Number(f.total_tabela), aud: s.aud + Number(f.cobrado_auditado), mais: s.mais + Number(f.a_mais), menos: s.menos + Number(f.a_menos) }),
          { ctes: 0, cobrado: 0, tabela: 0, aud: 0, mais: 0, menos: 0 },
        )
        return (
          <div key={t} className="card auditoria" style={{ marginTop: 14, padding: '10px 8px' }}>
            <div className="linha" style={{ justifyContent: 'space-between', flexWrap: 'wrap', padding: '0 6px' }}>
              <h3 style={{ margin: 0 }}>{t}</h3>
              <span className="suave">
                {lista.length} fatura(s) · {num(tot.ctes)} CT-es · faturado {moeda(tot.cobrado)} · a mais <span style={{ color: COR.a_mais }}>{moeda(tot.mais)}</span> · a menos{' '}
                <span style={{ color: COR.a_menos }}>{moeda(tot.menos)}</span>
              </span>
            </div>
            <table style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Fatura</th>
                  <th>Auditada em</th>
                  <th className="num">CT-es</th>
                  <th className="num">Total faturado</th>
                  <th className="num">Pela tabela</th>
                  <th className="num">Diferença</th>
                  <th className="num">A mais</th>
                  <th className="num">A menos</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((f) => (
                  <Fragment key={f.id}>
                    <tr>
                      <td className="quebra">
                        {f.fatura}
                        <div className="suave">{f.arquivo}</div>
                      </td>
                      <td className="quebra">
                        {quando(f.auditado_em)}
                        <div className="suave">{f.auditado_por}</div>
                      </td>
                      <td className="num">{num(f.qtd_ctes)}</td>
                      <td className="num">{moeda(f.total_cobrado)}</td>
                      <td className="num">{moeda(f.total_tabela)}</td>
                      <td className="num" style={{ fontWeight: 600, color: Number(f.cobrado_auditado) - Number(f.total_tabela) > 0.1 ? COR.a_mais : undefined }}>
                        {moeda(Number(f.cobrado_auditado) - Number(f.total_tabela))}
                      </td>
                      <td className="num" style={{ color: COR.a_mais }}>
                        {moeda(f.a_mais)}
                      </td>
                      <td className="num" style={{ color: COR.a_menos }}>
                        {moeda(f.a_menos)}
                      </td>
                      <td>
                        <div className="linha" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <button className="btn pequeno" onClick={() => abrir(f.id!)}>
                            {aberta?.id === f.id ? 'Fechar' : 'CT-es'}
                          </button>
                          <button className="btn pequeno" onClick={() => excel(f)}>
                            Excel
                          </button>
                          <button className="btn pequeno" onClick={() => excluir(f)}>
                            Excluir
                          </button>
                        </div>
                      </td>
                    </tr>
                    {aberta && aberta.id === f.id && (
                      <tr>
                        <td colSpan={9} className="quebra">
                          {!aberta.ctes ? (
                            <p className="suave">Carregando…</p>
                          ) : (
                            <table>
                              <thead>
                                <tr>
                                  <th>Status</th>
                                  <th>CT-e / emissão</th>
                                  <th>NF-série</th>
                                  <th>Destino</th>
                                  <th className="num">Peso</th>
                                  <th>Método</th>
                                  <th className="num">Cobrado</th>
                                  <th className="num">Tabela</th>
                                  <th className="num">Dif.</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[...aberta.ctes].sort((a, b) => (Number(b.diferenca) || -1e9) - (Number(a.diferenca) || -1e9)).map((c) => (
                                  <tr key={c.id}>
                                    <td style={{ color: COR[c.resultado] }}>{ROTULO[c.resultado] ?? c.resultado}</td>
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
                                      {c.cidade} ({c.uf})<div className="suave">{c.cep}</div>
                                    </td>
                                    <td className="num">{Number(c.peso).toLocaleString('pt-BR')} kg</td>
                                    <td className="suave quebra">{c.metodo || '—'}</td>
                                    <td className="num">{moeda(c.cobrado)}</td>
                                    <td className="num">{moeda(c.tabela)}</td>
                                    <td className="num" style={{ color: COR[c.resultado], fontWeight: 600 }}>
                                      {moeda(c.diferenca)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </>
  )
}
