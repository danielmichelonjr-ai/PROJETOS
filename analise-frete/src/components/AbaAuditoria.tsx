import { Fragment, useEffect, useMemo, useState } from 'react'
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
import { listarRegrasAuditoria, listarTransportadoras, salvarRegraAuditoria, type RegraAuditoria } from '../lib/dados'
import { NOMES_TAXAS, type AjusteSimulacao } from '../lib/tabelaIntelipost'
import { num } from '../lib/formato'
import { lerTabelasVigentes } from '../lib/leilao'
import { baixarXlsx } from '../lib/planilha'
import type { MetodoTransportadora, TabelaFrete } from '../lib/transportadoras'

// Auditoria de faturas de frete: confere cada CT-e da fatura com a tabela vigente da Intelipost.

const ROTULO: Record<ResultadoCte, string> = { a_mais: 'Cobrado a mais', a_menos: 'Cobrado a menos', ok: 'Correto', nao_auditado: 'Não auditado' }
const CURTO: Record<ResultadoCte, string> = { a_mais: 'A mais', a_menos: 'A menos', ok: 'OK', nao_auditado: 'Não auditado' }
const COR: Partial<Record<ResultadoCte, string>> = { a_mais: '#ff6b6b', a_menos: '#EBC743', ok: '#4caf50' }
const moeda = (x: number | null) => (x === null ? '—' : x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const dataBr = (s: string) => (s ? s.split('-').reverse().join('/') : '—')

export default function AbaAuditoria({ email = '' }: { email?: string }) {
  const [metodos, setMetodos] = useState<MetodoTransportadora[]>([])
  const [tabelas, setTabelas] = useState<TabelaFrete[]>([])
  const [transp, setTransp] = useState('')
  const [arquivo, setArquivo] = useState<{ nome: string; ctes: CteFatura[]; cnpj: string } | null>(null)
  const [res, setRes] = useState<CteAuditado[] | null>(null)
  const [lendo, setLendo] = useState('')
  const [erro, setErro] = useState('')
  const [ver, setVer] = useState<ResultadoCte | 'todos'>('todos')
  const [aberto, setAberto] = useState<string | null>(null)
  const [regrasDb, setRegrasDb] = useState<Map<string, RegraAuditoria>>(new Map())
  const [regrasErro, setRegrasErro] = useState('')
  const [editando, setEditando] = useState<{ desconto: string; sem: string[] } | null>(null)

  useEffect(() => {
    listarTransportadoras()
      .then(({ metodos, tabelas }) => (setMetodos(metodos), setTabelas(tabelas)))
      .catch((e) => setErro(e.message))
    listarRegrasAuditoria()
      .then((l) => setRegrasDb(new Map(l.map((r) => [r.transportadora, r]))))
      .catch((e) => setRegrasErro(`Regras da auditoria indisponíveis (${e.message}). Rode o SQL auditoria_regras.sql no Supabase.`))
  }, [])

  const ajusteDe = (t: string): AjusteSimulacao => {
    const r = regrasDb.get(chaveTransportadora(t))
    return r ? { descontoFretePeso: r.desconto_frete_peso || 0, semTaxas: r.sem_taxas ?? [] } : {}
  }

  async function salvarAjuste() {
    if (!transp || !editando) return
    const regra: RegraAuditoria = { transportadora: chaveTransportadora(transp), desconto_frete_peso: Number(editando.desconto.replace(',', '.')) || 0, sem_taxas: editando.sem }
    try {
      await salvarRegraAuditoria(regra, email)
      setRegrasDb((m) => new Map(m).set(regra.transportadora, regra))
      setEditando(null)
      if (arquivo) await auditar(arquivo.ctes, transp, arquivo.cnpj, { descontoFretePeso: regra.desconto_frete_peso, semTaxas: regra.sem_taxas })
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  const transportadoras = useMemo(() => [...new Set(metodos.map((m) => m.transportadora).filter((t): t is string => !!t))].sort((a, b) => a.localeCompare(b)), [metodos])

  async function abrir(f?: File) {
    if (!f) return
    setErro('')
    setRes(null)
    try {
      const ctes = lerFaturaSsw(await textoDoArquivo(f))
      const cnpj = cnpjEmitente(ctes.find((c) => c.chave)?.chave ?? '')
      setArquivo({ nome: f.name, ctes, cnpj })
      const conhecida = transportadoraDoCnpj(cnpj)
      const t = conhecida && transportadoras.find((x) => x.toUpperCase() === conhecida.toUpperCase())
      setTransp(t || '')
      if (t) await auditar(ctes, t, cnpj)
    } catch (e) {
      setErro((e as Error).message)
    }
  }

  async function auditar(ctes = arquivo?.ctes, t = transp, cnpj = arquivo?.cnpj ?? '', ajuste?: AjusteSimulacao) {
    if (!ctes || !t) return
    setErro('')
    try {
      lembrarCnpj(cnpj, t)
      const lidas = await lerTabelasVigentes(metodos, tabelas, (f, n) => setLendo(`Lendo as tabelas de frete: ${f} de ${n}…`))
      setRes(auditarFatura(ctes, t, lidas, ajuste ?? ajusteDe(t)))
      setVer('todos')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setLendo('')
    }
  }

  const resumo = useMemo(() => {
    const r = { qtd: { ok: 0, a_mais: 0, a_menos: 0, nao_auditado: 0 } as Record<ResultadoCte, number>, cobrado: 0, esperado: 0, aMais: 0, aMenos: 0, cobradoAuditado: 0 }
    for (const c of res ?? []) {
      r.qtd[c.resultado]++
      r.cobrado += c.cobrado
      if (c.esperado !== null) {
        r.esperado += c.esperado
        r.cobradoAuditado += c.cobrado
      }
      if (c.resultado === 'a_mais') r.aMais += c.diferenca!
      if (c.resultado === 'a_menos') r.aMenos += c.diferenca!
    }
    return r
  }, [res])

  const lista = useMemo(() => {
    const l = (res ?? []).filter((c) => ver === 'todos' || c.resultado === ver)
    return [...l].sort((a, b) => (b.diferenca ?? -1e9) - (a.diferenca ?? -1e9))
  }, [res, ver])

  async function exportar() {
    if (!res || !arquivo) return
    const cab = ['Resultado', 'CT-e', 'CTRC', 'Tipo', 'Emissão', 'Série', 'NF', 'Pedido', 'Cidade', 'UF', 'CEP', 'Valor NF', 'Peso real', 'M3', 'Peso calc. transp.', 'Peso usado', 'Método', 'Cobrado', 'Tabela', 'Diferença', 'Alíquota fatura', 'Composição na fatura', 'Cálculo pela tabela', 'Observação']
    await baixarXlsx(`Auditoria ${transp} - ${arquivo.nome.replace(/\.[^.]+$/, '')}.xlsx`, [
      {
        nome: 'CT-es',
        cabecalho: cab,
        linhas: res.map((c) => [
          ROTULO[c.resultado], c.cte, c.ctrc, c.tipo, dataBr(c.emissao), c.serie, c.nf, c.pedido, c.cidade, c.uf, c.cepDestino, c.valorNf, c.pesoReal, c.m3, c.pesoCalc, c.pesoUsado,
          c.metodo, c.cobrado, c.esperado, c.diferenca, c.aliquota,
          Object.entries(c.composicao).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('; '),
          c.detalhe.filter((d) => !d.info).map((d) => `${d.item} ${d.valor.toFixed(2)}`).join('; '),
          c.motivo,
        ]),
      },
    ])
  }

  const regras = transp ? regrasDaTransportadora(transp, ajusteDe(transp)) : []

  return (
    <>
      <h2>Auditoria de Frete</h2>
      <p className="suave" style={{ maxWidth: 860 }}>
        Suba a fatura da transportadora no padrão SSW (relatório "Composição dos fretes dos CTRCs", em CSV). Cada CT-e é recalculado pela tabela vigente da
        Intelipost guardada no KiwiSystem: o método sai da transportadora e da série da NF (ex.: série 25 = Filial SP), com o peso maior entre real e cubado, ad
        valorem e taxas sobre o valor da NF, as regras próprias da transportadora e o ICMS da origem. Diferenças de até {moeda(TOLERANCIA)} contam como corretas.
      </p>

      <div className="card">
        <div className="linha" style={{ alignItems: 'flex-end' }}>
          <label className="btn primario">
            <input type="file" accept=".csv,.txt" hidden onChange={(e) => (abrir(e.target.files?.[0]), (e.target.value = ''))} />
            Subir fatura
          </label>
          <div className="campo" style={{ flex: '0 0 260px' }}>
            <label>Transportadora da fatura</label>
            <select value={transp} onChange={(e) => setTransp(e.target.value)}>
              <option value="">Selecione…</option>
              {transportadoras.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <button className="btn" disabled={!arquivo || !transp || !!lendo} onClick={() => auditar()}>
            Auditar
          </button>
          {res && (
            <button className="btn" onClick={exportar}>
              Baixar Excel
            </button>
          )}
        </div>
        {arquivo && (
          <p className="suave" style={{ marginBottom: 0 }}>
            {arquivo.nome}: {num(arquivo.ctes.length)} CT-e(s){arquivo.cnpj ? ` · emitente CNPJ ${arquivo.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}` : ''}
            {!transp && ' · escolha a transportadora; da próxima vez ela é reconhecida pelo CNPJ.'}
          </p>
        )}
        {transp && (
          <p className="suave" style={{ marginBottom: 0 }}>
            Regras de {transp}: {regras.length ? regras.join(' · ') : 'nenhuma'}{' '}
            {!editando && !regrasErro && (
              <button className="btn" style={{ marginLeft: 8, padding: '2px 10px' }} onClick={() => { const a = ajusteDe(transp); setEditando({ desconto: a.descontoFretePeso ? String(a.descontoFretePeso).replace('.', ',') : '', sem: a.semTaxas ?? [] }) }}>
                Ajustes da tabela
              </button>
            )}
          </p>
        )}
        {editando && transp && (
          <div className="card" style={{ marginTop: 10, background: 'rgba(255,255,255,0.03)' }}>
            <p style={{ marginTop: 0 }}>
              <b>Ajustes da tabela Intelipost para {transp}</b> <span className="suave">(guardados no Supabase, valem para toda a equipe)</span>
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
        {erro && <p className="erro">{erro}</p>}
      </div>

      {res && (
        <>
          <div className="kpis" style={{ marginTop: 14 }}>
            <div className="kpi">
              <div className="rotulo">Total da fatura</div>
              <div className="valor">{moeda(resumo.cobrado)}</div>
              <div className="suave">{num(res.length)} CT-e(s)</div>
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
                {k === 'todos' ? `Todos (${num(res.length)})` : `${ROTULO[k]} (${num(resumo.qtd[k])})`}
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
                  <Fragment key={c.ctrc + c.cte}>
                    <tr>
                      <td style={{ color: COR[c.resultado] }}>{CURTO[c.resultado]}</td>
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
