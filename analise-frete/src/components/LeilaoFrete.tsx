import { Fragment, useEffect, useState } from 'react'
import { baseCidades } from '../lib/cidades'
import { normalizarCep, ufDoCep, UFS } from '../lib/cep'
import { moeda, num } from '../lib/formato'
import { leiloar, lerTabelasVigentes, type ResultadoLeilao, type TabelaLida } from '../lib/leilao'
import { FILIAIS, filialDoMetodo, logoMetodo, type Filial } from '../lib/prazosManuseio'
import type { MetodoTransportadora, TabelaFrete } from '../lib/transportadoras'

// Leilão de frete: o mesmo pedido cotado em todas as tabelas vigentes guardadas no KiwiSystem.

const lerNum = (s: string) => Number(s.replace(/\./g, '').replace(',', '.')) || 0
const CHAVE_UF_MATRIZ = 'leilao_uf_matriz_v2'

export default function LeilaoFrete({ metodos, tabelas }: { metodos: MetodoTransportadora[]; tabelas: TabelaFrete[] }) {
  const [cep, setCep] = useState('')
  const [peso, setPeso] = useState('10')
  const [valor, setValor] = useState('1000')
  const [ufMatriz, setUfMatriz] = useState(() => localStorage.getItem(CHAVE_UF_MATRIZ) || 'RS')
  const [filial, setFilial] = useState<Filial | 'todas'>('todas')
  const [comInativos, setComInativos] = useState(false)
  const [lidas, setLidas] = useState<TabelaLida[] | null>(null)
  const [lendo, setLendo] = useState<string>('')
  const [erro, setErro] = useState('')
  const [res, setRes] = useState<(ResultadoLeilao & { cep: number; uf: string; cidade: string }) | null>(null)
  const [aberto, setAberto] = useState<number | null>(null)

  useEffect(() => localStorage.setItem(CHAVE_UF_MATRIZ, ufMatriz), [ufMatriz])

  const comArquivo = tabelas.filter((t) => t.vigente && t.storage_path).length

  async function cotar() {
    setErro('')
    const c = normalizarCep(cep)
    if (!c) return setErro('Informe um CEP de destino com 8 dígitos.')
    const p = lerNum(peso)
    if (!(p > 0)) return setErro('Informe o peso em kg.')
    try {
      let l = lidas
      if (!l) {
        l = await lerTabelasVigentes(metodos, tabelas, (f, t) => setLendo(`Lendo as tabelas de frete: ${f} de ${t}…`))
        setLidas(l)
        setLendo('')
      }
      const usar = l.filter((x) => (comInativos || x.metodo.ativo) && (filial === 'todas' || filialDoMetodo(x.metodo.metodo_id) === filial))
      const uf = ufDoCep(c)
      const base = await baseCidades().catch(() => null)
      const n = Number(c)
      const cid = base?.linhas.find((x) => x[2] <= n && x[3] >= n)
      setRes({ ...leiloar(usar, n, uf, p, lerNum(valor), ufMatriz), cep: n, uf, cidade: cid ? cid[1] : '' })
      setAberto(null)
    } catch (e) {
      setLendo('')
      setErro((e as Error).message)
    }
  }

  const melhor = res?.lances[0]?.frete.total ?? 0
  const cepTxt = (n: number) => String(n).padStart(8, '0').replace(/^(\d{5})/, '$1-')

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3 style={{ marginTop: 0 }}>Leilão de frete</h3>
      <p className="suave" style={{ marginTop: 0 }}>
        Cota o mesmo pedido em todas as tabelas vigentes guardadas no KiwiSystem ({num(comArquivo)}) e mostra quem atende o CEP, do menor para o maior custo. O
        cálculo é o mesmo da Competitividade: faixa de peso ou excedente, mínimo, ad valorem, taxas e ICMS por dentro quando a tabela diz que não está incluso.
      </p>
      <div className="linha" style={{ alignItems: 'flex-end' }}>
        <div className="campo" style={{ width: 130 }}>
          <label>CEP de destino</label>
          <input value={cep} onChange={(e) => setCep(e.target.value)} placeholder="00000-000" onKeyDown={(e) => e.key === 'Enter' && cotar()} />
        </div>
        <div className="campo" style={{ width: 100 }}>
          <label>Peso (kg)</label>
          <input value={peso} onChange={(e) => setPeso(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && cotar()} />
        </div>
        <div className="campo" style={{ width: 130 }}>
          <label>Valor da nota (R$)</label>
          <input value={valor} onChange={(e) => setValor(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && cotar()} />
        </div>
        <div className="campo" style={{ width: 120 }}>
          <label title="Usada na alíquota de ICMS das tabelas da Matriz que não trazem o ICMS incluso">UF da Matriz</label>
          <select value={ufMatriz} onChange={(e) => setUfMatriz(e.target.value)}>
            {UFS.slice().sort().map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className="campo" style={{ width: 150 }}>
          <label>Origem</label>
          <select value={filial} onChange={(e) => setFilial(e.target.value as Filial | 'todas')}>
            <option value="todas">Todas as filiais</option>
            {FILIAIS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        <label className="suave" style={{ display: 'flex', gap: 6, alignItems: 'center', paddingBottom: 8 }}>
          <input type="checkbox" checked={comInativos} onChange={(e) => setComInativos(e.target.checked)} /> incluir métodos inativos
        </label>
        <button className="btn primario" onClick={cotar} disabled={!!lendo}>
          {lendo ? 'Lendo…' : 'Cotar'}
        </button>
      </div>
      {lendo && <p className="suave">{lendo}</p>}
      {erro && <p className="erro">{erro}</p>}

      {res && (
        <>
          <p style={{ marginBottom: 6 }}>
            <b>{cepTxt(res.cep)}</b> · {res.cidade ? `${res.cidade} (${res.uf})` : res.uf} ·{' '}
            {res.lances.length ? (
              <>
                <b>{num(res.lances.length)}</b> método(s) atendem; mais barato <b>{moeda(melhor)}</b>
              </>
            ) : (
              <b>nenhuma tabela vigente atende este CEP</b>
            )}
          </p>
          {res.lances.length > 0 && (
            <div className="tabela-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="num">#</th>
                    <th>Logo</th>
                    <th>Método</th>
                    <th>Filial</th>
                    <th className="num">Prazo (dias)</th>
                    <th className="num">Frete peso</th>
                    <th className="num">Ad valorem</th>
                    <th className="num">Taxas</th>
                    <th className="num">ICMS</th>
                    <th className="num">Total</th>
                    <th className="num">vs. mais barato</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {res.lances.map((l, i) => {
                    const abrir = aberto === l.tabela.contrato_id
                    return (
                      <Fragment key={l.tabela.contrato_id}>
                        <tr className={abrir ? 'linha-aberta' : undefined}>
                          <td className="num suave">{i + 1}º</td>
                          <td style={{ padding: '4px 10px' }}>
                            <span className="logo-transp">
                              <img src={logoMetodo(l.metodo.metodo_id)} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.parentElement!.style.visibility = 'hidden')} />
                            </span>
                          </td>
                          <td>
                            {l.metodo.metodo}
                            {!l.metodo.ativo && <span className="chip"> inativo</span>}
                          </td>
                          <td className="suave">{l.filial}</td>
                          <td className="num">{l.frete.prazo || '—'}</td>
                          <td className="num">{moeda(l.frete.frete)}</td>
                          <td className="num">{moeda(l.frete.adValorem)}</td>
                          <td className="num">{moeda(l.frete.taxas)}</td>
                          <td className="num">{moeda(l.frete.icms)}</td>
                          <td className="num" style={{ fontWeight: 700 }}>
                            {moeda(l.frete.total)}
                          </td>
                          <td className="num suave">{i === 0 || !melhor ? '—' : `+${num(((l.frete.total - melhor) / melhor) * 100)}%`}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button className="btn" onClick={() => setAberto(abrir ? null : l.tabela.contrato_id)}>
                              {abrir ? 'Fechar' : 'Cálculo'}
                            </button>
                          </td>
                        </tr>
                        {abrir && (
                          <tr className="detalhe-tabela">
                            <td colSpan={12}>
                              <table className="sub">
                                <tbody>
                                  {l.frete.detalhe!.map((d, k) => (
                                    <tr key={k} className={d.info ? 'suave' : undefined}>
                                      <td style={{ whiteSpace: 'normal', minWidth: 110, fontWeight: d.info ? 400 : 600 }}>{d.item}</td>
                                      <td style={{ whiteSpace: 'normal' }}>{d.conta}</td>
                                      <td className="num">{d.info && !d.valor ? '' : moeda(d.valor)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              <p className="suave" style={{ margin: '6px 0 0' }}>
                                Tabela {l.tabela.contrato_id} · {l.tabela.arquivo} · alíquota de ICMS considerada {num(l.icmsPct)}%
                              </p>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {res.naoAtendem.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary>Não atendem este CEP ({res.naoAtendem.length})</summary>
              <p className="suave">{res.naoAtendem.map((x) => x.metodo.metodo).sort().join(' · ')}</p>
            </details>
          )}
          {res.semLeitura.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary>Tabelas que não consegui ler ({res.semLeitura.length})</summary>
              <ul className="suave">
                {res.semLeitura.map((x) => (
                  <li key={x.tabela.contrato_id}>
                    {x.metodo.metodo}: {x.erro}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  )
}
